import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  analyze,
  formatRequestUrl,
  suggestRequests,
  traceRequest,
  type ConfigIssue,
  type RouteRequest,
  type RouteTrace,
  type TopologyGraph
} from "../engine";
import { traceRequestSafe } from "../engine/traceClient";
import { initialRequestFor } from "./state";
import {
  createWorkspaceState,
  workspaceReducer,
  type IssueFilter,
  type IssueScope,
  type WorkspaceEvent,
  type WorkspaceState
} from "./state";

/** Debounce shared by editor input (heavier) and the request bar (lighter). */
function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timeout);
  }, [delay, value]);
  return debounced;
}

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;

export interface Workspace {
  state: WorkspaceState;
  dispatch: (event: WorkspaceEvent) => void;
  graph: TopologyGraph;
  /** Trace for the current request, present only while live tracing is on. */
  trace?: RouteTrace;
  suggestions: RouteRequest[];
  issues: ConfigIssue[];
  issueCounts: { error: number; warning: number; info: number };
  /** True while the topology is catching up with the editor. */
  updating: boolean;
  requestUrl: string;
}

export function useWorkspace(): Workspace {
  const [state, dispatch] = useReducer(workspaceReducer, undefined, createWorkspaceState);
  const debouncedConfig = useDebouncedValue(state.config, 180);
  const debouncedRequest = useDebouncedValue(state.request, 120);
  const debouncedQuery = useDebouncedValue(state.query, 120);

  const analysis = useMemo(() => analyze(debouncedConfig), [debouncedConfig]);
  const suggestions = useMemo(() => suggestRequests(analysis.model), [analysis]);

  // Tracing runs off the main thread (with a timeout) so a pathological regex
  // can delay one trace without freezing the editor.
  const [trace, setTrace] = useState<RouteTrace | undefined>(undefined);
  useEffect(() => {
    if (!state.live || !state.requestTouched) {
      setTrace(undefined);
      return;
    }
    // While typing, the debounced request lags the live one by ~120 ms;
    // tracing the stale value would flash the wrong route, so wait for it.
    if (debouncedRequest !== state.request) return;
    let cancelled = false;
    void traceRequestSafe(debouncedConfig, debouncedRequest, () => traceRequest(analysis.model, debouncedRequest)).then(
      (result) => {
        if (!cancelled) setTrace(result.trace);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [analysis, debouncedConfig, debouncedRequest, state.live, state.request, state.requestTouched]);

  // Until the user types their own request, the first configured route is traced.
  const appliedInitial = useRef("");
  useEffect(() => {
    const key = suggestions.map((request) => formatRequestUrl(request)).join("|");
    if (state.requestTouched || appliedInitial.current === key) return;
    appliedInitial.current = key;
    const initial = initialRequestFor(suggestions);
    if (initial) {
      dispatch({ type: "request/suggestion", request: initial.request, text: initial.text });
      dispatch({ type: "live/toggle", on: true });
    }
  }, [state.requestTouched, suggestions]);

  const issues = useMemo(() => visibleIssues(analysis.graph, state, trace), [analysis.graph, state, trace]);
  const issueCounts = useMemo(() => countIssues(analysis.graph.issues), [analysis.graph.issues]);

  const updating = state.config !== debouncedConfig || state.query !== debouncedQuery;

  return {
    state,
    dispatch,
    graph: analysis.graph,
    trace,
    suggestions,
    issues,
    issueCounts,
    updating,
    requestUrl: formatRequestUrl(debouncedRequest)
  };
}

function visibleIssues(graph: TopologyGraph, state: WorkspaceState, trace?: RouteTrace): ConfigIssue[] {
  let scoped = graph.issues;
  if (state.issueScope === "route" && trace) {
    const focus = new Set([...trace.nodeIds, ...(trace.server ? [trace.server.nodeId] : [])]);
    scoped = scoped.filter(
      (issue) =>
        issue.source === "parse" ||
        issue.relatedNodeIds?.some((id) => focus.has(id)) ||
        issue.relatedEdgeIds?.some((id) => trace.edgeIds.includes(id))
    );
  }
  if (state.issueFilter !== "all") {
    scoped = scoped.filter((issue) => issue.severity === state.issueFilter);
  }
  return [...scoped].sort(
    (left, right) =>
      SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity] ||
      left.loc.line - right.loc.line ||
      left.loc.column - right.loc.column
  );
}

function countIssues(issues: ConfigIssue[]) {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const issue of issues) counts[issue.severity] += 1;
  return counts;
}

export type { IssueFilter, IssueScope, WorkspaceEvent, WorkspaceState };
