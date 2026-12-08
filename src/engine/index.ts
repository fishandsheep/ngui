import { parseNginxConfig, type ParsedSource } from "./ast";
import { analyzeConfig } from "./analyze";
import { buildConfigModel, type ConfigModel } from "./model";
import { buildTopologyGraph } from "./topology";
import type { TopologyGraph } from "./types";

/**
 * Public engine surface. Everything here is pure: no DOM, no React, no I/O.
 *
 *   analyze(source)     → graph (topology, issues, source summary) + model
 *   traceRequest(model) → explainable route trace for one request
 */

export interface Analysis {
  graph: TopologyGraph;
  model: ConfigModel;
  parsed: ParsedSource;
}

export function analyze(source: string): Analysis {
  const parsed = parseNginxConfig(source);
  const model = buildConfigModel(parsed.root);
  model.incomplete = parsed.errors.length > 0 || parsed.truncated;
  const issues = analyzeConfig(model, parsed);
  return { graph: buildTopologyGraph(model, parsed, issues), model, parsed };
}

/** Convenience for tests and scripts that only need the graph. */
export function buildTopology(source: string): TopologyGraph {
  return analyze(source).graph;
}

export { buildConfigModel } from "./model";
export { parseNginxConfig } from "./ast";
export { traceRequest } from "./trace/engine";
export { compileRegex, translatePcre, detectRiskyRegex } from "./regex";
export { createDefaultRequest, defaultPort, formatRequestUrl, mergeRequest, parseRequestUrl } from "./trace/request";
export { suggestRequests } from "./suggest";

export * from "./types";
export type {
  ParsedSource,
  ParseError,
  NginxBlock,
  NginxDirective,
  NginxNode,
  SourceLocation,
  SourceFile,
  NginxDiagnostic
} from "./ast";
export type { ConfigModel, ServerModel, LocationModel, ListenModel, UpstreamModel, MapModel } from "./model";
export type { CompiledRegex } from "./regex";
export type { PartialRequest, RequestUrlResult } from "./trace/request";
export type { RouteTrace, RouteStep, RouteOutcome } from "./types";
