import type { RouteRequest, RouteTrace } from "./types";
import type { WorkerResponse } from "./traceWorker";

/**
 * Runs the trace engine off the main thread when workers are available, with
 * a hard timeout: on overrun the worker is terminated and a structured timeout
 * trace is returned immediately (never re-running a ReDoS pattern synchronously
 * on the main thread).
 */

export const TRACE_TIMEOUT_MS = 1500;

export type TraceResult = { trace: RouteTrace; timedOut?: boolean };

interface PendingEntry {
  request: RouteRequest;
  fallback: () => RouteTrace;
  resolve: (value: TraceResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, PendingEntry>();

function buildTimeoutTrace(request: RouteRequest): RouteTrace {
  const reason = { key: "trace.limit.timeout" as const };
  return {
    status: "routed",
    outcome: { kind: "unknown", reason },
    confidence: "low",
    summary: reason,
    request: {
      scheme: request.scheme,
      host: request.host,
      port: request.port,
      method: request.method,
      rawPath: request.path,
      uri: request.path,
      args: request.query,
      normalized: false
    },
    steps: [
      {
        id: "timeout",
        phase: "request",
        title: reason,
        details: [],
        status: "unknown",
        sources: [],
        nodeIds: [],
        edgeIds: []
      }
    ],
    locationNodeIds: [],
    assumptions: [],
    alternatives: [],
    nodeIds: [],
    edgeIds: [],
    limitations: [reason]
  };
}

function failAllPending(timedOutId?: number) {
  const entries = [...pending.entries()];
  pending.clear();
  for (const [id, entry] of entries) {
    clearTimeout(entry.timer);
    if (id === timedOutId) {
      entry.resolve({ trace: buildTimeoutTrace(entry.request), timedOut: true });
    } else {
      entry.resolve({ trace: entry.fallback() });
    }
  }
}

function ensureWorker(): Worker | null {
  if (worker) return worker;
  if (typeof Worker === "undefined") return null;
  try {
    const instance = new Worker(new URL("./traceWorker.ts", import.meta.url), { type: "module" });
    instance.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const data = event.data;
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      clearTimeout(entry.timer);
      if (data.kind === "trace") {
        entry.resolve({ trace: data.trace });
      } else {
        entry.resolve({ trace: entry.fallback() });
      }
    };
    instance.onerror = () => {
      if (worker === instance) worker = null;
      instance.terminate();
      failAllPending();
    };
    worker = instance;
    return worker;
  } catch {
    worker = null;
    return null;
  }
}

/** Traces a request in the worker; falls back synchronously only when Web Workers are unavailable or error out. */
export async function traceRequestSafe(
  config: string,
  request: RouteRequest,
  fallback: () => RouteTrace
): Promise<TraceResult> {
  const instance = ensureWorker();
  if (!instance) return { trace: fallback() };

  const id = nextId++;
  return new Promise<TraceResult>((resolve) => {
    const timer = setTimeout(() => {
      if (!pending.has(id)) return;
      // Terminate the hung worker and return a safe timeout trace without running ReDoS on the main thread.
      if (worker === instance) worker = null;
      instance.terminate();
      failAllPending(id);
    }, TRACE_TIMEOUT_MS);
    pending.set(id, { request, fallback, resolve, timer });
    instance.postMessage({ kind: "trace", id, config, request });
  });
}

export function disposeTraceWorker() {
  worker?.terminate();
  worker = null;
  failAllPending();
}
