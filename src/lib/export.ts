import { responseHeaderFlag } from "./formatHelpers";
import { MARKDOWN_LABELS } from "../i18n/markdown";
import type { RouteRequest, RouteTrace, TopologyGraph } from "../engine";

/**
 * Export helpers: schema v2 JSON, Markdown diagnostic reports, Mermaid topology
 * diagrams, and optional redaction of hostnames/IPs/credentials. Everything
 * runs locally in the browser with zero network calls.
 */

export type ExportFormat = "json" | "png" | "markdown" | "mermaid";

export interface ExportOptions {
  includeDirectives: boolean;
  includeTrace: boolean;
  redact?: boolean;
  language: "en" | "zh";
  render: (message: { key: string; params?: Record<string, string | number> }) => string;
}

export interface TopologyExport {
  schemaVersion: 2;
  generatedAt: string;
  redacted?: boolean;
  source: TopologyGraph["source"];
  summary: {
    nodes: number;
    edges: number;
    servers: number;
    issues: { error: number; warning: number; info: number };
  };
  nodes: TopologyExportNode[];
  edges: TopologyExportEdge[];
  issues: TopologyExportIssue[];
  route?: RouteTraceExport;
}

export interface TopologyExportNode {
  id: string;
  type: string;
  label: string;
  subtitle?: string;
  serverId?: string;
  location?: TopologyGraph["nodes"][number]["location"];
  directive?: string;
  sourceLocation?: { file?: string; line: number; fileLine?: number };
}

export interface TopologyExportEdge {
  id: string;
  source: string;
  target: string;
  type: string;
  label?: string;
  directive?: string;
  sourceLocation?: { file?: string; line: number; fileLine?: number };
}

export interface TopologyExportIssue {
  severity: string;
  code: string;
  message: string;
  params?: Record<string, string | number>;
  suggestion?: string;
  directive?: string;
  location: { file?: string; line: number; fileLine?: number };
}

export interface RouteTraceExport {
  request: RouteTrace["request"];
  outcome: RouteTrace["outcome"];
  confidence: RouteTrace["confidence"];
  summary: string;
  steps: { phase: string; title: string; details: string[]; sources: { file?: string; line: number }[] }[];
  limitations: string[];
}

const SENSITIVE_HEADER_NAMES =
  "authorization|proxy-authorization|x-api-key|api-key|x-auth-token|x-token|cookie|set-cookie|http_authorization";
const SENSITIVE_HEADER_EXACT = new RegExp(`^(?:${SENSITIVE_HEADER_NAMES})$`, "i");
const SENSITIVE_DIRECTIVE_PATTERN = new RegExp(
  String.raw`(\b(?:proxy_set_header|add_header|fastcgi_param|uwsgi_param|scgi_param)\s+(?:${SENSITIVE_HEADER_NAMES})\s+)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^;\s]+)`,
  "gi"
);
const SENSITIVE_HEADER_LINE_PATTERN = new RegExp(
  String.raw`((?:^|\n)\s*(?:${SENSITIVE_HEADER_NAMES})\s*[: ]\s*)([^\n]+)`,
  "gi"
);

const SECRET_VARIABLE = /\$[a-z0-9_]*(?:token|secret|password|passwd|api_?key|private_?key|credential)[a-z0-9_]*/
  .source;
const SECRET_SET = new RegExp(
  "(\\bset\\s+" + SECRET_VARIABLE + "\\s+)" + /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^;\s]+)/.source,
  "gi"
);
const SECRET_TRACE = new RegExp("(`set\\s+" + SECRET_VARIABLE + "`\\s*→\\s*`)([^`]+)", "gi");

function maskHeaderValue(name: string, value: string) {
  return SENSITIVE_HEADER_EXACT.test(name) && !/^\$\w+$/.test(value.trim()) ? "[REDACTED]" : value;
}

function maskSecret(match: string, prefix: string, value: string) {
  return /^["']?\$\w+["']?$/.test(value.trim()) ? match : prefix + "[REDACTED]";
}

interface Redactor {
  text: (input: string) => string;
  headerValue: (name: string, value: string) => string;
}

function createAliasMapper(format: (index: number) => string, caseInsensitive = true) {
  const seen = new Map<string, string>();
  let next = 1;
  return (raw: string) => {
    const key = caseInsensitive ? raw.toLowerCase() : raw;
    let alias = seen.get(key);
    if (!alias) {
      alias = format(next++);
      seen.set(key, alias);
    }
    return alias;
  };
}

function createRedactor(enabled: boolean): Redactor {
  if (!enabled) {
    return {
      text: (input) => input,
      headerValue: (_name, value) => value
    };
  }
  const mapHost = createAliasMapper((idx) => `host-${idx}.redacted`);
  const mapIp = createAliasMapper((idx) => `192.0.2.${idx}`, false);
  const mapIpv6 = createAliasMapper((idx) => `2001:db8::${idx}`);

  const text = (input: string): string =>
    input
      // Redact credentials in URLs: `user:pass@`
      .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^@\s]+@/gi, "$1[REDACTED]@")
      // Redact literal secrets in sensitive nginx header/param directives (including `add_header`)
      .replace(SENSITIVE_DIRECTIVE_PATTERN, maskSecret)
      // Redact formatted sensitive header lines (e.g. `X-Api-Key sk_live_...` or `Authorization: ...`)
      .replace(SENSITIVE_HEADER_LINE_PATTERN, maskSecret)
      .replace(SECRET_TRACE, maskSecret)
      .replace(SECRET_SET, maskSecret)
      // Redact Bearer/Basic tokens and long secret literals
      .replace(/\b(Bearer|Basic)\s+(?!\$)[A-Za-z0-9._~+/=-]{6,}/gi, "$1 [REDACTED]")
      // Redact sensitive key=value pairs in query strings and bodies (`token=`, `api_key=`, `secret=`, `password=`, etc.)
      .replace(
        /((?:^|[?&\s"';,])(?:token|access_token|api_?key|secret|password|passwd|auth|key)=)([^&#\s"';,]+)/gi,
        "$1[REDACTED]"
      )
      // JSON string and scalar credentials inside response bodies.
      .replace(
        /("(?:token|access_token|api_?key|secret|password|passwd|auth|key)"\s*:\s*)(?:"(?:\\.|[^"\\])*"|[-+\d.e]+|true|false|null)/gi,
        '$1"[REDACTED]"'
      )
      // Redact IPv4 addresses
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) => mapIp(ip))
      // Redact non-wildcard IPv6 addresses (keep bare `::` wildcard listeners readable)
      .replace(
        /(?<![a-z0-9:])(?:(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:)+:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?|::[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)(?![a-z0-9:])/gi,
        (ip) => mapIpv6(ip)
      )
      // Redact FQDNs (skip pure numeric versions/IPv4 like `1.25.1` or `192.0.2.1`, redacted placeholders, and file extensions)
      .replace(/\b([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)+)\b/gi, (match) => {
        if (!/[a-z]/i.test(match)) return match;
        if (/\.redacted$/i.test(match)) return match;
        if (/\.(conf|crt|key|pem|sock|html|htm|php|js|css|json|png|jpg|svg|ico|txt|log)$/i.test(match)) return match;
        return mapHost(match);
      });

  const headerValue = (name: string, value: string): string => {
    return text(maskHeaderValue(name, value));
  };

  return { text, headerValue };
}

function redactMessageParams<T extends { key: string; params?: Record<string, string | number> } | undefined>(
  value: T,
  redact: Redactor
): T {
  if (!value?.params) return value;
  const params: Record<string, string | number> = {};
  for (const [key, entry] of Object.entries(value.params)) {
    params[key] = typeof entry === "string" ? redact.text(entry) : entry;
  }
  return { ...value, params };
}

export function buildTopologyExport(
  graph: TopologyGraph,
  trace: RouteTrace | undefined,
  options: ExportOptions
): TopologyExport {
  const redact = createRedactor(Boolean(options.redact));
  const issues = { error: 0, warning: 0, info: 0 } as { error: number; warning: number; info: number };
  for (const issue of graph.issues) issues[issue.severity] += 1;

  return {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    ...(options.redact ? { redacted: true } : {}),
    source: { ...graph.source, files: graph.source.files.map((file) => ({ ...file, path: redact.text(file.path) })) },
    summary: {
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      servers: graph.nodes.filter((node) => node.type === "server").length,
      issues
    },
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      label: redact.text(node.label),
      ...(node.subtitle ? { subtitle: redact.text(node.subtitle) } : {}),
      ...(node.serverId ? { serverId: node.serverId } : {}),
      ...(node.location ? { location: { ...node.location, pattern: redact.text(node.location.pattern) } } : {}),
      ...(options.includeDirectives && node.raw ? { directive: redact.text(node.raw) } : {}),
      ...(node.source ? { sourceLocation: exportLocation(node.source, redact) } : {})
    })),
    edges: graph.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: edge.type,
      ...(edge.label ? { label: redact.text(edge.label) } : {}),
      ...(options.includeDirectives && edge.sourceRaw ? { directive: redact.text(edge.sourceRaw) } : {}),
      ...(edge.sourceLocation ? { sourceLocation: exportLocation(edge.sourceLocation, redact) } : {})
    })),
    issues: graph.issues.map((issue) => ({
      severity: issue.severity,
      code: issue.messageKey,
      message: redact.text(options.render({ key: issue.messageKey, params: issue.params })),
      ...(issue.params && !options.redact ? { params: issue.params } : {}),
      ...(issue.suggestionKey
        ? { suggestion: redact.text(options.render({ key: issue.suggestionKey, params: issue.params })) }
        : {}),
      ...(options.includeDirectives ? { directive: redact.text(directiveAt(graph, issue)) } : {}),
      location: exportLocation(issue.loc, redact)
    })),
    ...(options.includeTrace && trace
      ? {
          route: {
            request: {
              ...trace.request,
              host: redact.text(trace.request.host),
              rawPath: redact.text(trace.request.rawPath),
              uri: redact.text(trace.request.uri),
              args: redact.text(trace.request.args)
            },
            outcome: {
              ...trace.outcome,
              ...(trace.outcome.reason ? { reason: redactMessageParams(trace.outcome.reason, redact) } : {}),
              ...(trace.outcome.conditional
                ? { conditional: redactMessageParams(trace.outcome.conditional, redact) }
                : {}),
              ...(trace.outcome.location ? { location: redact.text(trace.outcome.location) } : {}),
              ...(trace.outcome.body ? { body: redact.text(trace.outcome.body) } : {}),
              ...(trace.outcome.static
                ? {
                    static: {
                      ...trace.outcome.static,
                      documentRoot: redact.text(trace.outcome.static.documentRoot),
                      ...(trace.outcome.static.file ? { file: redact.text(trace.outcome.static.file) } : {})
                    }
                  }
                : {}),
              ...(trace.outcome.responseHeaders
                ? {
                    responseHeaders: {
                      effective: trace.outcome.responseHeaders.effective.map((entry) => ({
                        ...entry,
                        value: redact.headerValue(entry.name, entry.value)
                      })),
                      droppedInherited: trace.outcome.responseHeaders.droppedInherited
                    }
                  }
                : {}),
              ...(trace.outcome.proxy
                ? {
                    proxy: {
                      ...trace.outcome.proxy,
                      target: redact.text(trace.outcome.proxy.target),
                      uri: redact.text(trace.outcome.proxy.uri),
                      headers: trace.outcome.proxy.headers.map((header) => redact.text(header)),
                      ...(trace.outcome.proxy.upstream
                        ? {
                            upstream: {
                              ...trace.outcome.proxy.upstream,
                              name: redact.text(trace.outcome.proxy.upstream.name),
                              backends: trace.outcome.proxy.upstream.backends.map((b) => ({
                                ...b,
                                address: redact.text(b.address)
                              }))
                            }
                          }
                        : {})
                    }
                  }
                : {})
            },
            confidence: trace.confidence,
            summary: redact.text(options.render(trace.summary)),
            steps: trace.steps.map((step) => ({
              phase: step.phase,
              title: redact.text(options.render(step.title)),
              details: step.details.map((detail) => redact.text(options.render(detail))),
              sources: step.sources.map((source) => ({
                file: source.file && redact.text(source.file),
                line: source.line
              }))
            })),
            limitations: trace.limitations.map((limitation) => redact.text(options.render(limitation)))
          }
        }
      : {})
  };
}

/** Generates a shareable Markdown diagnostic and route-trace report. */
export function buildMarkdownReport(
  graph: TopologyGraph,
  trace: RouteTrace | undefined,
  options: ExportOptions
): string {
  const redact = createRedactor(Boolean(options.redact));
  const labels = MARKDOWN_LABELS[options.language];
  const counts = { error: 0, warning: 0, info: 0 };
  for (const issue of graph.issues) counts[issue.severity] += 1;

  const servers = graph.nodes.filter((n) => n.type === "server").length;
  const lines: string[] = [
    labels.title,
    "",
    labels.generated(new Date().toISOString()),
    labels.scale(graph.nodes.length, graph.edges.length, servers),
    labels.issuesSummary(counts.error, counts.warning, counts.info),
    ...(options.redact ? [labels.redacted] : []),
    ""
  ];

  if (options.includeTrace && trace) {
    lines.push(labels.routeHeading, "");
    lines.push(`${labels.summary} ${redact.text(options.render(trace.summary))}`);
    lines.push(`${labels.confidence} \`${trace.confidence}\``);
    if (trace.outcome.status) lines.push(`${labels.status} \`${trace.outcome.status}\``);
    lines.push("");
    trace.steps.forEach((step, idx) => {
      lines.push(`${idx + 1}. **[${step.phase}]** ${redact.text(options.render(step.title))}`);
      for (const detail of step.details) {
        lines.push(`   - ${redact.text(options.render(detail))}`);
      }
    });
    if (trace.outcome.responseHeaders) {
      lines.push("", labels.responseHeadersHeading, "");
      for (const entry of trace.outcome.responseHeaders.effective) {
        const flag = responseHeaderFlag(entry, trace.outcome.status);
        const suffix = flag ? ` _(${options.render(flag)})_` : "";
        lines.push(`- \`${entry.name}: ${redact.headerValue(entry.name, entry.value)}\`${suffix}`);
      }
      if (trace.outcome.responseHeaders.droppedInherited.length > 0) {
        lines.push(`- ${labels.droppedHeaders} \`${trace.outcome.responseHeaders.droppedInherited.join("`, `")}\``);
      }
    }
    if (trace.limitations.length > 0) {
      lines.push("", labels.limitationsHeading, "");
      for (const lim of trace.limitations) lines.push(`- ${redact.text(options.render(lim))}`);
    }
    lines.push("");
  }

  lines.push(labels.issuesHeading, "");
  if (graph.issues.length === 0) {
    lines.push(labels.noIssues, "");
  } else {
    for (const issue of graph.issues) {
      const loc = issue.loc.file
        ? `${redact.text(issue.loc.file)}:${issue.loc.fileLine ?? issue.loc.line}`
        : labels.lineRef(issue.loc.line);
      lines.push(
        `- **[${issue.severity.toUpperCase()}]** \`${loc}\` — ${redact.text(options.render({ key: issue.messageKey, params: issue.params }))}`
      );
      if (issue.suggestionKey) {
        lines.push(
          `  - ${labels.fixPrefix} ${redact.text(options.render({ key: issue.suggestionKey, params: issue.params }))}`
        );
      }
    }
    lines.push("");
  }

  return lines.join("\n");
}

/** Generates a Mermaid flowchart LR diagram of the topology. */
export function buildMermaidDiagram(graph: TopologyGraph, options: { redact?: boolean } = {}): string {
  const redact = createRedactor(Boolean(options.redact));
  const idMap = new Map<string, string>();
  graph.nodes.forEach((node, index) => idMap.set(node.id, `n${index}`));

  const escapeLabel = (value: string) => redact.text(value).replace(/"/g, "'").replace(/\n/g, " ");
  const lines = ["flowchart LR"];

  for (const node of graph.nodes) {
    const mid = idMap.get(node.id)!;
    const label = escapeLabel(node.label);
    switch (node.type) {
      case "entry":
        lines.push(`  ${mid}(["${label}"])`);
        break;
      case "server":
        lines.push(`  ${mid}[["${label}"]]`);
        break;
      case "upstream":
        lines.push(`  ${mid}[("${label}")]`);
        break;
      case "variable":
        lines.push(`  ${mid}{"${label}"}`);
        break;
      default:
        lines.push(`  ${mid}["${label}"]`);
        break;
    }
  }

  for (const edge of graph.edges) {
    const src = idMap.get(edge.source);
    const dst = idMap.get(edge.target);
    if (!src || !dst) continue;
    const arrow = edge.type === "dynamic" || edge.type === "rewrite" ? "-.->" : "-->";
    const label = edge.label ? `|"${escapeLabel(edge.label)}"|` : "";
    lines.push(`  ${src} ${arrow}${label} ${dst}`);
  }

  return `${lines.join("\n")}\n`;
}

/** Builds a ready-to-run curl command reproducing the traced request. */
export function buildCurlCommand(request: RouteRequest): string {
  const defaultPort = request.scheme === "https" ? 443 : 80;
  const port = request.port !== defaultPort ? `:${request.port}` : "";
  const host = request.host || "localhost";
  const path = request.path.startsWith("/") ? request.path : `/${request.path}`;
  const url = `${request.scheme}://${host}${port}${path}${request.query ? `?${request.query}` : ""}`;
  const parts = ["curl", "-i"];
  if (request.method && request.method !== "GET") {
    parts.push("-X", request.method);
  }
  for (const [key, value] of Object.entries(request.headers)) {
    const headerName = key
      .split("_")
      .map((seg) => (seg ? seg[0].toUpperCase() + seg.slice(1) : ""))
      .join("-");
    parts.push("-H", shellQuote(`${headerName}: ${value}`));
  }
  parts.push(shellQuote(url));
  return parts.join(" ");
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function directiveAt(graph: TopologyGraph, issue: { loc: { file?: string; line: number; column: number } }) {
  const node = graph.nodes.find(
    (candidate) => candidate.source?.line === issue.loc.line && candidate.source?.column === issue.loc.column
  );
  return node?.raw ?? "";
}

function exportLocation(location: { file?: string; fileLine?: number; line: number }, redact: Redactor) {
  return {
    ...(location.file ? { file: redact.text(location.file) } : {}),
    line: location.line,
    ...(location.fileLine ? { fileLine: location.fileLine } : {})
  };
}

export function downloadBlob(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  // Safari needs the URL to outlive the click handler.
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
