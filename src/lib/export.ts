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

function createRedactor(enabled: boolean) {
  if (!enabled) return (text: string) => text;
  const hostMap = new Map<string, string>();
  const ipMap = new Map<string, string>();
  let hostIdx = 1;
  let ipIdx = 1;

  const mapHost = (host: string) => {
    const key = host.toLowerCase();
    let alias = hostMap.get(key);
    if (!alias) {
      alias = `host-${hostIdx++}.redacted`;
      hostMap.set(key, alias);
    }
    return alias;
  };

  const mapIp = (ip: string) => {
    let alias = ipMap.get(ip);
    if (!alias) {
      alias = `192.0.2.${ipIdx++}`;
      ipMap.set(ip, alias);
    }
    return alias;
  };

  return (text: string): string =>
    text
      // Redact credentials in URLs: `user:pass@`
      .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^@\s]+@/gi, "$1[REDACTED]@")
      // Redact Bearer/Basic tokens and long secret literals
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [REDACTED]")
      // Redact IPv4 addresses
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) => mapIp(ip))
      // Redact FQDNs (skip common file extensions and nginx config paths)
      .replace(/\b([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)+)\b/gi, (match) => {
        if (/\.(conf|crt|key|pem|sock|html|htm|php|js|css|json|png|jpg|svg|ico|txt|log)$/i.test(match)) return match;
        return mapHost(match);
      });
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
    source: graph.source,
    summary: {
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      servers: graph.nodes.filter((node) => node.type === "server").length,
      issues
    },
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      label: redact(node.label),
      ...(node.subtitle ? { subtitle: redact(node.subtitle) } : {}),
      ...(node.serverId ? { serverId: node.serverId } : {}),
      ...(node.location ? { location: node.location } : {}),
      ...(options.includeDirectives && node.raw ? { directive: redact(node.raw) } : {}),
      ...(node.source ? { sourceLocation: exportLocation(node.source) } : {})
    })),
    edges: graph.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: edge.type,
      ...(edge.label ? { label: redact(edge.label) } : {}),
      ...(options.includeDirectives && edge.sourceRaw ? { directive: redact(edge.sourceRaw) } : {}),
      ...(edge.sourceLocation ? { sourceLocation: exportLocation(edge.sourceLocation) } : {})
    })),
    issues: graph.issues.map((issue) => ({
      severity: issue.severity,
      code: issue.messageKey,
      message: redact(options.render({ key: issue.messageKey, params: issue.params })),
      ...(issue.params && !options.redact ? { params: issue.params } : {}),
      ...(issue.suggestionKey
        ? { suggestion: redact(options.render({ key: issue.suggestionKey, params: issue.params })) }
        : {}),
      ...(options.includeDirectives ? { directive: redact(directiveAt(graph, issue)) } : {}),
      location: exportLocation(issue.loc)
    })),
    ...(options.includeTrace && trace
      ? {
          route: {
            request: {
              ...trace.request,
              host: redact(trace.request.host)
            },
            outcome: {
              ...trace.outcome,
              ...(trace.outcome.location ? { location: redact(trace.outcome.location) } : {}),
              ...(trace.outcome.proxy
                ? {
                    proxy: {
                      ...trace.outcome.proxy,
                      target: redact(trace.outcome.proxy.target),
                      headers: trace.outcome.proxy.headers.map(redact),
                      ...(trace.outcome.proxy.upstream
                        ? {
                            upstream: {
                              ...trace.outcome.proxy.upstream,
                              backends: trace.outcome.proxy.upstream.backends.map((b) => ({
                                ...b,
                                address: redact(b.address)
                              }))
                            }
                          }
                        : {})
                    }
                  }
                : {})
            },
            confidence: trace.confidence,
            summary: redact(options.render(trace.summary)),
            steps: trace.steps.map((step) => ({
              phase: step.phase,
              title: redact(options.render(step.title)),
              details: step.details.map((detail) => redact(options.render(detail))),
              sources: step.sources.map((source) => ({ file: source.file, line: source.line }))
            })),
            limitations: trace.limitations.map((limitation) => redact(options.render(limitation)))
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
  const counts = { error: 0, warning: 0, info: 0 };
  for (const issue of graph.issues) counts[issue.severity] += 1;

  const lines: string[] = [
    "# Nginx Topology & Analysis Report",
    "",
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Nodes:** ${graph.nodes.length} · **Edges:** ${graph.edges.length} · **Servers:** ${graph.nodes.filter((n) => n.type === "server").length}`,
    `- **Issues:** ${counts.error} errors, ${counts.warning} warnings, ${counts.info} hints`,
    ""
  ];

  if (options.includeTrace && trace) {
    lines.push("## Route Trace", "");
    lines.push(`**Summary:** ${redact(options.render(trace.summary))}`);
    lines.push(`**Confidence:** \`${trace.confidence}\``);
    if (trace.outcome.status) lines.push(`**Status:** \`${trace.outcome.status}\``);
    lines.push("");
    trace.steps.forEach((step, idx) => {
      lines.push(`${idx + 1}. **[${step.phase}]** ${redact(options.render(step.title))}`);
      for (const detail of step.details) {
        lines.push(`   - ${redact(options.render(detail))}`);
      }
    });
    if (trace.limitations.length > 0) {
      lines.push("", "### Limitations", "");
      for (const lim of trace.limitations) lines.push(`- ${redact(options.render(lim))}`);
    }
    lines.push("");
  }

  lines.push("## Issues", "");
  if (graph.issues.length === 0) {
    lines.push("_No issues found._", "");
  } else {
    for (const issue of graph.issues) {
      const loc = issue.loc.file
        ? `${issue.loc.file}:${issue.loc.fileLine ?? issue.loc.line}`
        : `line ${issue.loc.line}`;
      lines.push(
        `- **[${issue.severity.toUpperCase()}]** \`${loc}\` — ${redact(options.render({ key: issue.messageKey, params: issue.params }))}`
      );
      if (issue.suggestionKey) {
        lines.push(`  - _Fix:_ ${redact(options.render({ key: issue.suggestionKey, params: issue.params }))}`);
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

  const escapeLabel = (value: string) => redact(value).replace(/"/g, "'").replace(/\n/g, " ");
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

function exportLocation(location: { file?: string; fileLine?: number; line: number }) {
  return {
    ...(location.file ? { file: location.file } : {}),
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
