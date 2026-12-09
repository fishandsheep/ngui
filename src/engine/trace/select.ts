import type { Message } from "../../i18n/types";
import { PASS_DIRECTIVES } from "../directives";
import type { LocationModel, ServerModel, ServerNameModel } from "../model";
import { execRegex } from "../regex";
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
  const normalizedHost = host.toLowerCase();

  // Exact match runs even for empty Host (`server_name ""`), and `.example.com` also matches `example.com` exactly.
  const exact = findName(
    servers,
    (name) =>
      (name.kind === "exact" && name.name.toLowerCase() === normalizedHost) ||
      (normalizedHost !== "" &&
        name.kind === "wildcard-head" &&
        name.name.startsWith(".") &&
        name.name.slice(1).toLowerCase() === normalizedHost)
  );
  if (exact) {
    details.push({ key: "trace.server.exact", params: { host: normalizedHost, name: exact.name.name } });
    return finish(exact.server, "exact", exact.name.name, exact, details, unevaluable);
  }

  if (normalizedHost) {
    const head = longestWildcard(servers, normalizedHost, "wildcard-head");
    if (head) {
      details.push({ key: "trace.server.wildcard", params: { host: normalizedHost, name: head.name.name } });
      return finish(head.server, "wildcard-head", head.name.name, head, details, unevaluable);
    }

    const tail = longestWildcard(servers, normalizedHost, "wildcard-tail");
    if (tail) {
      details.push({ key: "trace.server.wildcard", params: { host: normalizedHost, name: tail.name.name } });
      return finish(tail.server, "wildcard-tail", tail.name.name, tail, details, unevaluable);
    }

    for (const server of servers) {
      for (const name of server.names) {
        if (name.kind !== "regex") continue;
        const matched = regexNameMatches(name, normalizedHost);
        if (matched === undefined) unevaluable.push(name.name);
        if (!matched) continue;
        details.push({ key: "trace.server.regex", params: { host: normalizedHost, name: name.name } });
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
    !normalizedHost
      ? { key: "trace.server.noHost", params: { names } }
      : flagged
        ? { key: "trace.server.defaultFlag", params: { host: normalizedHost, names } }
        : { key: "trace.server.firstListed", params: { host: normalizedHost, names } }
  );
  return { server: fallback, reason, captures: [], namedCaptures: {}, unevaluable, details };
}

function finish(
  server: ServerModel,
  reason: ServerSelectionReason,
  matchedName: string,
  match: { captures: string[]; namedCaptures: Record<string, string> },
  details: Message[],
  unevaluable: string[]
): ServerMatch {
  return {
    server,
    reason,
    matchedName,
    captures: match.captures,
    namedCaptures: match.namedCaptures,
    unevaluable,
    details
  };
}

function findName(servers: ServerModel[], predicate: (name: ServerNameModel) => boolean) {
  for (const server of servers) {
    // nginx logs "conflicting server name ... ignored" and keeps the first definition.
    const name = server.names.find((candidate) => !candidate.invalid && predicate(candidate));
    if (name) return { server, name, captures: [], namedCaptures: {} };
  }
  return undefined;
}

function wildcardWeight(name: ServerNameModel) {
  if (name.kind === "wildcard-head") {
    return name.name.startsWith("*.") ? name.name.length - 2 : name.name.length - 1;
  }
  if (name.kind === "wildcard-tail") {
    return name.name.length - 2;
  }
  return name.name.length;
}

function longestWildcard(servers: ServerModel[], host: string, kind: ServerNameModel["kind"]) {
  let best: { server: ServerModel; name: ServerNameModel; weight: number } | undefined;
  for (const server of servers) {
    for (const name of server.names) {
      if (name.invalid || name.kind !== kind || !wildcardMatches(name, host)) continue;
      const weight = wildcardWeight(name);
      if (!best || weight > best.weight) best = { server, name, weight };
    }
  }
  return best ? { server: best.server, name: best.name, captures: [], namedCaptures: {} } : undefined;
}

export function wildcardMatches(name: ServerNameModel, host: string) {
  const lowered = name.name.toLowerCase();
  const target = host.toLowerCase();
  if (name.kind === "wildcard-head") {
    // `*.example.com` matches subdomains only; `.example.com` also matches the bare domain.
    return lowered.startsWith("*.")
      ? target.endsWith(lowered.slice(1))
      : target === lowered.slice(1) || target.endsWith(lowered);
  }
  if (name.kind === "wildcard-tail") return target.startsWith(lowered.slice(0, -1));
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
  /** Captures populated when a regex location matched. */
  captures?: string[];
  namedCaptures?: Record<string, string>;
  details: Message[];
  unevaluable: string[];
}

export function findLocation(locations: LocationModel[], uri: string): LocationSearch {
  return searchLevel(locations, uri);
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
  // slash when it is more specific than any matching prefix (e.g. `/api/` beats `/`).
  const slashRedirect = locations.find(
    (location) => isPrefix(location) && location.pattern === `${uri}/` && hasPassDirective(location)
  );
  const prefix = longestPrefix(locations, uri);
  if (slashRedirect && (!prefix || prefix.pattern.length < uri.length)) {
    details.push({ key: "trace.location.prefix", params: { pattern: slashRedirect.pattern } });
    return { status: "done", location: slashRedirect, autoRedirect: slashRedirect, details, unevaluable };
  }
  if (prefix) {
    details.push(
      prefix.kind === "prefix-priority"
        ? { key: "trace.location.prefixPriority", params: { pattern: prefix.pattern } }
        : { key: "trace.location.prefix", params: { pattern: prefix.pattern } }
    );

    let status: LocationSearchStatus = prefix.kind === "prefix-priority" ? "ok" : "again";
    let location = prefix;
    let captures: string[] | undefined;
    let namedCaptures: Record<string, string> | undefined;
    if (prefix.nested.length > 0) {
      const nested = searchLevel(prefix.nested, uri);
      if (nested.status === "ok") status = "ok";
      if (nested.location) location = nested.location;
      if (nested.captures) captures = nested.captures;
      if (nested.namedCaptures) namedCaptures = nested.namedCaptures;
      details.push(...nested.details);
      unevaluable.push(...nested.unevaluable);
      if (nested.autoRedirect) return { ...nested, details, unevaluable };
    }

    if (prefix.kind === "prefix-priority") {
      if (locations.some((item) => item.kind.startsWith("regex"))) {
        details.push({
          key: "trace.location.regexSkipped",
          params: {
            patterns: locations
              .filter((item) => item.kind.startsWith("regex"))
              .map((item) => item.pattern)
              .join(" | ")
          }
        });
      }
      return { status: "ok", location, captures, namedCaptures, details, unevaluable };
    }

    if (status === "ok") return { status, location, captures, namedCaptures, details, unevaluable };

    const regex = matchRegex(locations, uri, details, unevaluable);
    if (regex) {
      const inner = regex.location.nested.length > 0 ? searchLevel(regex.location.nested, uri) : undefined;
      return {
        status: "ok",
        location: inner?.location ?? regex.location,
        captures: inner?.captures ?? regex.captures,
        namedCaptures: inner?.namedCaptures ?? regex.namedCaptures,
        details: [...details, ...(inner?.details ?? [])],
        unevaluable: [...unevaluable, ...(inner?.unevaluable ?? [])]
      };
    }

    return { status, location, captures, namedCaptures, details, unevaluable };
  }

  const regex = matchRegex(locations, uri, details, unevaluable);
  if (regex) {
    const inner = regex.location.nested.length > 0 ? searchLevel(regex.location.nested, uri) : undefined;
    return {
      status: "ok",
      location: inner?.location ?? regex.location,
      captures: inner?.captures ?? regex.captures,
      namedCaptures: inner?.namedCaptures ?? regex.namedCaptures,
      details: [...details, ...(inner?.details ?? [])],
      unevaluable: [...unevaluable, ...(inner?.unevaluable ?? [])]
    };
  }
  return { status: "declined", details, unevaluable };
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
    const matched = location.regex ? execRegex(location.regex, uri) : undefined;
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
    return {
      location,
      captures: matched.slice(1),
      namedCaptures: { ...(matched.groups ?? {}) }
    };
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
