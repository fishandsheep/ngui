import { parseNginxConfig } from "./ast";
import { buildConfigModel, type ConfigModel } from "./model";
import { traceRequest } from "./trace/engine";
import type { RouteRequest, RouteTrace } from "./types";

/**
 * Worker body for request tracing. Caches the parsed configuration model so
 * repeated request edits only re-run `traceRequest` (skipping static checks
 * and topology layout completely). The host terminates this worker on timeout
 * so a pathological regex can never freeze the main UI thread.
 */

export type WorkerRequest = { kind: "trace"; id: number; config: string; request: RouteRequest };

export type WorkerResponse =
  { kind: "trace"; id: number; trace: RouteTrace } | { kind: "error"; id: number; message: string };

let cachedConfig: string | null = null;
let cachedModel: ConfigModel | null = null;

function getModel(config: string): ConfigModel {
  if (cachedConfig === config && cachedModel) return cachedModel;
  const parsed = parseNginxConfig(config);
  const model = buildConfigModel(parsed.root);
  model.incomplete = parsed.errors.length > 0 || parsed.truncated;
  cachedConfig = config;
  cachedModel = model;
  return model;
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const data = event.data;
  if (data.kind !== "trace") return;
  try {
    const model = getModel(data.config);
    const trace = traceRequest(model, data.request);
    const response: WorkerResponse = { kind: "trace", id: data.id, trace };
    (self as unknown as Worker).postMessage(response);
  } catch (error) {
    const response: WorkerResponse = {
      kind: "error",
      id: data.id,
      message: error instanceof Error ? error.message : String(error)
    };
    (self as unknown as Worker).postMessage(response);
  }
};
