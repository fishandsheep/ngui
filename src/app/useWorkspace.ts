import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useI18n } from "../i18n/useI18n";
import type { Message } from "../i18n/types";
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
import {
  createWorkspaceState,
  initialRequestFor,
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
  /** Counts matching the currently active issue scope (`route` or `all`). */
  issueCounts: { error: number; warning: number; info: number };
  /** Totals across the whole configuration (used in top bar & status summary). */
  totalIssueCounts: { error: number; warning: number; info: number };
  /** Debounced topology search query for the canvas. */
  debouncedQuery: string;
  /** True while the topology is catching up with the editor. */
  updating: boolean;
  requestUrl: string;
}

export function useWorkspace(): Workspace {
  const { message } = useI18n();
  const [state, dispatch] = useReducer(workspaceReducer, undefined, createWorkspaceState);
  const debouncedConfig = useDebouncedValue(state.config, 180);
  const debouncedRequest = useDebouncedValue(state.request, 120);
  const debouncedQuery = useDebouncedValue(state.query, 120);

  const analysis = useMemo(() => analyze(debouncedConfig), [debouncedConfig]);
  const suggestions = useMemo(() => suggestRequests(analysis.model), [analysis]);

  // Tracing runs off the main thread (with a hard timeout) so a pathological regex
  // can delay one trace without freezing the editor.
  const [trace, setTrace] = useState<RouteTrace | undefined>(undefined);
  useEffect(() => {
    if (!state.live || !state.requestTouched || state.requestSource === "empty") {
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
  }, [
    analysis,
    debouncedConfig,
    debouncedRequest,
    state.live,
    state.request,
    state.requestSource,
    state.requestTouched
  ]);

  // While the request is still auto-managed (user hasn't typed their own URL),
  // keep it aligned with the configuration's first configured route.
  const appliedInitial = useRef("");
  useEffect(() => {
    if (state.requestSource !== "auto") return;
    const key = suggestions.map((request) => formatRequestUrl(request)).join("|");
    if (state.requestTouched && appliedInitial.current === key) return;
    appliedInitial.current = key;
    const initial = initialRequestFor(suggestions);
    if (initial) {
      dispatch({ type: "request/suggestion", request: initial.request, text: initial.text, auto: true });
      if (!state.live) dispatch({ type: "live/toggle", on: true, initial: true });
    }
  }, [state.live, state.requestSource, state.requestTouched, suggestions]);

  const scopedIssues = useMemo(
    () => scopeIssues(analysis.graph, state.issueScope, trace),
    [analysis.graph, state.issueScope, trace]
  );
  const issues = useMemo(
    () => filterIssues(scopedIssues, state.issueFilter, state.issueQuery, message),
    [message, scopedIssues, state.issueFilter, state.issueQuery]
  );
  const issueCounts = useMemo(() => countIssues(scopedIssues), [scopedIssues]);
  const totalIssueCounts = useMemo(() => countIssues(analysis.graph.issues), [analysis.graph.issues]);

  const updating = state.config !== debouncedConfig || state.query !== debouncedQuery;

  return {
    state,
    dispatch,
    graph: analysis.graph,
    trace,
    suggestions,
    issues,
    issueCounts,
    totalIssueCounts,
    debouncedQuery,
    updating,
    requestUrl: formatRequestUrl(debouncedRequest)
  };
}

function scopeIssues(graph: TopologyGraph, scope: IssueScope, trace?: RouteTrace): ConfigIssue[] {
  if (scope !== "route" || !trace) return graph.issues;
  const focus = new Set([...trace.nodeIds, ...(trace.server ? [trace.server.nodeId] : [])]);
  return graph.issues.filter(
    (issue) =>
      issue.source === "parse" ||
      issue.relatedNodeIds?.some((id) => focus.has(id)) ||
      issue.relatedEdgeIds?.some((id) => trace.edgeIds.includes(id))
  );
}

function filterIssues(
  scoped: ConfigIssue[],
  filter: IssueFilter,
  query: string,
  renderMessage: (value: Message) => string
): ConfigIssue[] {
  let result = filter === "all" ? scoped : scoped.filter((issue) => issue.severity === filter);
  const needle = query.trim().toLowerCase();
  if (needle) {
    result = result.filter((issue) => {
      if (issue.messageKey.toLowerCase().includes(needle)) return true;
      if (issue.loc.file?.toLowerCase().includes(needle)) return true;
      if (Object.values(issue.params ?? {}).some((val) => String(val).toLowerCase().includes(needle))) return true;
      const text = renderMessage({ key: issue.messageKey, params: issue.params }).toLowerCase();
      if (text.includes(needle)) return true;
      if (issue.suggestionKey) {
        const suggestion = renderMessage({ key: issue.suggestionKey, params: issue.params }).toLowerCase();
        if (suggestion.includes(needle)) return true;
      }
      return false;
    });
  }
  return [...result].sort(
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
