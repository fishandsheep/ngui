import { analyze, traceRequest } from "./index";
import type { RouteRequest } from "./types";

/**
 * Worker body for request tracing. The whole analysis is pure, so it runs
 * off the main thread; the host kills this worker on timeout (see
 * traceClient.ts) so a pathological pattern can freeze at most the worker,
 * never the interface.
 */

export type WorkerRequest = { kind: "trace"; id: number; config: string; request: RouteRequest } | { kind: "warmup" };

export type WorkerResponse =
  { kind: "trace"; id: number; traceJson: string } | { kind: "error"; id: number; message: string };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const data = event.data;
  if (data.kind === "warmup") return;
  try {
    const { model } = analyze(data.config);
    const trace = traceRequest(model, data.request);
    const response: WorkerResponse = { kind: "trace", id: data.id, traceJson: JSON.stringify(trace) };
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
