import type { Message } from "../../i18n/types";
import type { RouteRequest, Scheme } from "../types";

/**
 * Parses what a developer is likely to paste into the request field: a full
 * URL, `host:port/path`, a bare path, or `METHOD url`. Parts that are absent
 * keep their previous value so editing the host does not reset the port.
 */

export type PartialRequest = Partial<Omit<RouteRequest, "headers">>;

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS", "PATCH", "TRACE", "CONNECT"]);
const DEFAULT_PORTS: Record<Scheme, number> = { http: 80, https: 443 };

export interface RequestUrlResult {
  request?: PartialRequest;
  /** The text could not be understood as a request. */
  invalid?: Message;
  notes: Message[];
}

export function defaultPort(scheme: Scheme) {
  return DEFAULT_PORTS[scheme];
}

export function parseRequestUrl(input: string): RequestUrlResult {
  let text = input.trim();
  const notes: Message[] = [];
  const request: PartialRequest = {};

  if (!text) return { notes };

  const method = /^([A-Za-z]+)\s+(.*)$/.exec(text);
  if (method && METHODS.has(method[1].toUpperCase())) {
    request.method = method[1].toUpperCase();
    text = method[2].trim();
  }

  const scheme = /^(https?|wss?):\/\//i.exec(text);
  if (scheme) {
    const raw = scheme[1].toLowerCase();
    if (raw === "ws" || raw === "wss") {
      request.scheme = raw === "wss" ? "https" : "http";
      notes.push({ key: "request.note.wsScheme", params: { scheme: request.scheme } });
    } else {
      request.scheme = raw as Scheme;
    }
    text = text.slice(scheme[0].length);
  }

  if (text === "*" || text.startsWith("/") || text.startsWith("?")) {
    const [path, query] = splitQuery(text === "*" ? "*" : text.startsWith("?") ? `/${text}` : text);
    request.path = path;
    request.query = query;
    return finish(request, notes);
  }

  const authorityEnd = text.search(/[/?#]/);
  const authority = authorityEnd === -1 ? text : text.slice(0, authorityEnd);
  const rest = authorityEnd === -1 ? "" : text.slice(authorityEnd);
  const parsedAuthority = parseAuthority(authority);
  if (!parsedAuthority) {
    return { invalid: { key: "request.invalid.host", params: { value: authority } }, notes };
  }

  request.host = parsedAuthority.host;
  request.port = parsedAuthority.port;
  if (rest && !rest.startsWith("/")) {
    return { invalid: { key: "request.invalid.path", params: { value: rest } }, notes };
  }

  const [path, query] = splitQuery(rest || "/");
  request.path = path;
  request.query = query;

  return finish(request, notes);
}

function finish(request: PartialRequest, notes: Message[]): RequestUrlResult {
  if (request.scheme && request.port === undefined && request.host !== undefined) {
    request.port = DEFAULT_PORTS[request.scheme];
  }
  return { request, notes };
}

function splitQuery(target: string) {
  const hash = target.indexOf("#");
  const withoutFragment = hash >= 0 ? target.slice(0, hash) : target;
  const query = withoutFragment.indexOf("?");
  const path = query >= 0 ? withoutFragment.slice(0, query) : withoutFragment;
  return [
    path === "*" ? path : path && path.startsWith("/") ? path : path ? `/${path}` : "/",
    query >= 0 ? withoutFragment.slice(query + 1) : ""
  ] as const;
}

function parseAuthority(authority: string): { host: string; port?: number } | null {
  if (!authority) return { host: "" };

  if (authority.startsWith("[")) {
    const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(authority);
    if (!bracketed) return null;
    const port = validatePort(bracketed[2]);
    if (port === false) return null;
    return { host: bracketed[1].toLowerCase(), port };
  }

  const match = /^([^:/]+)(?::(\d+))?$/.exec(authority);
  if (!match) return null;
  const host = match[1].toLowerCase().replace(/\.$/, "");
  if (!/^[a-z0-9._*-]+$/.test(host)) return null;
  const port = validatePort(match[2]);
  if (port === false) return null;
  return { host, port };
}

function validatePort(value: string | undefined): number | undefined | false {
  if (value === undefined) return undefined;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : false;
}

/** Merges freshly typed parts with the request they replace. */
export function mergeRequest(previous: RouteRequest, next: PartialRequest): RouteRequest {
  const scheme = next.scheme ?? previous.scheme;
  const schemeChanged = next.scheme !== undefined && next.scheme !== previous.scheme;
  return {
    scheme,
    host: next.host ?? previous.host,
    port: next.port ?? (schemeChanged ? DEFAULT_PORTS[scheme] : previous.port),
    path: next.path ?? previous.path,
    query: next.query ?? previous.query,
    method: next.method ?? previous.method,
    headers: previous.headers
  };
}

export function formatRequestUrl(
  request: Pick<RouteRequest, "scheme" | "host" | "port" | "path" | "query"> & { method?: string }
) {
  const port = request.port && request.port !== DEFAULT_PORTS[request.scheme] ? `:${request.port}` : "";
  const path = request.path.startsWith("/") ? request.path : `/${request.path}`;
  const url = `${request.scheme}://${request.host}${port}${path}${request.query ? `?${request.query}` : ""}`;
  return request.method && request.method !== "GET" ? `${request.method} ${url}` : url;
}

export function createDefaultRequest(): RouteRequest {
  return { scheme: "https", host: "", port: 443, path: "/", query: "", method: "GET", headers: {} };
}
