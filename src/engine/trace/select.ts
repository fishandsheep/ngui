import type { Message } from "../../i18n/types";
import { PASS_DIRECTIVES } from "../directives";
import type { LocationModel, ServerModel, ServerNameModel } from "../model";
import { matchesRegex } from "../regex";
import type { ServerSelectionReason } from "../types";

/**
 * Virtual server and location selection, following nginx's documented
 * precedence: exact name, longest leading wildcard, longest trailing
 * wildcard, first matching regex, then the socket's default server. Locations:
 * exact match, otherwise longest prefix (used directly when `^~`), otherwise
 * first matching regex in configuration order, otherwise the remembered prefix.
 */

export interface ServerMatch {
  server: ServerModel;
  reason: ServerSelectionReason;
  matchedName?: string;
  captures: string[];
  namedCaptures: Record<string, string>;
  unevaluable: string[];
  details: Message[];
}

export function selectServer(servers: ServerModel[], host: string, port: number): ServerMatch {
  const unevaluable: string[] = [];
  const details: Message[] = [];

  if (host) {
    const exact = findName(servers, host, (name) => name.kind === "exact" && name.name === host);
    if (exact) {
      details.push({ key: "trace.server.exact", params: { host, name: exact.name.name } });
      return finish(exact.server, "exact", exact.name.name, exact);
    }

    const head = longestWildcard(servers, host, "wildcard-head");
    if (head) {
      details.push({ key: "trace.server.wildcard", params: { host, name: head.name.name } });
      return finish(head.server, "wildcard-head", head.name.name, head);
    }

    const tail = longestWildcard(servers, host, "wildcard-tail");
    if (tail) {
      details.push({ key: "trace.server.wildcard", params: { host, name: tail.name.name } });
      return finish(tail.server, "wildcard-tail", tail.name.name, tail);
    }

    for (const server of servers) {
      for (const name of server.names) {
        if (name.kind !== "regex") continue;
        const matched = regexNameMatches(name, host);
        if (matched === undefined) unevaluable.push(name.name);
        if (!matched) continue;
        details.push({ key: "trace.server.regex", params: { host, name: name.name } });
        return {
          server,
          reason: "regex",
          matchedName: name.name,
          captures: matched.captures,
          namedCaptures: matched.namedCaptures,
          unevaluable,
          details
        };
      }
    }
  }

  const flagged = servers.find((server) =>
    server.listens.some((listen) => listen.port === port && listen.defaultServer)
  );
  const fallback = flagged ?? servers[0];
  const reason: ServerSelectionReason = flagged
    ? "default-server"
    : servers.length === 1
      ? "only-server"
      : "first-listed";
  const names = fallback.names.map((name) => name.name).join(" ") || fallback.nodeId;
  details.push(
    !host
      ? { key: "trace.server.noHost", params: { names } }
      : flagged
        ? { key: "trace.server.defaultFlag", params: { host, names } }
        : { key: "trace.server.firstListed", params: { host, names } }
  );
  return { server: fallback, reason, captures: [], namedCaptures: {}, unevaluable, details };
}

function finish(
  server: ServerModel,
  reason: ServerSelectionReason,
  matchedName: string,
  match: { captures: string[]; namedCaptures: Record<string, string> }
): ServerMatch {
  return {
    server,
    reason,
    matchedName,
    captures: match.captures,
    namedCaptures: match.namedCaptures,
    unevaluable: [],
    details: []
  };
}

function findName(servers: ServerModel[], host: string, predicate: (name: ServerNameModel) => boolean) {
  for (const server of servers) {
    // nginx logs "conflicting server name ... ignored" and keeps the first definition.
    const name = server.names.find((candidate) => !candidate.invalid && predicate(candidate));
    if (name) return { server, name, captures: [], namedCaptures: {} };
  }
  return undefined;
}

function longestWildcard(servers: ServerModel[], host: string, kind: ServerNameModel["kind"]) {
  let best: { server: ServerModel; name: ServerNameModel } | undefined;
  for (const server of servers) {
    for (const name of server.names) {
      if (name.invalid || name.kind !== kind || !wildcardMatches(name, host)) continue;
      if (!best || name.name.length > best.name.name.length) best = { server, name };
    }
  }
  return best ? { ...best, captures: [], namedCaptures: {} } : undefined;
}

export function wildcardMatches(name: ServerNameModel, host: string) {
  if (name.kind === "wildcard-head") {
    // `*.example.com` matches subdomains only; `.example.com` also matches the bare domain.
    return name.name.startsWith("*.")
      ? host.endsWith(name.name.slice(1))
      : host === name.name.slice(1) || host.endsWith(name.name);
  }
  if (name.kind === "wildcard-tail") return host.startsWith(name.name.slice(0, -1));
  return false;
}

function regexNameMatches(name: ServerNameModel, host: string) {
  if (!name.regex) return false;
  if (!name.regex.regex) return undefined;
  const match = name.regex.regex.exec(host);
  return match ? { captures: match.slice(1), namedCaptures: { ...(match.groups ?? {}) } } : false;
}

export type LocationSearchStatus = "ok" | "again" | "done" | "declined";

export interface LocationSearch {
  status: LocationSearchStatus;
  /** The location whose configuration applies; undefined when nothing matched. */
  location?: LocationModel;
  /** Set when nginx answers 301 before regexes are considered. */
  autoRedirect?: LocationModel;
  details: Message[];
  unevaluable: string[];
}

export function findLocation(locations: LocationModel[], uri: string): LocationSearch {
  const search = searchLevel(locations, uri);
  return { ...search, location: search.location, details: search.details };
}

function searchLevel(locations: LocationModel[], uri: string): LocationSearch {
  const details: Message[] = [];
  const unevaluable: string[] = [];

  const exact = locations.find((location) => location.kind === "exact" && location.pattern === uri);
  if (exact) {
    details.push({ key: "trace.location.exact", params: { pattern: exact.pattern } });
    return { status: "ok", location: exact, details, unevaluable };
  }

  // A prefix ending in `/` that proxies answers 301 for the same URI without the
  // slash, unless a prefix location matches the URI itself.
  const slashRedirect = locations.find(
    (location) => isPrefix(location) && location.pattern === `${uri}/` && hasPassDirective(location)
  );
  const prefix = longestPrefix(locations, uri);
  if (!prefix && slashRedirect) {
    details.push({ key: "trace.location.prefix", params: { pattern: slashRedirect.pattern } });
    return { status: "done", location: slashRedirect, autoRedirect: slashRedirect, details, unevaluable };
  }
  if (prefix) {
    details.push(
      prefix.kind === "prefix-priority"
        ? { key: "trace.location.prefixPriority", params: { pattern: prefix.pattern } }
        : { key: "trace.location.prefix", params: { pattern: prefix.pattern } }
    );

    let status: LocationSearchStatus = "again";
    let location = prefix;
    if (prefix.nested.length > 0) {
      const nested = searchLevel(prefix.nested, uri);
      status = nested.status;
      if (nested.location) location = nested.location;
      details.push(...nested.details);
      unevaluable.push(...nested.unevaluable);
      if (nested.autoRedirect) return { ...nested, details, unevaluable };
    }

    if (status === "ok") return { status, location, details, unevaluable };

    if (prefix.kind !== "prefix-priority") {
      const regex = matchRegex(locations, uri, details, unevaluable);
      if (regex) {
        const inner = regex.nested.length > 0 ? searchLevel(regex.nested, uri) : undefined;
        return {
          status: "ok",
          location: inner?.location ?? regex,
          details: [...details, ...(inner?.details ?? [])],
          unevaluable
        };
      }
    } else if (locations.some((location) => location.kind.startsWith("regex"))) {
      details.push({
        key: "trace.location.regexSkipped",
        params: {
          patterns: locations
            .filter((location) => location.kind.startsWith("regex"))
            .map((location) => location.pattern)
            .join(" | ")
        }
      });
    }

    return { status, location, details, unevaluable };
  }

  const regex = matchRegex(locations, uri, details, unevaluable);
  return regex ? { status: "ok", location: regex, details, unevaluable } : { status: "declined", details, unevaluable };
}

const isPrefix = (location: LocationModel) => location.kind === "prefix" || location.kind === "prefix-priority";

function longestPrefix(locations: LocationModel[], uri: string) {
  let best: LocationModel | undefined;
  for (const location of locations) {
    if (!isPrefix(location)) continue;
    if (!uri.startsWith(location.pattern)) continue;
    if (!best || location.pattern.length > best.pattern.length) best = location;
  }
  return best;
}

function matchRegex(locations: LocationModel[], uri: string, details: Message[], unevaluable: string[]) {
  const candidates = locations
    .filter((location) => location.kind.startsWith("regex"))
    .sort((left, right) => left.regexOrder - right.regexOrder);
  if (candidates.length === 0) return undefined;

  const checked: string[] = [];
  for (const location of candidates) {
    const matched = location.regex ? matchesRegex(location.regex, uri) : undefined;
    if (matched === undefined) {
      unevaluable.push(location.pattern);
      continue;
    }
    if (!matched) {
      checked.push(location.pattern);
      continue;
    }
    if (checked.length > 0)
      details.push({ key: "trace.location.regexChecked", params: { patterns: checked.join(" | ") } });
    details.push({ key: "trace.location.regex", params: { pattern: location.pattern, modifiers: location.modifier } });
    return location;
  }

  details.push({
    key: "trace.location.regexNone",
    params: { count: checked.length, patterns: checked.slice(0, 6).join(" | ") }
  });
  return undefined;
}

function hasPassDirective(location: LocationModel) {
  return location.directive.children.some((child) => !("children" in child) && PASS_DIRECTIVES.includes(child.name));
}
