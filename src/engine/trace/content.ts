import type { Message } from "../../i18n/types";
import { childDirectives, type NginxBlock, type NginxDirective } from "../ast";
import { PASS_DIRECTIVES, parseAddHeader } from "../directives";
import { directiveRouteNodeId, edgeId, targetNodeId, upstreamNodeId, variableNodeId } from "../ids";
import { inheritedDirective, inheritedDirectives, resolveAddHeaders, type UpstreamModel } from "../model";
import type {
  BackendExpectation,
  OutcomeKind,
  ProxyExpectation,
  ResponseHeaderEntry,
  ResponseHeadersExpectation,
  RouteOutcome
} from "../types";
import { addStep, cloneWorld, degrade, type Fork, type World } from "./world";
import { containsVariables, evaluate, literal } from "./variables";

/**
 * Resolves the content handler for the location the request landed in, in
 * nginx's order: a `*_pass` directive, `try_files`, a dynamic handler, or
 * static file serving. File existence is runtime state, so static outcomes
 * carry the condition they depend on instead of pretending to know.
 */

const DYNAMIC_HANDLERS = new Set([
  "content_by_lua_block",
  "content_by_lua_file",
  "js_content",
  "perl",
  "echo",
  "flv",
  "mp4",
  "random_index",
  "xslt_stylesheet"
]);

const PASS_PROTOCOLS: Record<string, string> = {
  proxy_pass: "http",
  fastcgi_pass: "fastcgi",
  grpc_pass: "grpc",
  uwsgi_pass: "uwsgi",
  scgi_pass: "scgi",
  memcached_pass: "memcached"
};

export function resolveContent(world: World, queue: Fork[]) {
  const chain = configChain(world);

  // 1. Access phase: `limit_except` and standalone `allow`/`deny`.
  const limitExcept = findInChain<NginxBlock>(chain.slice(0, -1), "limit_except", true);
  if (limitExcept) {
    const allowedMethods = new Set(limitExcept.args.map((arg) => arg.toUpperCase()));
    // In nginx, allowing GET in `limit_except` automatically allows HEAD as well.
    if (allowedMethods.has("GET")) allowedMethods.add("HEAD");
    if (!allowedMethods.has(world.scope.request.method) && !accessAllowed(world, limitExcept)) {
      addStep(world, {
        phase: "limit",
        title: {
          key: "trace.content.limitExcept",
          params: { methods: limitExcept.args.join(" "), method: world.scope.request.method }
        },
        sources: [limitExcept.loc],
        nodeIds: world.location ? [world.location.nodeId] : [],
        status: "terminal"
      });
      world.outcome = { kind: "forbidden", status: 403 };
      return;
    }
  }

  const accessScope = chain.find((scope) =>
    scope.children.some((child) => !("children" in child) && (child.name === "allow" || child.name === "deny"))
  );
  if (accessScope && !accessAllowed(world, accessScope)) {
    const denyRule = childDirectives(accessScope, "deny")[0];
    addStep(world, {
      phase: "limit",
      title: { key: "trace.content.accessDenied" },
      sources: denyRule ? [denyRule.loc] : [],
      nodeIds: world.location ? [world.location.nodeId] : [],
      status: "terminal"
    });
    world.outcome = { kind: "forbidden", status: 403 };
    return;
  }

  // 2. Precontent phase: `try_files` (never inherited from outer blocks in nginx).
  const localScopes = localOnlyScopes(world);
  const tryFiles = findInChain<NginxDirective>(localScopes, "try_files");
  if (tryFiles) {
    resolveTryFiles(world, tryFiles, queue);
    return;
  }

  // 3. Content phase: `*_pass`, dynamic handlers, or static files.
  resolveContentHandler(world, queue);
}

function resolveContentHandler(world: World, queue: Fork[], via?: Message) {
  const chain = configChain(world);

  const pass = PASS_DIRECTIVES.map((name) => findInChain<NginxDirective>(chain.slice(0, -1), name)).find(Boolean);
  if (pass) {
    resolveProxy(world, pass);
    return;
  }

  const handlerScope = chain
    .slice(0, -1)
    .find((scope) => scope.children.some((child) => DYNAMIC_HANDLERS.has(child.name)));
  const handler = handlerScope?.children.find((child) => DYNAMIC_HANDLERS.has(child.name));
  if (handler) {
    addStep(world, {
      phase: "content",
      title: { key: "trace.content.dynamicHandler", params: { directive: handler.name } },
      sources: [handler.loc],
      nodeIds: world.location ? [world.location.nodeId] : [],
      status: "unknown"
    });
    world.limitations.push({ key: "trace.limit.thirdParty" });
    world.outcome = {
      kind: "unknown",
      reason: { key: "trace.content.dynamicHandler", params: { directive: handler.name } }
    };
    degrade(world, "low");
    return;
  }

  resolveStatic(world, queue, via);
}

/** Scopes local to the current location (or active `if` inside it) for non-inherited directives like `try_files`/`alias`. */
function localOnlyScopes(world: World): NginxBlock[] {
  const scopes: NginxBlock[] = [];
  if (world.activeIfs.length > 0) scopes.push(world.activeIfs[world.activeIfs.length - 1]);
  if (world.location) scopes.push(world.location.directive);
  else scopes.push(world.server.directive);
  return scopes;
}

/** Status codes for which nginx emits `add_header` even without the `always` flag (ngx_http_headers_filter_module). */
const ADD_HEADER_DEFAULT_STATUSES = new Set([200, 201, 204, 206, 301, 302, 303, 304, 307, 308]);

export function resolveResponseHeaders(world: World, status?: number): ResponseHeadersExpectation | undefined {
  // nginx 444 closes the connection without sending any HTTP response or headers.
  if (status === 444) return undefined;
  const { effective: winningDirectives, droppedInherited } = resolveAddHeaders(configChain(world));
  const effective: ResponseHeaderEntry[] = [];

  for (const directive of winningDirectives) {
    const { name, value, always } = parseAddHeader(directive.args);
    if (!name) continue;
    const omittedForStatus = status !== undefined && !always && !ADD_HEADER_DEFAULT_STATUSES.has(status);
    effective.push({ name, value, always, omittedForStatus });
  }

  if (!effective.length && !droppedInherited.length) return undefined;
  return { effective, droppedInherited };
}

/**
 * Configuration scopes whose directives apply to the request, innermost
 * first: the last matching `if` block (matching nginx's pseudo-location replacement),
 * the location chain, the server, then `http`.
 */
export function configChain(world: World): NginxBlock[] {
  const scopes: NginxBlock[] = [];
  if (world.activeIfs.length > 0) scopes.push(world.activeIfs[world.activeIfs.length - 1]);
  let current: NginxBlock | undefined = world.location?.directive;
  while (current) {
    scopes.push(current);
    if (current.name === "server") break;
    current = current.parent;
  }
  if (!scopes.some((scope) => scope.name === "server")) scopes.push(world.server.directive);
  if (world.model.http) scopes.push(world.model.http);
  return scopes;
}

function findInChain<T extends NginxDirective | NginxBlock>(
  chain: NginxBlock[],
  name: string,
  blocks = false
): T | undefined {
  for (const scope of chain) {
    const directive = childDirectives(scope, name)[0];
    if (directive) return directive as T;
    if (blocks) {
      const block = scope.children.find((child) => "children" in child && child.name === name);
      if (block) return block as T;
    }
  }
  return undefined;
}

/**
 * Methods outside `limit_except` are checked against the block's `allow`/`deny`
 * rules. Address rules depend on the client, so they are reported, not guessed.
 */
function accessAllowed(world: World, limitExcept: NginxBlock) {
  for (const rule of [...limitExcept.children]) {
    if ("children" in rule || (rule.name !== "allow" && rule.name !== "deny")) continue;
    if (rule.args[0] === "all") return rule.name === "allow";
    world.limitations.push({ key: "trace.limit.access", params: { rule: rule.raw } });
    degrade(world, "low");
    return true;
  }
  return true;
}

function resolveProxy(world: World, directive: NginxDirective) {
  const url = directive.args[0] ?? "";
  const request = world.scope.request;
  const location = world.location;
  const routeId = location?.nodeId ?? world.server.nodeId;
  const details: Message[] = [];
  const nodeIds = [routeId];
  const edgeIds: string[] = [];
  const chain = configChain(world);
  const hasResolverDirective = chain.some((scope) => childDirectives(scope, "resolver").length > 0);

  const finishUnknown = (reason: Message) => {
    addStep(world, { phase: "upstream", title: reason, sources: [directive.loc], nodeIds, edgeIds, status: "unknown" });
    world.outcome = { kind: "unknown", reason };
    degrade(world, "low");
  };

  const unixMatch = /^(?:([a-z]+):\/\/)?(unix:[^:]+)(?::(\/.*))?$/.exec(url);
  if (unixMatch) {
    const protocol =
      unixMatch[1] ?? (PASS_PROTOCOLS[directive.name] === "http" ? "unix" : PASS_PROTOCOLS[directive.name]);
    const socketTarget = unixMatch[2];
    const unixUriPart = unixMatch[3] ?? "";
    const prefixLength =
      world.validLocation && unixUriPart && location && !location.named && !location.kind.startsWith("regex")
        ? location.pattern.length
        : 0;
    const targetUri = unixUriPart
      ? `${unixUriPart}${request.uri.slice(prefixLength)}${request.args ? `?${request.args}` : ""}`
      : world.validUnparsedUri
        ? request.rawUri
        : `${request.uri}${request.args ? `?${request.args}` : ""}`;
    const targetId = targetNodeId(directive, url);
    nodeIds.push(targetId);
    edgeIds.push(edgeId(routeId, targetId, directive.name));
    const headerScope = chain.find((scope) => childDirectives(scope, "proxy_set_header").length > 0);
    const headers = headerScope ? childDirectives(headerScope, "proxy_set_header") : [];
    const formattedHeaders = headers.map((header) => [header.args[0], ...header.args.slice(1)].join(" "));
    const websocketUpgrade = hasWebsocketUpgrade(headers);
    addStep(world, {
      phase: "upstream",
      title: { key: "trace.content.proxyUnix", params: { directive: directive.name, target: socketTarget } },
      details: [{ key: "trace.upstream.uriSent", params: { method: request.method, uri: targetUri } }],
      sources: [directive.loc],
      nodeIds,
      edgeIds,
      status: "terminal"
    });
    world.outcome = {
      kind: "proxy",
      proxy: {
        protocol,
        directive: directive.name,
        target: socketTarget,
        targetKnown: true,
        uri: targetUri,
        uriKnown: true,
        headers: formattedHeaders,
        websocketUpgrade
      }
    };
    return;
  }

  const evaluated = containsVariables(url) ? evaluate(url, world.scope) : literal(url);
  if (!evaluated.known) {
    const vars = evaluated.unknownVariables.map((name) => `$${name}`).join(", ");
    for (const name of evaluated.unknownVariables) {
      const variableId = variableNodeId(world.model, directive, name);
      nodeIds.push(variableId);
      edgeIds.push(edgeId(routeId, variableId, directive.name));
    }
    world.limitations.push({ key: "trace.limit.runtime", params: { value: vars } });
    if (!hasResolverDirective)
      world.limitations.push({ key: "trace.upstream.resolver", params: { directive: directive.name } });
    finishUnknown({ key: "trace.upstream.targetUnknown", params: { vars } });
    return;
  }

  const parsed = /^([a-z][a-z0-9+.-]*):\/\/([^/]*)(\/.*)?$/i.exec(evaluated.text);
  const protocol = parsed?.[1]?.toLowerCase() ?? PASS_PROTOCOLS[directive.name] ?? "http";
  const authority = parsed?.[2] ?? evaluated.text;
  const uriPart = parsed?.[3] ?? "";

  let uri: string;
  let uriMode: Message;
  if (containsVariables(url) && uriPart) {
    uri = uriPart;
    uriMode = { key: "trace.upstream.uriVariable", params: { directive: directive.name, uri } };
  } else if (!uriPart && world.validUnparsedUri) {
    uri = request.rawUri;
    uriMode = { key: "trace.upstream.rawUri" };
  } else {
    const prefixLength =
      world.validLocation && uriPart && location && !location.named && !location.kind.startsWith("regex")
        ? location.pattern.length
        : 0;
    uri = `${uriPart}${request.uri.slice(prefixLength)}${request.args ? `?${request.args}` : ""}`;
    uriMode = uriPart
      ? {
          key: "trace.upstream.uriReplaced",
          params: { prefix: request.uri.slice(0, prefixLength), replacement: uriPart }
        }
      : { key: "trace.upstream.uriRewritten" };
  }
  details.push({ key: "trace.upstream.uriSent", params: { method: request.method, uri } }, uriMode);

  const expectation: ProxyExpectation = {
    protocol,
    directive: directive.name,
    target: authority,
    targetKnown: true,
    uri,
    uriKnown: true,
    headers: [] as string[],
    websocketUpgrade: false
  };
  const upstream = authority.startsWith("[") ? undefined : findUpstream(world, authority, protocol);

  if (upstream) {
    expectation.upstream = {
      name: upstream.name,
      balancing: upstream.balancing,
      balancingParams: upstream.balancingParams,
      backends: upstream.servers.map(toBackend)
    };
    nodeIds.push(upstreamNodeId(upstream));
    edgeIds.push(edgeId(routeId, upstreamNodeId(upstream), directive.name));
    const down = upstream.servers.filter((server) => server.down).length;
    const backups = upstream.servers.filter((server) => server.backup && !server.down).length;

    if (down === upstream.servers.length) {
      addStep(world, {
        phase: "upstream",
        title: { key: "trace.upstream.noLive", params: { name: upstream.name } },
        details: [{ key: "trace.upstream.down", params: { count: down } }],
        sources: [upstream.directive.loc, directive.loc],
        nodeIds,
        edgeIds,
        status: "terminal"
      });
      world.outcome = {
        kind: "server-error",
        status: 502,
        reason: { key: "trace.upstream.noLive", params: { name: upstream.name } }
      };
      return;
    }

    details.push(balancingMessage(upstream));
    if (down > 0) details.push({ key: "trace.upstream.down", params: { count: down } });
    if (backups > 0) details.push({ key: "trace.upstream.backup", params: { count: backups } });
  } else {
    details.push({ key: "trace.upstream.noUpstream", params: { target: authority } });
    const targetId = targetNodeId(directive, url);
    nodeIds.push(targetId);
    edgeIds.push(edgeId(routeId, targetId, directive.name));
    if (containsVariables(url) && !hasResolverDirective) {
      world.limitations.push({ key: "trace.upstream.resolver", params: { directive: directive.name } });
    }
  }

  const headerScope = chain.find((scope) => childDirectives(scope, "proxy_set_header").length > 0);
  const headers = headerScope ? childDirectives(headerScope, "proxy_set_header") : [];
  expectation.headers = headers.map((header) => [header.args[0], ...header.args.slice(1)].join(" "));
  expectation.websocketUpgrade = hasWebsocketUpgrade(headers);
  if (expectation.websocketUpgrade) details.push({ key: "trace.upstream.websocket" });

  addStep(world, {
    phase: "upstream",
    title: { key: "trace.content.proxy", params: { directive: directive.name, target: authority } },
    details,
    sources: [directive.loc, ...(upstream ? [upstream.directive.loc] : [])],
    nodeIds,
    edgeIds,
    status: "terminal"
  });
  world.outcome = { kind: "proxy", proxy: expectation };
}

function hasWebsocketUpgrade(headers: NginxDirective[]): boolean {
  const upgrade = headers.find((h) => h.args[0]?.toLowerCase() === "upgrade");
  const connection = headers.find((h) => h.args[0]?.toLowerCase() === "connection");
  if (!upgrade || !connection) return false;
  const connValue = connection.args.slice(1).join(" ").trim();
  // `proxy_set_header Connection "";` is used to clear Connection for HTTP/1.1 keepalive, not WebSocket upgrade.
  return connValue !== "" && connValue !== '""' && connValue !== "''";
}

function findUpstream(world: World, authority: string, protocol: string): UpstreamModel | undefined {
  const pickHttp = (name: string) => world.model.upstreams.get(name)?.find((candidate) => candidate.context === "http");
  const direct = pickHttp(authority);
  if (direct) return direct;
  const separator = authority.lastIndexOf(":");
  if (separator < 0) return undefined;
  const port = authority.slice(separator + 1);
  const defaultPort = protocol === "https" || protocol === "grpcs" ? "443" : "80";
  return port === defaultPort ? pickHttp(authority.slice(0, separator)) : undefined;
}

function toBackend(server: UpstreamModel["servers"][number]): BackendExpectation {
  return {
    address: server.address,
    weight: server.weight,
    state: server.down ? "down" : server.backup ? "backup" : "primary"
  };
}

function balancingMessage(upstream: UpstreamModel): Message {
  const count = upstream.servers.filter((server) => !server.down).length;
  switch (upstream.balancing) {
    case "ip_hash":
      return { key: "trace.upstream.ipHash", params: { count } };
    case "hash":
      return { key: "trace.upstream.hash", params: { key: upstream.balancingParams.join(" "), count } };
    case "random":
      return { key: "trace.upstream.random", params: { count } };
    case "least_conn":
      return { key: "trace.upstream.leastConn", params: { count } };
    case "least_time":
      return { key: "trace.upstream.leastTime", params: { count } };
    default:
      return { key: "trace.upstream.roundRobin", params: { count } };
  }
}

function resolveTryFiles(world: World, directive: NginxDirective, queue: Fork[]) {
  const params = directive.args;
  if (params.length === 0) return;
  const request = world.scope.request;
  const probes = params.slice(0, -1);
  const routeId = world.location?.nodeId ?? world.server.nodeId;
  const stepId = directiveRouteNodeId(directive);
  const nodeIds = [routeId, stepId];
  const edgeIds = [edgeId(routeId, stepId, "try_files")];
  const sources = [directive.loc];

  world.limitations.push({ key: "trace.limit.filesystem" });
  degrade(world, "medium");

  const evaluatedLast = evaluate(params[params.length - 1], world.scope);
  if (!evaluatedLast.known) degrade(world, "low");
  const last = evaluatedLast.text;
  const [fallbackUri, fallbackArgs] = splitArgs(last);
  const code = /^=(\d+)$/.exec(last);
  const named = last.startsWith("@");
  const fallback: Message = code
    ? { key: "trace.content.tryFilesReturn", params: { status: Number(code[1]) } }
    : named
      ? { key: "trace.content.tryFilesNamed", params: { name: last } }
      : { key: "trace.content.tryFilesFallback", params: { target: fallbackArgs ? last : fallbackUri } };
  const hit: Message = { key: "trace.content.tryFilesHit", params: { path: request.uri } };
  const probeDetails: Message[] =
    probes.length > 0
      ? [
          {
            key: "trace.content.tryFiles",
            params: { candidates: probes.map((probe) => evaluate(probe, world.scope).text).join("  ") }
          }
        ]
      : [];

  const takeFallback = (target: World) => {
    if (code) {
      const status = Number(code[1]);
      target.outcome = { kind: outcomeKindForStatus(status), status, reason: fallback, conditional: hit };
      return;
    }
    if (named) {
      const location = target.server.namedLocations.find((candidate) => candidate.pattern === last);
      if (!location) {
        target.outcome = {
          kind: "server-error",
          status: 500,
          reason: { key: "trace.content.namedMissing", params: { name: last } },
          conditional: hit
        };
        return;
      }
      target.pending = { kind: "named", location };
      return;
    }
    target.pending = {
      kind: "redirect",
      uri: fallbackUri.startsWith("/") ? fallbackUri : `/${fallbackUri}`,
      args: fallbackArgs
    };
  };

  // When `try_files` finds a file, nginx proceeds to this location's content handler (`fastcgi_pass`, `proxy_pass`, or static).
  const takeHit = (target: World) => resolveContentHandler(target, queue, hit);

  // Interactive filesystem assumption overrides the heuristic and suppresses the opposite fork.
  if (world.filesystemAssumption === "exists") {
    addStep(world, { phase: "content", title: hit, details: [fallback, ...probeDetails], sources, nodeIds, edgeIds });
    world.assumptions.push({ key: "trace.tryFiles.assumeExists" });
    world.assumedFilesystem = true;
    takeHit(world);
    return;
  }
  if (world.filesystemAssumption === "missing") {
    addStep(world, { phase: "content", title: fallback, details: [hit, ...probeDetails], sources, nodeIds, edgeIds });
    world.assumptions.push({ key: "trace.tryFiles.assumeMissing" });
    world.assumedFilesystem = true;
    takeFallback(world);
    return;
  }

  // Files are more likely to exist when the URI carries an extension; otherwise the fallback is the common case.
  const likelyFile =
    !request.uri.endsWith("/") && /\.[A-Za-z0-9]{1,8}$/.test(request.uri.slice(request.uri.lastIndexOf("/") + 1));
  const branch = (assumption: Message, take: (target: World) => void) => {
    if (world.forksLeft <= 0 || world.assumedFilesystem) return;
    world.forksLeft -= 1;
    const clone = cloneWorld(world);
    clone.assumptions.push(assumption);
    clone.assumedFilesystem = true;
    clone.conditional = undefined;
    take(clone);
    queue.push({ world: clone });
  };

  if (likelyFile) {
    addStep(world, { phase: "content", title: hit, details: [fallback, ...probeDetails], sources, nodeIds, edgeIds });
    branch({ key: "trace.tryFiles.assumeMissing" }, takeFallback);
    takeHit(world);
    return;
  }

  addStep(world, { phase: "content", title: fallback, details: [hit, ...probeDetails], sources, nodeIds, edgeIds });
  branch({ key: "trace.tryFiles.assumeExists" }, takeHit);
  takeFallback(world);
}

function outcomeKindForStatus(status: number): OutcomeKind {
  if (status >= 500) return "server-error";
  if (status === 403) return "forbidden";
  if (status === 404) return "not-found";
  if (status >= 400) return "rejected";
  if ([301, 302, 303, 307, 308].includes(status)) return "redirect";
  return "return";
}

function resolveStatic(world: World, queue: Fork[], via?: Message) {
  const request = world.scope.request;
  const location = world.location;
  const chain = configChain(world);
  const details: Message[] = via ? [via] : [];
  const nodeIds = location ? [location.nodeId] : [];

  const rootDirective = inheritedDirective(chain[0], "root", world.model.http);
  const root = rootDirective ? evaluate(rootDirective.args[0] ?? "html", world.scope) : literal("html");
  if (rootDirective && !root.known) degrade(world, "low");
  if (!rootDirective) details.push({ key: "trace.content.defaultRoot" });

  // `alias` is never inherited across locations/server in nginx.
  const aliasDirective = findInChain<NginxDirective>(localOnlyScopes(world), "alias");
  const alias = aliasDirective ? evaluate(aliasDirective.args[0] ?? "", world.scope) : undefined;
  const isRegexLocation = Boolean(location?.kind.startsWith("regex"));
  const prefixLength = alias && location && !location.named && !isRegexLocation ? location.pattern.length : 0;
  const documentRoot = alias?.text ?? root.text;
  // In a regex location, `alias` specifies the full file path directly.
  const file = alias
    ? isRegexLocation
      ? alias.text
      : `${alias.text}${request.uri.slice(prefixLength)}`
    : `${root.text}${request.uri}`;
  world.scope.documentRoot = documentRoot;

  const indexDirective = inheritedDirective(chain[0], "index", world.model.http);
  const indexFiles = indexDirective ? indexDirective.args : ["index.html"];
  const autoindex = inheritedDirective(chain[0], "autoindex", world.model.http)?.args[0] === "on";
  const sources = [rootDirective, aliasDirective, indexDirective]
    .filter((item): item is NginxDirective => Boolean(item))
    .map((item) => item.loc);

  world.limitations.push({ key: "trace.limit.filesystem" });
  degrade(world, "medium");

  /** Queues the other side of a filesystem assumption as an alternative outcome. */
  const otherwise = (assumption: Message, outcome: RouteOutcome) => {
    if (world.filesystemAssumption !== "auto" || world.forksLeft <= 0 || world.assumedFilesystem) return;
    world.forksLeft -= 1;
    const clone = cloneWorld(world);
    clone.assumptions.push(assumption);
    clone.assumedFilesystem = true;
    clone.conditional = undefined;
    clone.outcome = outcome;
    applyErrorPage(clone);
    queue.push({ world: clone });
  };

  if (request.uri.endsWith("/")) {
    const firstIndex = indexFiles[0] ?? "index.html";
    const indexName = firstIndex.startsWith("/") ? firstIndex : `${request.uri}${firstIndex}`;
    const indexFile = firstIndex.startsWith("/")
      ? `${root.text}${firstIndex}`
      : alias
        ? `${alias.text}${request.uri.slice(prefixLength)}${firstIndex}`
        : `${documentRoot}${indexName}`;
    const missing: RouteOutcome = autoindex
      ? { kind: "directory-listing", reason: { key: "trace.content.otherwiseListing" } }
      : { kind: "forbidden", status: 403, reason: { key: "trace.content.otherwiseForbidden" } };
    addStep(world, {
      phase: "content",
      title: { key: "trace.content.directory", params: { uri: request.uri, files: indexFiles.join(", ") } },
      details: [
        ...details,
        { key: "trace.content.indexRedirect", params: { file: indexFile, uri: indexName } },
        missing.reason as Message
      ],
      sources,
      nodeIds
    });
    if (world.filesystemAssumption === "missing") {
      world.assumptions.push({ key: "trace.static.assumeNoIndex" });
      world.assumedFilesystem = true;
      world.outcome = missing;
      return;
    }
    world.conditional ??= missing.reason as Message;
    otherwise({ key: "trace.static.assumeNoIndex" }, missing);
    world.assumedFilesystem = true;
    const [uri, args] = splitArgs(indexName);
    world.pending = { kind: "redirect", uri, args };
    return;
  }

  addStep(world, {
    phase: "content",
    title: { key: "trace.content.staticFile", params: { file } },
    details: [...details, { key: "trace.content.otherwiseDirectory" }, { key: "trace.content.otherwiseNotFound" }],
    sources,
    nodeIds
  });
  if (world.filesystemAssumption === "missing") {
    world.assumptions.push({ key: "trace.static.assumeMissing" });
    world.assumedFilesystem = true;
    world.outcome = { kind: "not-found", status: 404, reason: { key: "trace.content.otherwiseNotFound" } };
    return;
  }
  world.outcome = {
    kind: "static",
    static: { documentRoot, file, indexFiles, autoindex },
    conditional: world.conditional ?? { key: "trace.content.otherwiseNotFound" }
  };
  otherwise(
    { key: "trace.static.assumeMissing" },
    { kind: "not-found", status: 404, reason: { key: "trace.content.otherwiseNotFound" } }
  );
}

function splitArgs(target: string): [string, string] {
  const index = target.indexOf("?");
  return index >= 0 ? [target.slice(0, index), target.slice(index + 1)] : [target, ""];
}

/** Applies the first `error_page` rule covering the outcome's status. Returns true when processing continues. */
export function applyErrorPage(world: World): boolean {
  const status = world.outcome?.status;
  const recursive =
    inheritedDirective(configChain(world)[0], "recursive_error_pages", world.model.http)?.args[0] === "on";
  if ((world.inErrorPage && !recursive) || world.hasCustomBody || status === undefined || status < 400) return false;

  const pages = inheritedDirectives(configChain(world)[0], "error_page", world.model.http);
  const page = pages.find((directive) => directive.args.some((arg) => /^\d+$/.test(arg) && Number(arg) === status));
  if (!page) return false;

  const rest = page.args.filter((arg) => !/^\d+$/.test(arg));
  let overwrite: string | undefined;
  if (rest[0] === "=") {
    overwrite = "=";
    rest.shift();
  } else if (/^=\d+$/.test(rest[0] ?? "")) {
    overwrite = rest.shift()!.slice(1);
  } else if (rest[0]?.startsWith("=@")) {
    overwrite = "=";
    rest[0] = rest[0].slice(1);
  }
  const target = evaluate(rest[0] ?? "", world.scope).text;
  // In nginx: `=code` overwrites with `code`; bare `=` adopts the target's response code; no `=` keeps the original error status.
  const overwriteCode = overwrite && overwrite !== "=" ? Number(overwrite) : undefined;
  world.errorStatus = overwrite === "=" ? undefined : (overwriteCode ?? status);
  world.inErrorPage = true;

  if (target.startsWith("/")) {
    if (world.scope.request.method !== "HEAD") world.scope.request.method = "GET";
    const [uri, args] = splitArgs(target);
    addStep(world, {
      phase: "error-page",
      title: { key: "trace.errorPage.redirect", params: { status, target } },
      details: overwriteCode ? [{ key: "trace.errorPage.overwrite", params: { status: overwriteCode } }] : [],
      sources: [page.loc],
      nodeIds: world.location ? [world.location.nodeId] : []
    });
    world.pending = { kind: "redirect", uri, args };
    world.outcome = undefined;
    return true;
  }

  if (target.startsWith("@")) {
    // Named location error pages preserve the original request method in nginx.
    const named = world.server.namedLocations.find((location) => location.pattern === target);
    addStep(world, {
      phase: "error-page",
      title: { key: "trace.errorPage.named", params: { status, target } },
      sources: [page.loc]
    });
    if (!named) {
      world.outcome = {
        kind: "server-error",
        status: 500,
        reason: { key: "trace.content.namedMissing", params: { name: target } }
      };
      return false;
    }
    world.pending = { kind: "named", location: named };
    world.outcome = undefined;
    return true;
  }

  // Anything else is a redirect to an external location, 302 unless a code is given.
  const redirectStatus = overwriteCode ?? 302;
  world.errorStatus = redirectStatus;
  addStep(world, {
    phase: "error-page",
    title: { key: "trace.errorPage.external", params: { status, target, code: redirectStatus } },
    sources: [page.loc],
    status: "terminal"
  });
  world.outcome = { kind: "redirect", status: redirectStatus, location: target };
  return false;
}
