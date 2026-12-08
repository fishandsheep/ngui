import type { RouteTrace, TopologyGraph } from "../engine";

/**
 * Export helpers. The JSON schema is documented in the README; `schemaVersion`
 * lets consumers detect the shape. Nothing here talks to the network.
 */

export interface ExportOptions {
  includeDirectives: boolean;
  includeTrace: boolean;
  language: "en" | "zh";
  render: (message: { key: string; params?: Record<string, string | number> }) => string;
}

export interface TopologyExport {
  schemaVersion: 2;
  generatedAt: string;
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

export function buildTopologyExport(
  graph: TopologyGraph,
  trace: RouteTrace | undefined,
  options: ExportOptions
): TopologyExport {
  const issues = { error: 0, warning: 0, info: 0 } as { error: number; warning: number; info: number };
  for (const issue of graph.issues) issues[issue.severity] += 1;

  return {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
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
      label: node.label,
      ...(node.subtitle ? { subtitle: node.subtitle } : {}),
      ...(node.serverId ? { serverId: node.serverId } : {}),
      ...(node.location ? { location: node.location } : {}),
      ...(options.includeDirectives && node.raw ? { directive: node.raw } : {}),
      ...(node.source ? { sourceLocation: exportLocation(node.source) } : {})
    })),
    edges: graph.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: edge.type,
      ...(edge.label ? { label: edge.label } : {}),
      ...(options.includeDirectives && edge.sourceRaw ? { directive: edge.sourceRaw } : {}),
      ...(edge.sourceLocation ? { sourceLocation: exportLocation(edge.sourceLocation) } : {})
    })),
    issues: graph.issues.map((issue) => ({
      severity: issue.severity,
      code: issue.messageKey,
      message: options.render({ key: issue.messageKey, params: issue.params }),
      ...(issue.params ? { params: issue.params } : {}),
      ...(issue.suggestionKey
        ? { suggestion: options.render({ key: issue.suggestionKey, params: issue.params }) }
        : {}),
      ...(options.includeDirectives ? { directive: directiveAt(graph, issue) } : {}),
      location: exportLocation(issue.loc)
    })),
    ...(options.includeTrace && trace
      ? {
          route: {
            request: trace.request,
            outcome: trace.outcome,
            confidence: trace.confidence,
            summary: options.render(trace.summary),
            steps: trace.steps.map((step) => ({
              phase: step.phase,
              title: options.render(step.title),
              details: step.details.map((detail) => options.render(detail)),
              sources: step.sources.map((source) => ({ file: source.file, line: source.line }))
            })),
            limitations: trace.limitations.map((limitation) => options.render(limitation))
          }
        }
      : {})
  };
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
