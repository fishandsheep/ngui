import { childDirectives, contextOf, hash, type NginxBlock, type NginxDirective, type ServerContext } from "./ast";
import { compileRegex, type CompiledRegex } from "./regex";

/**
 * A typed, navigable view of a parsed configuration: the one place that
 * knows how `listen`, `server_name`, `location`, `upstream` and `map` are
 * spelled. Everything downstream (analysis, tracing, topology) works from
 * this model instead of re-reading the syntax tree.
 */

export interface ListenModel {
  id: string;
  directive: NginxDirective;
  /** Arguments exactly as written, joined by spaces. */
  text: string;
  /** `*` for wildcard listeners, otherwise the literal address or `unix:` path. */
  address: string;
  port?: number;
  /** True when the port was not written and the context default was applied. */
  implicitPort: boolean;
  ssl: boolean;
  defaultServer: boolean;
  udp: boolean;
  /** Remaining parameters such as `http2`, `ipv6only=on`. */
  flags: string[];
  nodeId: string;
}

export type ServerNameKind = "exact" | "wildcard-head" | "wildcard-tail" | "regex" | "catch-all";

export interface ServerNameModel {
  directive: NginxDirective;
  name: string;
  kind: ServerNameKind;
  /** For regex names: the pattern without the leading `~`. */
  regex?: CompiledRegex;
  /** True when nginx refuses to start because of this name. */
  invalid?: boolean;
}

export type LocationModifier = "" | "=" | "^~" | "~" | "~*";

export interface LocationModel {
  directive: NginxBlock;
  id: string;
  nodeId: string;
  serverId: string;
  modifier: LocationModifier;
  pattern: string;
  kind: "exact" | "prefix-priority" | "prefix" | "regex-case-sensitive" | "regex-case-insensitive" | "named";
  regex?: CompiledRegex;
  /** True for `location @name`. */
  named: boolean;
  parent?: LocationModel;
  nested: LocationModel[];
  /** Position among regex locations of the same nesting level, which decides match order. */
  regexOrder: number;
}

export interface ServerModel {
  id: string;
  nodeId: string;
  directive: NginxBlock;
  context: ServerContext;
  names: ServerNameModel[];
  listens: ListenModel[];
  locations: LocationModel[];
  /** Every location including nested ones, in document order. */
  allLocations: LocationModel[];
  namedLocations: LocationModel[];
}

export interface UpstreamServerModel {
  directive: NginxDirective;
  address: string;
  host: string;
  port?: number;
  weight: number;
  maxFails: number;
  failTimeout: string;
  backup: boolean;
  down: boolean;
}

export type BalancingMethod = "round-robin" | "ip_hash" | "least_conn" | "hash" | "random" | "least_time";

export interface UpstreamModel {
  id: string;
  name: string;
  directive: NginxBlock;
  context: ServerContext;
  nodeId: string;
  servers: UpstreamServerModel[];
  balancing: BalancingMethod;
  balancingParams: string[];
  keepalive?: number;
}

export interface MapEntryModel {
  match: string;
  value: string;
  regex?: CompiledRegex;
}

export interface MapModel {
  id: string;
  directive: NginxBlock;
  source: string;
  target: string;
  hostnames: boolean;
  entries: MapEntryModel[];
  defaultValue?: string;
}

export interface ConfigModel {
  root: NginxBlock;
  servers: ServerModel[];
  httpServers: ServerModel[];
  streamServers: ServerModel[];
  /** Upstreams by name; more than one entry means a duplicate definition. */
  upstreams: Map<string, UpstreamModel[]>;
  maps: MapModel[];
  /** The first `http` block, used for inherited settings. */
  http?: NginxBlock;
  mergeSlashes: boolean;
  /** True when parse errors or truncation left parts of the configuration unread. */
  incomplete: boolean;
}

const LISTEN_FLAGS = new Set([
  "ssl",
  "http2",
  "proxy_protocol",
  "deferred",
  "bind",
  "reuseport",
  "ipv6only",
  "backlog",
  "so_keepalive",
  "accept_filter",
  "setfib",
  "fastopen",
  "http3",
  "quic",
  "multipath",
  "ssl_certificate",
  "ssl_certificate_key",
  "aspf"
]);

const BALANCING_DIRECTIVES: Record<string, BalancingMethod> = {
  ip_hash: "ip_hash",
  least_conn: "least_conn",
  hash: "hash",
  random: "random",
  least_time: "least_time"
};

export function buildConfigModel(root: NginxBlock): ConfigModel {
  const http = root.children.find((child): child is NginxBlock => "children" in child && child.name === "http");
  const model: ConfigModel = {
    root,
    servers: [],
    httpServers: [],
    streamServers: [],
    upstreams: new Map(),
    maps: [],
    http,
    mergeSlashes: readMergeSlashes(http),
    incomplete: false
  };

  for (const directive of iterBlocks(root)) {
    if (directive.name === "server") {
      const context = contextOf(directive);
      if (context !== "http" && context !== "stream") continue;
      const server = buildServer(directive, context);
      model.servers.push(server);
      (context === "http" ? model.httpServers : model.streamServers).push(server);
    } else if (directive.name === "upstream") {
      const upstream = buildUpstream(directive, contextOf(directive) === "stream" ? "stream" : "http");
      const existing = model.upstreams.get(upstream.name);
      if (existing) existing.push(upstream);
      else model.upstreams.set(upstream.name, [upstream]);
    } else if (directive.name === "map") {
      model.maps.push(buildMap(directive));
    }
  }

  return model;
}

function* iterBlocks(root: NginxBlock): Generator<NginxBlock, void, void> {
  const stack = [...root.children].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if ("children" in node) {
      yield node;
      for (let index = node.children.length - 1; index >= 0; index -= 1) stack.push(node.children[index]);
    }
  }
}

function readMergeSlashes(http?: NginxBlock) {
  const directive = http && childDirectives(http, "merge_slashes")[0];
  return directive ? directive.args[0] !== "off" : true;
}

function buildServer(directive: NginxBlock, context: ServerContext): ServerModel {
  const id = directive.id;
  const server: ServerModel = {
    id,
    nodeId: `${context}-server-${id}`,
    directive,
    context,
    names: [],
    listens: [],
    locations: [],
    allLocations: [],
    namedLocations: []
  };

  for (const child of directive.children) {
    if ("children" in child) {
      if (child.name === "location") {
        const location = buildLocation(child, server, undefined);
        server.locations.push(location);
        if (location.named) server.namedLocations.push(location);
      }
      continue;
    }
    if (child.name === "server_name") {
      server.names.push(...parseServerNames(child));
    } else if (child.name === "listen") {
      server.listens.push(parseListen(child, context));
    }
  }

  const flatten = (location: LocationModel) => {
    server.allLocations.push(location);
    location.nested.forEach(flatten);
  };
  server.locations.forEach(flatten);

  let regexOrder = 0;
  for (const location of server.allLocations) {
    if (location.kind.startsWith("regex")) location.regexOrder = regexOrder++;
  }

  return server;
}

function buildLocation(directive: NginxBlock, server: ServerModel, parent: LocationModel | undefined): LocationModel {
  const [first = "", second] = directive.args;
  const modifier = (["=", "^~", "~", "~*"].includes(first) ? first : "") as LocationModifier;
  const pattern = modifier ? (second ?? "") : first;
  const named = pattern.startsWith("@");
  const kind: LocationModel["kind"] = named
    ? "named"
    : modifier === "="
      ? "exact"
      : modifier === "^~"
        ? "prefix-priority"
        : modifier === "~"
          ? "regex-case-sensitive"
          : modifier === "~*"
            ? "regex-case-insensitive"
            : "prefix";

  const location: LocationModel = {
    directive,
    id: directive.id,
    nodeId: `route-${directive.id}`,
    serverId: server.id,
    modifier,
    pattern,
    kind,
    named,
    parent,
    nested: [],
    regexOrder: 0
  };

  if (kind === "regex-case-sensitive" || kind === "regex-case-insensitive") {
    location.regex = compileRegex(pattern, kind === "regex-case-insensitive");
  }

  for (const child of directive.children) {
    if ("children" in child && child.name === "location") {
      location.nested.push(buildLocation(child, server, location));
    }
  }

  return location;
}

export function parseListen(directive: NginxDirective, context: ServerContext): ListenModel {
  const args = directive.args;
  const target = args[0] ?? "";
  let address = "*";
  let port: number | undefined;
  let implicitPort = false;

  if (target.startsWith("unix:")) {
    address = target;
  } else if (target.startsWith("[")) {
    const bracketed = target.match(/^\[([^\]]+)\](?::(\d+))?$/);
    if (bracketed) {
      address = normalizeAddress(bracketed[1]);
      port = bracketed[2] ? Number(bracketed[2]) : undefined;
    } else {
      address = target;
    }
  } else if (/^\d+$/.test(target)) {
    port = Number(target);
  } else {
    const withPort = target.match(/^(.*):(\d+)$/);
    if (withPort) {
      address = normalizeAddress(withPort[1]);
      port = Number(withPort[2]);
    } else if (target) {
      address = normalizeAddress(target);
    }
  }

  if (port === undefined && context === "http") {
    port = 80;
    implicitPort = true;
  }

  const flags = args.slice(1).map((flag) => (flag === "default" ? "default_server" : flag));
  const knownFlags = flags.filter((flag) => LISTEN_FLAGS.has(flag.split("=")[0]));

  return {
    id: directive.id,
    directive,
    text: args.join(" "),
    address,
    port,
    implicitPort,
    ssl: flags.includes("ssl"),
    defaultServer: flags.includes("default_server"),
    udp: flags.includes("udp"),
    flags: knownFlags,
    nodeId: `${context}-entry-${hash(`${context} ${args.join(" ")}`)}-${directive.id}`
  };
}

function normalizeAddress(address: string) {
  const lower = address.toLowerCase();
  return lower === "" || lower === "*" || lower === "0.0.0.0" || lower === "::" ? "*" : lower;
}

export function parseServerNames(directive: NginxDirective): ServerNameModel[] {
  return directive.args.map((name) => {
    if (name.startsWith("~")) {
      const pattern = name.slice(1);
      // nginx matches server-name regexes case-insensitively only when they contain uppercase letters.
      const regex = compileRegex(pattern, /[A-Z]/.test(pattern));
      return { directive, name, kind: "regex", regex, invalid: pattern.length === 0 };
    }
    if (name === "_" || name === "--" || name === "$hostname") {
      return { directive, name, kind: "catch-all" };
    }
    const asterisks = name.split("*").length - 1;
    // `.example.com` is nginx's special form that matches the domain and its subdomains.
    if (asterisks === 0)
      return { directive, name, kind: name.startsWith(".") && name.length > 1 ? "wildcard-head" : "exact" };
    const head = name.length > 1 && (name.startsWith("*.") || name.startsWith("."));
    const tail = name.length > 2 && name.endsWith(".*");
    if (asterisks > 1 || !(head || tail)) return { directive, name, kind: "exact", invalid: true };
    return { directive, name, kind: head ? "wildcard-head" : "wildcard-tail" };
  });
}

function buildUpstream(directive: NginxBlock, context: ServerContext): UpstreamModel {
  const name = directive.args[0] ?? directive.id;
  const servers: UpstreamServerModel[] = [];
  let balancing: BalancingMethod = "round-robin";
  let balancingParams: string[] = [];
  let keepalive: number | undefined;

  for (const child of directive.children) {
    if ("children" in child) continue;
    if (child.name === "server") {
      servers.push(parseUpstreamServer(child));
    } else if (BALANCING_DIRECTIVES[child.name]) {
      balancing = BALANCING_DIRECTIVES[child.name];
      balancingParams = child.args;
    } else if (child.name === "keepalive" && /^\d+$/.test(child.args[0] ?? "")) {
      keepalive = Number(child.args[0]);
    }
  }

  return {
    id: directive.id,
    name,
    directive,
    context,
    nodeId: `upstream-${hash(name)}-${directive.id}`,
    servers,
    balancing,
    balancingParams,
    keepalive
  };
}

export function parseUpstreamServer(directive: NginxDirective): UpstreamServerModel {
  const address = directive.args[0] ?? "";
  let host = address;
  let port: number | undefined;
  const withPort = address.match(/^(.*):(\d+)$/);
  if (address.startsWith("unix:")) {
    host = address;
  } else if (address.startsWith("[")) {
    const bracketed = address.match(/^\[([^\]]+)\](?::(\d+))?$/);
    if (bracketed) {
      host = bracketed[1];
      port = bracketed[2] ? Number(bracketed[2]) : undefined;
    }
  } else if (withPort) {
    host = withPort[1];
    port = Number(withPort[2]);
  }

  const params = directive.args.slice(1);
  const param = (key: string) => params.find((item) => item.startsWith(`${key}=`))?.slice(key.length + 1);

  return {
    directive,
    address,
    host,
    port,
    weight: Number(param("weight") ?? 1),
    maxFails: Number(param("max_fails") ?? 1),
    failTimeout: param("fail_timeout") ?? "10s",
    backup: params.includes("backup"),
    down: params.includes("down")
  };
}

function buildMap(directive: NginxBlock): MapModel {
  const map: MapModel = {
    id: directive.id,
    directive,
    source: directive.args[0] ?? "",
    target: directive.args[1] ?? "",
    hostnames: false,
    entries: []
  };

  for (const child of directive.children) {
    if ("children" in child) continue;
    if (child.name === "hostnames") {
      map.hostnames = true;
      continue;
    }
    if (child.name === "volatile" || child.name === "include") continue;
    const value = child.args.join(" ");
    if (child.name === "default") {
      map.defaultValue = value;
      continue;
    }
    const regex = /^~\*?(.*)$/.exec(child.name);
    map.entries.push({
      match: child.name,
      value,
      regex: regex && regex[1] ? compileRegex(regex[1], child.name.startsWith("~*")) : undefined
    });
  }

  return map;
}

/** Finds the directive that applies to `scope` for a setting nginx inherits unless redefined. */
export function inheritedDirective(
  scope: NginxBlock | undefined,
  name: string,
  http?: NginxBlock
): NginxDirective | undefined {
  let current = scope;
  while (current) {
    const found = childDirectives(current, name)[0];
    if (found) return found;
    if (current.name === "server") break;
    current = current.parent;
  }
  return http ? childDirectives(http, name)[0] : undefined;
}

/** All values for a setting that accumulates until a nearer scope redefines it (e.g. `error_page`). */
export function inheritedDirectives(scope: NginxBlock | undefined, name: string, http?: NginxBlock): NginxDirective[] {
  let current = scope;
  while (current) {
    const found = childDirectives(current, name);
    if (found.length > 0) return found;
    if (current.name === "server") break;
    current = current.parent;
  }
  return http ? childDirectives(http, name) : [];
}
