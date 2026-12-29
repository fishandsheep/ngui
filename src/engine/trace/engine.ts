import type { Message } from "../../i18n/types";
import { childDirectives } from "../ast";
import { edgeId, entryNodeId, locationNodeId, serverNodeId } from "../ids";
import type { ConfigModel, LocationModel, ServerModel } from "../model";
import type { RouteOutcome, RouteRequest, RouteStep, RouteTrace } from "../types";
import { applyErrorPage, resolveContent, resolveResponseHeaders } from "./content";
import { normalizeUri } from "./normalize";
import { resolveRedirectLocation, runRewrite, type RewriteRun } from "./rewrite";
import { findLocation, selectServer, type ServerMatch } from "./select";
import { addStep, degrade, type Fork, type World } from "./world";
import type { VariableScope } from "./variables";

/**
 * Static request tracing.
 *
 * The engine follows nginx's own request phases for the subset of http
 * routing that can be decided from configuration text: normalize the URI,
 * pick the listen socket and virtual server, run rewrite directives, search
 * locations, resolve the content handler and apply error pages. Every step
 * explains itself; anything runtime-dependent lowers confidence instead of
 * being guessed.
 */

/** nginx lets the URI change nine times; the tenth change fails with 500. */
const MAX_URI_CHANGES = 9;
/** Cap total forked worlds to prevent combinatorial explosion on configs with many unknown `if`s. */
const MAX_WORLDS = 16;

interface Resume {
  in: "server" | "location";
  run: () => RewriteRun;
}

export function traceRequest(model: ConfigModel, request: RouteRequest): RouteTrace {
  // Callers normally pass the query separately; a `?query` inside the path is accepted as well.
  const question = request.path.indexOf("?");
  request = {
    ...request,
    host: request.host.trim().toLowerCase().replace(/\.$/, ""),
    method: request.method.toUpperCase(),
    path: question >= 0 ? request.path.slice(0, question) : request.path,
    query: question >= 0 ? request.path.slice(question + 1) : request.query
  };
  const normalized = normalizeUri(request.path, request.query, model.mergeSlashes);
  const requestStep: RouteStep = {
    id: "request",
    phase: "request",
    title: { key: "trace.request.title", params: { request: describeRequest(request) } },
    details: normalized.notes,
    status: "matched",
    sources: [],
    nodeIds: [],
    edgeIds: []
  };
  const info: RouteTrace["request"] = {
    scheme: request.scheme,
    host: request.host,
    port: request.port,
    method: request.method,
    rawPath: request.path,
    uri: normalized.uri,
    args: normalized.args,
    normalized: normalized.changed
  };

  if (normalized.rejected) {
    return simpleTrace("invalid-request", { kind: "rejected", status: 400, reason: normalized.rejected }, info, [
      requestStep
    ]);
  }

  // In nginx, an HTTP server block with no `listen` directive implicitly listens on port 80.
  const listeners = model.httpServers.filter((server) =>
    server.listens.length > 0 ? server.listens.some((listen) => listen.port === request.port) : request.port === 80
  );
  if (listeners.length === 0) {
    const stream = model.streamServers.some((server) => server.listens.some((listen) => listen.port === request.port));
    const ports = [
      ...new Set(
        model.httpServers.flatMap((server) =>
          server.listens.length > 0
            ? server.listens.map((listen) => listen.port).filter((port): port is number => port !== undefined)
            : [80]
        )
      )
    ].sort((a, b) => a - b);
    const reason: Message =
      !model.http && model.httpServers.length === 0
        ? { key: "trace.noServer.noHttp" }
        : stream
          ? { key: "trace.noServer.streamPort", params: { port: request.port } }
          : { key: "trace.noServer.title", params: { port: request.port, ports: ports.join(", ") } };
    return simpleTrace("no-server", { kind: "not-found", reason }, info, [
      requestStep,
      {
        id: "server",
        phase: "server",
        title: reason,
        details: [],
        status: "terminal",
        sources: [],
        nodeIds: [],
        edgeIds: []
      }
    ]);
  }

  const selection = selectServer(listeners, request.host, request.port);
  // Respect server-level `merge_slashes` on the selected server or socket default server.
  const defaultServer =
    listeners.find((s) => s.listens.some((l) => l.port === request.port && l.defaultServer)) ?? listeners[0];
  const serverMergeDirective =
    childDirectives(defaultServer.directive, "merge_slashes")[0] ??
    childDirectives(selection.server.directive, "merge_slashes")[0];
  const effectiveMergeSlashes = serverMergeDirective ? serverMergeDirective.args[0] !== "off" : model.mergeSlashes;
  const effectiveNormalized =
    effectiveMergeSlashes === model.mergeSlashes
      ? normalized
      : normalizeUri(request.path, request.query, effectiveMergeSlashes);
  if (effectiveNormalized !== normalized) {
    info.uri = effectiveNormalized.uri;
    info.args = effectiveNormalized.args;
    info.normalized = effectiveNormalized.changed;
    requestStep.details = effectiveNormalized.notes;
  }

  const serverStep = buildServerStep(selection, request, listeners);

  const socketSsl = listeners.some((server) => server.listens.some((item) => item.port === request.port && item.ssl));
  const mismatch =
    request.scheme === "https" && !socketSsl
      ? "trace.server.sslMismatchHttps"
      : request.scheme === "http" && socketSsl
        ? "trace.server.sslMismatchHttp"
        : undefined;
  if (mismatch) {
    serverStep.status = "terminal";
    serverStep.details.push({ key: mismatch });
    attachServerHighlight(serverStep, selection.server, request.port);
    return simpleTrace(
      "routed",
      { kind: "rejected", status: request.scheme === "http" ? 400 : undefined, reason: { key: mismatch } },
      info,
      [requestStep, serverStep]
    );
  }

  attachServerHighlight(serverStep, selection.server, request.port);

  const initial = createWorld(
    model,
    request,
    effectiveNormalized.uri,
    effectiveNormalized.args,
    selection,
    requestStep
  );
  if (model.incomplete) initial.limitations.push({ key: "trace.limit.incomplete" });
  const queue: Fork[] = [];
  const worlds: World[] = [initial];
  runWorld(initial, queue);

  while (queue.length > 0 && worlds.length < MAX_WORLDS) {
    const fork = queue.shift() as Fork;
    const rewrite = fork.rewrite;
    runWorld(
      fork.world,
      queue,
      rewrite
        ? {
            in: rewrite.scope,
            run: () => {
              const body = runRewrite(fork.world, rewrite.body.children, rewrite.scope);
              if (body.stop !== "done" || fork.world.outcome) return body;
              const rest = runRewrite(fork.world, rewrite.directives, rewrite.scope, rewrite.from);
              return {
                ...rest,
                details: [...body.details, ...rest.details],
                sources: [...body.sources, ...rest.sources],
                nodeIds: [...body.nodeIds, ...rest.nodeIds],
                edgeIds: [...body.edgeIds, ...rest.edgeIds]
              };
            }
          }
        : undefined
    );
    worlds.push(fork.world);
  }

  // Fewer assumptions first; between equally assumed branches the taken `if` leads.
  worlds.sort(
    (left, right) => left.assumptions.length - right.assumptions.length || comparePaths(left.path, right.path)
  );

  const alternatives = worlds
    .slice(1)
    .map((world) => toTrace(world, request, info, selection, serverStep, listeners.length));
  const trace = toTrace(worlds[0], request, info, selection, serverStep, listeners.length);
  trace.alternatives = alternatives;
  for (const alternative of alternatives) {
    collect(alternative.steps, trace);
    alternative.limitations.forEach((message) => {
      if (!trace.limitations.some((existing) => JSON.stringify(existing) === JSON.stringify(message)))
        trace.limitations.push(message);
    });
  }
  return trace;
}

function simpleTrace(
  status: RouteTrace["status"],
  outcome: RouteOutcome,
  info: RouteTrace["request"],
  steps: RouteStep[]
): RouteTrace {
  const trace: RouteTrace = {
    status,
    outcome,
    confidence: "high",
    summary: outcome.reason ?? { key: "trace.summary.unknown", params: { request: describeInfo(info) } },
    request: info,
    steps,
    locationNodeIds: [],
    assumptions: [],
    alternatives: [],
    nodeIds: [],
    edgeIds: [],
    limitations: []
  };
  collect(steps, trace);
  return trace;
}

function describeRequest(request: RouteRequest) {
  const port = request.port === (request.scheme === "https" ? 443 : 80) ? "" : `:${request.port}`;
  return `${request.method} ${request.scheme}://${request.host || "*"}${port}${request.path}${request.query ? `?${request.query}` : ""}`;
}

function describeInfo(info: RouteTrace["request"]) {
  const defaultPort = info.scheme === "https" ? 443 : 80;
  return `${info.scheme}://${info.host || "*"}${info.port !== defaultPort ? `:${info.port}` : ""}${info.rawPath}`;
}

function comparePaths(left: number[], right: number[]) {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    if (a !== b) return b - a;
  }
  return 0;
}

function attachServerHighlight(step: RouteStep, server: ServerModel, port: number) {
  const entries =
    server.listens.length > 0
      ? server.listens.filter((listen) => listen.port === port).map(entryNodeId)
      : [`${server.context}-entry-default-${server.id}`];
  step.nodeIds = [...entries, serverNodeId(server)];
  step.edgeIds = entries.map((entry) => edgeId(entry, serverNodeId(server), "serves"));
}

function buildServerStep(selection: ServerMatch, request: RouteRequest, listeners: ServerModel[]): RouteStep {
  const details = [...selection.details];
  if (listeners.length > 1) details.push({ key: "trace.server.peers", params: { count: listeners.length } });
  for (const name of selection.unevaluable) details.push({ key: "trace.server.regexNotEvaluable", params: { name } });

  const others = listeners.filter(
    (server) =>
      server !== selection.server &&
      server.listens.some((listen) => listen.port === request.port && listen.address !== "*")
  );
  if (
    others.length > 0 &&
    !selection.server.listens.some((listen) => listen.port === request.port && listen.address === "*")
  ) {
    details.push({
      key: "trace.server.addressDependent",
      params: {
        names: others.map((server) => server.names.map((name) => name.name).join(" ") || server.nodeId).join(", ")
      }
    });
  }

  return {
    id: "server",
    phase: "server",
    title: {
      key: "trace.server.title",
      params: {
        names: selection.server.names.map((name) => name.name).join(" ") || selection.server.nodeId,
        listen: `*:${request.port}`
      }
    },
    details,
    status: "matched",
    sources: [selection.server.directive.loc, ...selection.server.names.map((name) => name.directive.loc)],
    nodeIds: [],
    edgeIds: []
  };
}

function createWorld(
  model: ConfigModel,
  request: RouteRequest,
  uri: string,
  args: string,
  selection: ServerMatch,
  requestStep: RouteStep
): World {
  const scope: VariableScope = {
    request: {
      scheme: request.scheme,
      host: request.host,
      port: request.port,
      rawUri: `${request.path}${request.query ? `?${request.query}` : ""}`,
      uri,
      args,
      method: request.method,
      headers: request.headers,
      serverName: selection.server.names[0]?.name ?? ""
    },
    captures: selection.captures,
    namedCaptures: selection.namedCaptures,
    variables: new Map(),
    maps: model.maps.filter((m) => m.context === "http")
  };
  return {
    model,
    server: selection.server,
    scope,
    activeIfs: [],
    validUnparsedUri: true,
    validLocation: true,
    internal: false,
    uriChanged: false,
    uriChanges: 0,
    forksLeft: 3,
    path: [],
    assumptions: [],
    limitations: [],
    confidence: selection.unevaluable.length > 0 ? "low" : "high",
    locationNodeIds: [],
    visited: new Map(),
    visitedOrder: [],
    assumedFilesystem: false,
    filesystemAssumption: request.assumptions?.filesystem ?? "auto",
    collapsing: false,
    inErrorPage: false,
    hasCustomBody: false,
    steps: [requestStep]
  };
}

function runWorld(world: World, queue: Fork[], resume?: Resume) {
  for (let cycle = 0; cycle <= MAX_URI_CHANGES + 1; cycle += 1) {
    const pending = applyPending(world);
    const settled = settle(world);
    if (settled !== null) {
      if (settled === "stop") break;
      continue;
    }

    if (pending !== "named" && pending !== "location-search" && (!resume || resume.in === "server")) {
      const run = resume?.run() ?? runRewrite(world, world.server.directive.children, "server");
      resume = undefined;
      recordRewrite(world, run, queue, "server");
      // Server-level rewrites already feed the updated URI into location selection; do not re-trigger an extra redirect after location entry.
      world.uriChanged = false;
      const afterRewrite = settle(world);
      if (afterRewrite === "stop") break;
      if (afterRewrite === "restart") continue;
    }

    if (!resume || resume.in === "location") {
      if (!world.location) {
        enterLocation(world);
        const afterLocation = settle(world);
        if (afterLocation === "stop") break;
        if (afterLocation === "restart") continue;
      }

      const run = resume?.run() ?? runRewrite(world, world.location?.directive.children ?? [], "location");
      resume = undefined;
      recordRewrite(world, run, queue, "location");
      const afterRewrite = settle(world);
      if (afterRewrite === "stop") break;
      if (afterRewrite === "restart") continue;
      if (run.stop === "restart" || (run.stop === "done" && world.uriChanged)) {
        // Location `rewrite ... last` (or flag-less rewrite) jumps to find_config (location search), not server_rewrite.
        world.pending = {
          kind: "redirect",
          uri: world.scope.request.uri,
          args: world.scope.request.args,
          skipServerRewrite: true
        };
        continue;
      }
    }

    resolveContent(world, queue);
    if (settle(world) !== null) break;
  }

  if (!world.outcome) {
    world.outcome = { kind: "unknown", reason: { key: "trace.limit.gaveUp" } };
    degrade(world, "low");
  }
}

/**
 * Applies `error_page` to a finished outcome.
 * Returns `null` while no outcome exists, `"stop"` when the request is
 * complete and `"restart"` when an error page moved the request elsewhere.
 */
function settle(world: World): "stop" | "restart" | null {
  if (!world.outcome) return null;
  return applyErrorPage(world) ? "restart" : "stop";
}

/** Applies an internal redirect or named-location jump. Returns the kind applied, if any. */
function applyPending(world: World): "named" | "redirect" | "location-search" | undefined {
  const pending = world.pending;
  if (!pending) return undefined;
  world.pending = undefined;

  if (pending.kind === "named") {
    // nginx jumps straight to the named location's rewrite phase.
    world.location = pending.location;
    world.lastLocation = pending.location;
    world.locationNodeIds.push(pending.location.nodeId);
    world.internal = true;
    world.validUnparsedUri = false;
    world.activeIfs = [];
    world.uriChanged = false;
    addStep(world, {
      phase: "location",
      title: { key: "trace.location.named", params: { name: pending.location.pattern } },
      sources: [pending.location.directive.loc],
      nodeIds: [serverNodeId(world.server), pending.location.nodeId],
      edgeIds: [edgeId(serverNodeId(world.server), pending.location.nodeId, "named")]
    });
    return "named";
  }

  // The same request state again means the next phases repeat exactly; nginx
  // still counts every change, but the repeated steps are dropped from the trace.
  const state = `${world.inErrorPage}|${world.scope.request.method}|${pending.uri}?${pending.args}|${[...world.scope.variables].map(([name, value]) => `${name}=${value.text}`).join(",")}`;
  if (world.visited.has(state)) {
    // Everything from the previous state onwards repeats what was traced since its first visit.
    world.collapsing = true;
    world.collapsedFrom ??= world.visitedOrder[world.visitedOrder.length - 1] ?? world.steps.length;
  } else {
    world.visited.set(state, world.steps.length);
    world.visitedOrder.push(world.steps.length);
  }

  world.uriChanges += 1;
  if (world.uriChanges > MAX_URI_CHANGES) {
    world.collapsing = false;
    if (world.collapsedFrom !== undefined) world.steps.length = world.collapsedFrom;
    addStep(world, {
      phase: "redirect",
      title: { key: "trace.limit.cycle", params: { limit: MAX_URI_CHANGES } },
      status: "terminal"
    });
    world.outcome = {
      kind: "server-error",
      status: 500,
      reason: { key: "trace.limit.cycle", params: { limit: MAX_URI_CHANGES } }
    };
    return undefined;
  }

  world.scope.request.uri = pending.uri;
  world.scope.request.args = pending.args;
  world.uriChanged = false;
  world.validUnparsedUri = false;
  world.internal = true;
  world.validLocation = true;
  world.location = undefined;
  world.activeIfs = [];
  return pending.skipServerRewrite ? "location-search" : "redirect";
}

function enterLocation(world: World) {
  const search = findLocation(world.server.locations, world.scope.request.uri);
  const serverId = serverNodeId(world.server);

  if (search.autoRedirect) {
    const chain = locationChain(search.autoRedirect);
    const args = world.scope.request.args ? `?${world.scope.request.args}` : "";
    const target = resolveRedirectLocation(world, `${search.autoRedirect.pattern}${args}`);
    addStep(world, {
      phase: "location",
      title: { key: "trace.location.autoRedirect", params: { pattern: search.autoRedirect.pattern, location: target } },
      details: search.details,
      sources: chain.map((item) => item.directive.loc),
      nodeIds: [serverId, ...chain.map(locationNodeId)],
      edgeIds: chainEdges(serverId, chain),
      status: "terminal"
    });
    world.outcome = { kind: "redirect", status: 301, location: target };
    return;
  }

  const location = search.location;
  const chain = location ? locationChain(location) : [];
  const details = [...search.details];
  if (!location) details.push({ key: "trace.location.none", params: { uri: world.scope.request.uri } });
  if (search.unevaluable.length > 0) {
    degrade(world, "low");
    for (const pattern of search.unevaluable) {
      world.limitations.push({ key: "trace.limit.regex", params: { pattern } });
    }
  }

  // Populate regex captures when a regex location matched.
  if (search.captures) world.scope.captures = search.captures;
  if (search.namedCaptures) world.scope.namedCaptures = search.namedCaptures;

  world.location = location;
  world.lastLocation = location ?? world.lastLocation;
  world.locationNodeIds.push(...chain.map(locationNodeId));
  addStep(world, {
    phase: "location",
    title: location
      ? {
          key: "trace.location.title",
          params: { uri: world.scope.request.uri, location: chain.map((item) => item.pattern).join(" › ") }
        }
      : { key: "trace.location.titleServer", params: { uri: world.scope.request.uri } },
    details,
    sources: chain.map((item) => item.directive.loc),
    nodeIds: [serverId, ...chain.map(locationNodeId)],
    edgeIds: chainEdges(serverId, chain)
  });

  const internal = location ? childDirectives(location.directive, "internal") : [];
  if (location && !world.internal && internal.length > 0) {
    addStep(world, {
      phase: "location",
      title: { key: "trace.location.internal", params: { pattern: location.pattern } },
      sources: internal.map((directive) => directive.loc),
      status: "terminal"
    });
    world.outcome = {
      kind: "not-found",
      status: 404,
      reason: { key: "trace.location.internal", params: { pattern: location.pattern } }
    };
  }
}

function locationChain(location: LocationModel) {
  const chain: LocationModel[] = [];
  for (let current: LocationModel | undefined = location; current; current = current.parent) chain.unshift(current);
  return chain;
}

function chainEdges(serverId: string, chain: LocationModel[]) {
  const edges: string[] = [];
  let previous = serverId;
  for (const location of chain) {
    edges.push(edgeId(previous, locationNodeId(location), previous === serverId ? "matches" : "contains"));
    previous = locationNodeId(location);
  }
  return edges;
}

function recordRewrite(world: World, run: RewriteRun, queue: Fork[], scope: "server" | "location") {
  queue.push(...run.forks);
  if (run.details.length === 0 && run.sources.length === 0) return;
  addStep(world, {
    phase: "rewrite",
    title:
      scope === "server"
        ? { key: "trace.phase.serverRewrite" }
        : { key: "trace.phase.locationRewrite", params: { location: world.location?.pattern ?? "" } },
    details: run.details,
    status: world.outcome ? "terminal" : "matched",
    sources: run.sources,
    nodeIds: run.nodeIds,
    edgeIds: run.edgeIds
  });
}

function toTrace(
  world: World,
  request: RouteRequest,
  info: RouteTrace["request"],
  selection: ServerMatch,
  serverStep: RouteStep,
  peers: number
): RouteTrace {
  const steps = [serverStep, ...world.steps];
  // An error page keeps the original error status even though another handler produced the body.
  const baseOutcome = world.outcome as RouteOutcome;
  const effectiveStatus = world.errorStatus ?? baseOutcome.status;
  const responseHeaders = resolveResponseHeaders(world, effectiveStatus);
  const outcome: RouteOutcome = {
    ...baseOutcome,
    ...(world.errorStatus ? { status: world.errorStatus } : {}),
    ...(responseHeaders ? { responseHeaders } : {})
  };
  const trace: RouteTrace = {
    status: "routed",
    outcome: world.conditional ? { ...outcome, conditional: world.conditional } : outcome,
    confidence: world.confidence,
    summary: summarize({ ...world, outcome }, request),
    request: info,
    steps,
    server: {
      serverId: selection.server.id,
      nodeId: serverNodeId(selection.server),
      names: selection.server.names.map((name) => name.name),
      reason: selection.reason,
      matchedName: selection.matchedName,
      listen: `*:${request.port}`,
      peers
    },
    locationNodeIds: world.locationNodeIds,
    assumptions: world.assumptions,
    alternatives: [],
    nodeIds: [],
    edgeIds: [],
    limitations: dedupe(world.limitations)
  };
  collect(steps, trace);
  return trace;
}

function collect(steps: RouteStep[], trace: RouteTrace) {
  for (const step of steps) {
    for (const id of step.nodeIds) if (!trace.nodeIds.includes(id)) trace.nodeIds.push(id);
    for (const id of step.edgeIds) if (!trace.edgeIds.includes(id)) trace.edgeIds.push(id);
  }
}

function summarize(world: World, request: RouteRequest): Message {
  const outcome = world.outcome as RouteOutcome;
  const target = describeRequest(request);
  const where =
    (world.location ?? world.lastLocation)
      ? `location ${(world.location ?? world.lastLocation)?.pattern}`
      : "server level";
  switch (outcome.kind) {
    case "proxy":
      return {
        key: "trace.summary.proxy",
        params: {
          request: target,
          where,
          upstream: outcome.proxy?.upstream?.name ?? outcome.proxy?.target ?? "",
          uri: outcome.proxy?.uri ?? ""
        }
      };
    case "redirect":
      return {
        key: "trace.summary.redirect",
        params: { request: target, status: outcome.status ?? 302, location: outcome.location ?? "" }
      };
    case "return":
      return { key: "trace.summary.return", params: { request: target, status: outcome.status ?? 200, where } };
    case "static":
      return (outcome.status ?? 0) >= 400
        ? {
            key: "trace.summary.errorPage",
            params: { request: target, status: outcome.status ?? 500, where, file: outcome.static?.file ?? "" }
          }
        : { key: "trace.summary.static", params: { request: target, file: outcome.static?.file ?? "" } };
    case "directory-listing":
      return { key: "trace.summary.listing", params: { request: target, where } };
    case "forbidden":
      return { key: "trace.summary.forbidden", params: { request: target, where } };
    case "not-found":
      return { key: "trace.summary.notFound", params: { request: target, where } };
    case "server-error":
      return { key: "trace.summary.serverError", params: { request: target, status: outcome.status ?? 500, where } };
    case "rejected":
      return { key: "trace.summary.rejected", params: { request: target, status: outcome.status ?? 400 } };
    default:
      return { key: "trace.summary.unknown", params: { request: target } };
  }
}

function dedupe(messages: Message[]) {
  const seen = new Set<string>();
  return messages.filter((message) => {
    const key = JSON.stringify(message);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
