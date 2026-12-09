import type { Message } from "../../i18n/types";
import { childDirectives, type NginxBlock, type NginxDirective, type NginxNode, type SourceLocation } from "../ast";
import { directiveRouteNodeId, edgeId } from "../ids";
import { compileRegex } from "../regex";
import { cloneWorld, degrade, type Fork, type World } from "./world";
import { evaluate, evaluateCondition } from "./variables";

/**
 * Interpreter for the `ngx_http_rewrite_module` directives that run before a
 * location's content handler: `set`, `rewrite`, `return`, `break` and `if`.
 *
 * Flags follow nginx exactly: `last` restarts the location search, `break`
 * keeps the request in the current location, `redirect`/`permanent` answer
 * the client, and a replacement starting with `http://`, `https://` or
 * `$scheme` is an external redirect even without a flag.
 */

export type RewriteStop = "done" | "restart" | "break";

export interface RewriteRun {
  stop: RewriteStop;
  details: Message[];
  sources: SourceLocation[];
  nodeIds: string[];
  edgeIds: string[];
  forks: Fork[];
}

type RewriteEffect = "continue" | "terminal" | "last" | "break";

export function runRewrite(world: World, directives: NginxNode[], scope: "server" | "location", from = 0): RewriteRun {
  const run: RewriteRun = { stop: "done", details: [], sources: [], nodeIds: [], edgeIds: [], forks: [] };

  for (let index = from; index < directives.length; index += 1) {
    const node = directives[index];

    if ("children" in node) {
      if (node.name !== "if") continue;
      const args = conditionArgs(node);
      const text = args.join(" ");
      const condition = evaluateCondition(args, world.scope);

      if (condition.result === undefined) {
        const dependsOn = condition.dependsOn ?? text;
        world.limitations.push({ key: "trace.limit.runtime", params: { value: dependsOn } });
        run.details.push({ key: "trace.if.unknown", params: { condition: text, value: dependsOn } });
        degrade(world, "low");

        if (world.forksLeft > 0) {
          world.forksLeft -= 1;
          const fork = cloneWorld(world);
          fork.path = [...world.path, 1];
          fork.assumptions.push({ key: "trace.if.assumedTrue", params: { condition: text } });
          if (scope === "location") fork.activeIfs.push(node);
          run.forks.push({ world: fork, rewrite: { scope, body: node, directives, from: index + 1 } });
          world.path = [...world.path, 0];
        }
        continue;
      }

      run.details.push({ key: condition.result ? "trace.if.true" : "trace.if.false", params: { condition: text } });
      run.sources.push(node.loc);
      if (!condition.result) continue;

      if (scope === "location") world.activeIfs.push(node);
      setCaptures(world, condition.captures ?? [], condition.namedCaptures ?? {});

      const inner = runRewrite(world, node.children, scope);
      merge(run, inner);
      if (inner.stop !== "done" || world.outcome) {
        run.stop = inner.stop;
        return run;
      }
      continue;
    }

    let effect: RewriteEffect = "continue";
    switch (node.name) {
      case "set":
        applySet(world, node, run);
        break;
      case "rewrite":
        effect = applyRewrite(world, node, run);
        break;
      case "return":
        effect = applyReturn(world, node, run);
        break;
      case "break":
        run.details.push({ key: "trace.break" });
        run.sources.push(node.loc);
        effect = "break";
        break;
      default:
        break;
    }

    if (effect !== "continue") {
      run.stop = effect === "last" ? "restart" : effect === "break" ? "break" : "done";
      return run;
    }
  }

  return run;
}

/** nginx requires `if (…)` and strips the parentheses before evaluating the condition. */
export function conditionArgs(block: NginxBlock) {
  const args = [...block.args];
  if (args.length > 0 && args[0].startsWith("(")) args[0] = args[0].slice(1);
  if (args.length > 0 && args[args.length - 1].endsWith(")"))
    args[args.length - 1] = args[args.length - 1].slice(0, -1);
  return args.filter((arg) => arg !== "");
}

function merge(run: RewriteRun, inner: RewriteRun) {
  run.details.push(...inner.details);
  run.sources.push(...inner.sources);
  run.nodeIds.push(...inner.nodeIds);
  run.edgeIds.push(...inner.edgeIds);
  run.forks.push(...inner.forks);
}

function setCaptures(world: World, captures: string[], named: Record<string, string>) {
  world.scope.captures = captures;
  world.scope.namedCaptures = named;
}

function applySet(world: World, node: NginxDirective, run: RewriteRun) {
  const name = node.args[0];
  if (!name?.startsWith("$")) return;
  const value = evaluate(node.args[1] ?? "", world.scope);
  world.scope.variables.set(name.slice(1), value);
  run.details.push({ key: "trace.rewrite.set", params: { name, value: value.text } });
  run.sources.push(node.loc);
  if (!value.known) degrade(world, "low");
}

function applyRewrite(world: World, node: NginxDirective, run: RewriteRun): RewriteEffect {
  const [pattern, replacement = "", flag] = node.args;
  if (pattern === undefined) return "continue";
  const routeId = directiveRouteNodeId(node);
  const parentId = world.location?.nodeId ?? world.server.nodeId;
  run.sources.push(node.loc);
  run.nodeIds.push(routeId);
  run.edgeIds.push(edgeId(parentId, routeId, "rewrite"));

  const compiled = compileRegex(pattern);
  if (!compiled.regex) {
    world.limitations.push({ key: "trace.limit.regex", params: { pattern } });
    run.details.push({ key: "trace.rewrite.regexNotEvaluable", params: { pattern } });
    degrade(world, "low");
    return "continue";
  }

  const request = world.scope.request;
  const match = compiled.regex.exec(request.uri);
  if (!match) {
    // In nginx, a non-matching rewrite preserves previous captures.
    run.details.push({ key: "trace.rewrite.notMatched", params: { pattern } });
    return "continue";
  }

  setCaptures(world, match.slice(1), { ...(match.groups ?? {}) });

  let target = replacement;
  let dropArgs = false;
  if (target.endsWith("?")) {
    dropArgs = true;
    target = target.slice(0, -1);
  }

  const external = /^(https?:\/\/|\$scheme)/.test(target) || flag === "redirect" || flag === "permanent";
  const value = evaluate(target, world.scope);
  if (!value.known) degrade(world, "low");
  const unknown = value.unknownVariables.map((name) => `$${name}`).join(", ");

  if (external) {
    let location = value.text;
    if (!dropArgs && request.args) location += `${location.includes("?") ? "&" : "?"}${request.args}`;
    if (location.startsWith("/")) location = resolveRedirectLocation(world, location);
    const status = flag === "permanent" ? 301 : 302;
    run.details.push({ key: "trace.rewrite.redirect", params: { pattern, location, status } });
    world.outcome = { kind: "redirect", status, location };
    return "terminal";
  }

  if (!value.known) {
    world.limitations.push({ key: "trace.limit.runtime", params: { value: unknown } });
    run.details.push({ key: "trace.rewrite.unknownTarget", params: { pattern, value: unknown } });
    world.outcome = {
      kind: "unknown",
      reason: { key: "trace.rewrite.unknownTarget", params: { pattern, value: unknown } }
    };
    return "terminal";
  }

  if (!value.text) {
    run.details.push({ key: "trace.rewrite.emptyUri", params: { pattern } });
    world.outcome = {
      kind: "server-error",
      status: 500,
      reason: { key: "trace.rewrite.emptyUri", params: { pattern } }
    };
    return "terminal";
  }

  const question = value.text.indexOf("?");
  request.uri = question >= 0 ? value.text.slice(0, question) : value.text;
  const replacementArgs = question >= 0 ? value.text.slice(question + 1) : "";
  request.args = dropArgs ? replacementArgs : [replacementArgs, request.args].filter(Boolean).join("&");
  world.validUnparsedUri = false;
  world.internal = true;

  if (flag === "break") {
    // `break` keeps the request here and cancels any pending restart.
    world.uriChanged = false;
    world.validLocation = false;
    run.details.push({ key: "trace.rewrite.break", params: { pattern, uri: value.text } });
    return "break";
  }

  world.uriChanged = true;
  run.details.push(
    flag === "last"
      ? { key: "trace.rewrite.last", params: { pattern, uri: value.text } }
      : { key: "trace.rewrite.matched", params: { pattern, uri: value.text } }
  );
  return flag === "last" ? "last" : "continue";
}

function applyReturn(world: World, node: NginxDirective, run: RewriteRun): RewriteEffect {
  const [first = "", ...rest] = node.args;
  const routeId = directiveRouteNodeId(node);
  run.sources.push(node.loc);
  run.nodeIds.push(routeId);
  run.edgeIds.push(edgeId(world.location?.nodeId ?? world.server.nodeId, routeId, "return"));

  let status: number;
  let text: string;
  if (/^\d+$/.test(first)) {
    status = Number(first);
    text = rest.join(" ");
  } else if (/^(https?:\/\/|\$scheme)/.test(first)) {
    status = 302;
    text = first;
  } else {
    run.details.push({ key: "trace.return.invalid", params: { value: first } });
    return "continue";
  }

  const value = evaluate(text, world.scope);
  if (!value.known) degrade(world, "low");

  if (status === 444) {
    run.details.push({ key: "trace.return.close" });
    world.outcome = { kind: "rejected", status: 444, reason: { key: "trace.return.close" } };
    return "terminal";
  }

  const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
  if (REDIRECT_STATUSES.has(status)) {
    const location = value.text.startsWith("/") ? resolveRedirectLocation(world, value.text) : value.text;
    run.details.push(
      location
        ? { key: "trace.return.redirect", params: { status, location } }
        : { key: "trace.return.status", params: { status } }
    );
    world.outcome = { kind: "redirect", status, location };
    return "terminal";
  }

  world.hasCustomBody = Boolean(text);
  run.details.push(
    text ? { key: "trace.return.body", params: { status } } : { key: "trace.return.status", params: { status } }
  );
  world.outcome = {
    kind:
      status >= 500
        ? "server-error"
        : status === 403
          ? "forbidden"
          : status === 404
            ? "not-found"
            : status >= 400
              ? "rejected"
              : "return",
    status,
    ...(text ? { body: value.text } : {})
  };
  return "terminal";
}

/** Resolves relative redirect targets respecting `absolute_redirect`, `port_in_redirect`, and `server_name_in_redirect`. */
export function resolveRedirectLocation(world: World, targetWithQuery: string): string {
  const scopes: NginxBlock[] = [];
  if (world.activeIfs.length > 0) scopes.push(world.activeIfs[world.activeIfs.length - 1]);
  let current: NginxBlock | undefined = world.location?.directive;
  while (current) {
    scopes.push(current);
    if (current.name === "server") break;
    current = current.parent;
  }
  if (!scopes.some((s) => s.name === "server")) scopes.push(world.server.directive);
  if (world.model.http) scopes.push(world.model.http);

  const setting = (name: string) => {
    for (const scope of scopes) {
      const found = childDirectives(scope, name)[0];
      if (found) return found.args[0];
    }
    return undefined;
  };

  if (setting("absolute_redirect") === "off") return targetWithQuery;
  const serverNameInRedirect = setting("server_name_in_redirect") === "on";
  const portInRedirect = setting("port_in_redirect") !== "off";
  const host = serverNameInRedirect
    ? world.server.names[0]?.name || world.scope.request.host || ""
    : world.scope.request.host || world.server.names[0]?.name || "";
  const defaultPort = world.scope.request.scheme === "https" ? 443 : 80;
  const port = portInRedirect && world.scope.request.port !== defaultPort ? `:${world.scope.request.port}` : "";
  return `${world.scope.request.scheme}://${host}${port}${targetWithQuery}`;
}
