import type { RouteRequest, RouteTrace } from "./types";

/**
 * Runs the trace engine off the main thread when workers are available, with
 * a hard timeout: the worker is terminated on overrun, so a catastrophic
 * location regex (ReDoS) can delay one request but never freeze the
 * interface. The worker analyzes the configuration itself — the engine is
 * pure, so there is nothing to share but text.
 */

const TIMEOUT_MS = 1500;

export type TraceResult = { trace: RouteTrace; timedOut?: boolean };

let worker: Worker | null = null;
let nextId = 1;
let fallbackRef: (() => RouteTrace) | null = null;
const pending = new Map<number, { resolve: (value: TraceResult) => void; timer: number }>();

function ensureWorker(): Worker | null {
  if (worker) return worker;
  if (typeof Worker === "undefined") return null;
  try {
    worker = new Worker(new URL("./traceWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent) => {
      const data = event.data as { kind: string; id: number; traceJson?: string; message?: string };
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      window.clearTimeout(entry.timer);
      if (data.kind === "trace" && data.traceJson) {
        entry.resolve({ trace: JSON.parse(data.traceJson) as RouteTrace });
      } else {
        pending.delete(data.id);
        window.clearTimeout(entry.timer);
        entry.resolve({ trace: fallbackRef ? fallbackRef() : (undefined as never) });
      }
    };
    return worker;
  } catch {
    worker = null;
    return null;
  }
}

/** Traces a request in the worker; the fallback keeps the interface answerable anywhere it cannot run. */
export async function traceRequestSafe(
  config: string,
  request: RouteRequest,
  fallback: () => RouteTrace
): Promise<TraceResult> {
  fallbackRef = fallback;
  const instance = ensureWorker();
  if (!instance) return { trace: fallback() };

  const id = nextId++;
  return new Promise<TraceResult>((resolve) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      // A stuck worker is killed and rebuilt; the next request starts fresh.
      instance.terminate();
      worker = null;
      resolve({ trace: fallback(), timedOut: true });
    }, TIMEOUT_MS);
    pending.set(id, { resolve, timer });
    instance.postMessage({ kind: "trace", id, config, request });
  });
}

export function disposeTraceWorker() {
  worker?.terminate();
  worker = null;
  pending.forEach((entry) => window.clearTimeout(entry.timer));
  pending.clear();
}
