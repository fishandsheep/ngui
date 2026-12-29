import type { BalancingMethod } from "./model";
import type { Message } from "../i18n/types";
import type { SourceLocation } from "./ast";

/** How directly a conclusion follows from the configuration text alone. */
export type Confidence = "high" | "medium" | "low";

export type IssueSeverity = "error" | "warning" | "info";

export interface ConfigIssue {
  id: string;
  severity: IssueSeverity;
  /** Stable identifier, also the translation key of the message. */
  messageKey: Message["key"];
  params?: Record<string, string | number>;
  /** Translation key of the suggested fix, if the check offers one. */
  suggestionKey?: Message["key"];
  loc: SourceLocation;
  relatedNodeIds?: string[];
  relatedEdgeIds?: string[];
  /** Syntax-tree nodes the finding is about; the topology builder links them to canvas elements. */
  directiveIds?: string[];
  /** `parse`: the text could not be fully parsed. `nginx`: nginx itself reported it in the pasted output. `check`: static inference. */
  source: "parse" | "nginx" | "check";
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export type Scheme = "http" | "https";

export type FilesystemAssumption = "auto" | "exists" | "missing";

export interface RouteRequest {
  scheme: Scheme;
  /** Lowercase hostname without port; empty when the client sends no Host. */
  host: string;
  port: number;
  /** Request target as the client sent it, query excluded. */
  path: string;
  /** Query string without the leading `?`. */
  query: string;
  method: string;
  /** Lowercased header names with dashes turned into underscores (`upgrade`, `x_api_key`). */
  headers: Record<string, string>;
  /** Optional interactive runtime assumption override for filesystem checks (`try_files`, static files). */
  assumptions?: {
    filesystem?: FilesystemAssumption;
  };
}

// ---------------------------------------------------------------------------
// Route traces
// ---------------------------------------------------------------------------

export type StepPhase =
  "request" | "server" | "rewrite" | "location" | "redirect" | "content" | "upstream" | "error-page" | "limit";
export type StepStatus = "matched" | "skipped" | "unknown" | "terminal";

export interface RouteStep {
  id: string;
  phase: StepPhase;
  title: Message;
  details: Message[];
  status: StepStatus;
  /** Source locations behind the step; clicking one jumps to the editor. */
  sources: SourceLocation[];
  nodeIds: string[];
  edgeIds: string[];
}

export type OutcomeKind =
  | "proxy"
  | "redirect"
  | "return"
  | "static"
  | "directory-listing"
  | "forbidden"
  | "not-found"
  | "rejected"
  | "server-error"
  | "unknown";

export interface BackendExpectation {
  address: string;
  weight: number;
  state: "primary" | "backup" | "down";
}

export interface ProxyExpectation {
  protocol: string;
  directive: string;
  /** Target without the URI part: an upstream name or `host:port`. */
  target: string;
  targetKnown: boolean;
  upstream?: {
    name: string;
    balancing: BalancingMethod;
    balancingParams: string[];
    backends: BackendExpectation[];
  };
  /** URI and query sent upstream. */
  uri: string;
  uriKnown: boolean;
  /** `proxy_set_header` values in effect, as written. */
  headers: string[];
  websocketUpgrade: boolean;
}

export interface StaticExpectation {
  documentRoot: string;
  /** File path nginx would open, when the URI names a file. */
  file?: string;
  indexFiles: string[];
  autoindex: boolean;
}

export interface ResponseHeaderEntry {
  name: string;
  value: string;
  always: boolean;
  /** True when the trace has a known status outside 2xx/3xx default codes and `always` is omitted. */
  omittedForStatus: boolean;
}

export interface ResponseHeadersExpectation {
  /** `add_header` directives in effect after applying inheritance rules. */
  effective: ResponseHeaderEntry[];
  /** Ancestor `add_header` names dropped by inheritance rules. */
  droppedInherited: string[];
}

export interface RouteOutcome {
  kind: OutcomeKind;
  /** Status nginx is expected to send, when it follows from the configuration. */
  status?: number;
  /** `Location` header value for redirects. */
  location?: string;
  /** Literal response body from `return code "text"`. */
  body?: string;
  /** Why the outcome could not be determined, for `unknown` outcomes. */
  reason?: Message;
  /** What happens instead when a runtime condition (usually file existence) is not met. */
  conditional?: Message;
  proxy?: ProxyExpectation;
  static?: StaticExpectation;
  responseHeaders?: ResponseHeadersExpectation;
}

export type ServerSelectionReason =
  "exact" | "wildcard-head" | "wildcard-tail" | "regex" | "default-server" | "first-listed" | "only-server";

export interface ServerSelection {
  serverId: string;
  nodeId: string;
  names: string[];
  reason: ServerSelectionReason;
  /** The name that matched, for name based reasons. */
  matchedName?: string;
  /** The listen socket, e.g. `*:80`. */
  listen: string;
  /** Number of servers sharing the listen socket. */
  peers: number;
}

export interface RouteTrace {
  status: "routed" | "no-server" | "invalid-request";
  outcome: RouteOutcome;
  confidence: Confidence;
  summary: Message;
  request: {
    scheme: Scheme;
    host: string;
    port: number;
    method?: string;
    /** Path as typed. */
    rawPath: string;
    /** Normalized URI nginx matches locations against. */
    uri: string;
    args: string;
    normalized: boolean;
  };
  steps: RouteStep[];
  server?: ServerSelection;
  /** Location node ids the request passed through, in order. */
  locationNodeIds: string[];
  /** Runtime assumptions this trace depends on, e.g. `if` conditions taken as true. */
  assumptions: Message[];
  /** Other possible outcomes when runtime values decide between branches. */
  alternatives: RouteTrace[];
  /** Canvas highlight: union of this trace and its alternatives. */
  nodeIds: string[];
  edgeIds: string[];
  /** What static analysis could not take into account. */
  limitations: Message[];
}

export interface NginxReport {
  status: "passed" | "failed" | "not-included";
  syntaxOk: boolean;
  testPassed: boolean;
  messages: {
    level?: "emerg" | "alert" | "crit" | "error" | "warn" | "notice" | "info";
    text: string;
    file?: string;
    fileLine?: number;
    line: number;
  }[];
}

// ---------------------------------------------------------------------------
// Topology
// ---------------------------------------------------------------------------

export type TopologyNodeType = "entry" | "server" | "route" | "upstream" | "target" | "variable";

export interface TopologyNode {
  id: string;
  type: TopologyNodeType;
  label: string;
  subtitle?: string;
  source?: SourceLocation;
  raw?: string;
  confidence?: Confidence;
  /** Set for `route` nodes created from a location block. */
  location?: {
    kind: string;
    pattern: string;
    modifier: string;
    named: boolean;
  };
  /** Directive identifiers that produced this node, used to link traces to the canvas. */
  directiveIds: string[];
  serverId?: string;
}

export type TopologyEdgeType = "flow" | "rewrite" | "map" | "dynamic";

export interface TopologyEdge {
  id: string;
  source: string;
  target: string;
  type: TopologyEdgeType;
  label?: string;
  sourceLocation?: SourceLocation;
  sourceRaw?: string;
  directiveIds: string[];
}

export interface TopologyGraph {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  issues: ConfigIssue[];
  /** Summary of the pasted text: files, nginx's own test result. */
  source: {
    files: { path: string; lines: number; startLine?: number }[];
    lineCount: number;
    truncated: boolean;
    nginx: NginxReport;
  };
}
