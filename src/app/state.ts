import { examples } from "../examples";
import type { FilesystemAssumption, RouteRequest } from "../engine";
import type { MessageKey as LocaleKey } from "../i18n/types";
import { createDefaultRequest, defaultPort, mergeRequest, parseRequestUrl } from "../engine";

/**
 * Workspace state as one reducer: configuration, the traced request, search,
 * selection and panel layout. Every change is an explicit event, so the data
 * flow stays readable as the interface grows.
 */

export type IssueFilter = "all" | "error" | "warning" | "info";
export type IssueScope = "route" | "all";
export type LayoutDirection = "horizontal" | "vertical";
export type ConfigOrigin = "example" | "session";
export type RequestSource = "auto" | "user" | "empty";
export type MobileTab = "config" | "canvas" | "result";

export interface WorkspaceState {
  config: string;
  configOrigin: ConfigOrigin;
  request: RouteRequest;
  requestText: string;
  requestInvalid: LocaleKey | "";
  requestTouched: boolean;
  requestSource: RequestSource;
  live: boolean;
  query: string;
  issueQuery: string;
  selection: { nodeId?: string; edgeId?: string; issueId?: string };
  previewAlternativeIndex: number | null;
  layout: LayoutDirection;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  canvasFocused: boolean;
  mobileTab: MobileTab;
  issueFilter: IssueFilter;
  issueScope: IssueScope;
  issueScopeTouched: boolean;
  status: string;
  /** Positions the user dragged; keyed by canvas element id. */
  positions: Record<string, { x: number; y: number }>;
}

export type WorkspaceEvent =
  | { type: "config/set"; config: string; origin: ConfigOrigin }
  | { type: "config/load"; config: string; origin: ConfigOrigin }
  | { type: "config/clear" }
  | { type: "request/text"; text: string }
  | { type: "request/apply"; text: string }
  | { type: "request/method"; method: string }
  | { type: "request/headers"; headers: Record<string, string> }
  | { type: "request/filesystem"; filesystem: FilesystemAssumption }
  | { type: "request/touch" }
  | { type: "request/suggestion"; request: RouteRequest; text: string; auto?: boolean }
  | { type: "live/toggle"; on: boolean; initial?: boolean }
  | { type: "query/set"; query: string }
  | { type: "issue/query"; query: string }
  | { type: "selection/node"; nodeId?: string; issueId?: string }
  | { type: "selection/edge"; edgeId?: string; issueId?: string }
  | { type: "selection/issue"; issueId?: string }
  | { type: "selection/clear" }
  | { type: "trace/previewAlternative"; index: number | null }
  | { type: "layout/rotate" }
  | { type: "panel/left"; collapsed: boolean }
  | { type: "panel/right"; collapsed: boolean }
  | { type: "panel/canvasFocus"; focused: boolean }
  | { type: "panel/mobileTab"; tab: MobileTab }
  | { type: "issue/filter"; filter: IssueFilter }
  | { type: "issue/scope"; scope: IssueScope }
  | { type: "status"; status: string }
  | { type: "canvas/move"; positions: Record<string, { x: number; y: number }> };

export function createWorkspaceState(): WorkspaceState {
  return {
    config: examples[0].config,
    configOrigin: "example",
    request: createDefaultRequest(),
    requestText: "",
    requestInvalid: "",
    requestTouched: false,
    requestSource: "auto",
    live: false,
    query: "",
    issueQuery: "",
    selection: {},
    previewAlternativeIndex: null,
    layout: "horizontal",
    leftCollapsed: false,
    rightCollapsed: false,
    canvasFocused: false,
    mobileTab: "canvas",
    issueFilter: "all",
    issueScope: "all",
    issueScopeTouched: false,
    status: "",
    positions: {}
  };
}

export function workspaceReducer(state: WorkspaceState, event: WorkspaceEvent): WorkspaceState {
  switch (event.type) {
    case "config/set":
      // Preserve live tracing and user-typed requests while editing the config.
      return {
        ...state,
        config: event.config,
        configOrigin: event.origin,
        previewAlternativeIndex: null
      };
    case "config/load":
      return {
        ...state,
        config: event.config,
        configOrigin: event.origin,
        selection: {},
        positions: {},
        previewAlternativeIndex: null,
        requestTouched: false,
        requestSource: "auto",
        issueScopeTouched: false,
        status: ""
      };
    case "config/clear":
      return {
        ...state,
        config: "",
        configOrigin: "session",
        selection: {},
        positions: {},
        previewAlternativeIndex: null,
        query: "",
        issueQuery: "",
        requestTouched: false,
        requestSource: "auto",
        status: ""
      };
    case "request/text":
    case "request/apply": {
      if (event.text.trim() === "") {
        return {
          ...state,
          requestText: event.text,
          requestInvalid: "",
          requestTouched: false,
          requestSource: "empty",
          previewAlternativeIndex: null
        };
      }
      const result = parseRequestUrl(event.text);
      if (result.invalid) {
        return { ...state, requestText: event.text, requestInvalid: result.invalid.key, requestSource: "user" };
      }
      if (!result.request) {
        return { ...state, requestText: event.text, requestInvalid: "", requestSource: "user" };
      }
      return {
        ...state,
        requestText: event.text,
        requestInvalid: "",
        requestTouched: true,
        requestSource: "user",
        previewAlternativeIndex: null,
        request: mergeRequest(state.request, result.request)
      };
    }
    case "request/method":
      return {
        ...state,
        requestTouched: true,
        requestSource: "user",
        previewAlternativeIndex: null,
        request: { ...state.request, method: event.method.toUpperCase() }
      };
    case "request/headers":
      return {
        ...state,
        requestTouched: true,
        requestSource: "user",
        previewAlternativeIndex: null,
        request: { ...state.request, headers: event.headers }
      };
    case "request/filesystem":
      return {
        ...state,
        requestTouched: true,
        previewAlternativeIndex: null,
        request: { ...state.request, assumptions: { ...state.request.assumptions, filesystem: event.filesystem } }
      };
    case "request/touch":
      return state.requestText.trim() ? { ...state, requestTouched: true } : state;
    case "request/suggestion":
      return {
        ...state,
        request: {
          ...event.request,
          headers: event.auto ? state.request.headers : event.request.headers,
          assumptions: state.request.assumptions
        },
        requestText: event.text,
        requestInvalid: "",
        requestTouched: true,
        requestSource: event.auto ? "auto" : "user",
        previewAlternativeIndex: null,
        status: event.auto ? state.status : ""
      };
    case "live/toggle":
      return {
        ...state,
        live: event.on,
        issueScope: event.on && !state.issueScopeTouched ? "route" : state.issueScope
      };
    case "query/set":
      return { ...state, query: event.query };
    case "issue/query":
      return { ...state, issueQuery: event.query };
    case "selection/node":
      return { ...state, selection: { nodeId: event.nodeId, issueId: event.issueId } };
    case "selection/edge":
      return { ...state, selection: { edgeId: event.edgeId, issueId: event.issueId } };
    case "selection/issue":
      return { ...state, selection: { issueId: event.issueId } };
    case "selection/clear":
      return { ...state, selection: {}, previewAlternativeIndex: null };
    case "trace/previewAlternative":
      return { ...state, previewAlternativeIndex: event.index };
    case "layout/rotate":
      return { ...state, layout: state.layout === "horizontal" ? "vertical" : "horizontal", positions: {} };
    case "panel/left":
      return { ...state, leftCollapsed: event.collapsed };
    case "panel/right":
      return { ...state, rightCollapsed: event.collapsed };
    case "panel/canvasFocus":
      return { ...state, canvasFocused: event.focused };
    case "panel/mobileTab":
      return { ...state, mobileTab: event.tab };
    case "issue/filter":
      return { ...state, issueFilter: event.filter };
    case "issue/scope":
      return { ...state, issueScope: event.scope, issueScopeTouched: true };
    case "canvas/move":
      return { ...state, positions: { ...state.positions, ...event.positions } };
    case "status":
      return { ...state, status: event.status };
    default:
      return state;
  }
}

/** Picks the request shown on a fresh configuration, before the user types. */
export function initialRequestFor(suggestions: RouteRequest[]): { request: RouteRequest; text: string } | undefined {
  if (suggestions.length === 0) return undefined;
  return { request: suggestions[0], text: formatRequest(suggestions[0]) };
}

export function formatRequest(request: RouteRequest) {
  const port = request.port !== defaultPort(request.scheme) ? `:${request.port}` : "";
  return `${request.scheme}://${request.host}${port}${request.path}${request.query ? `?${request.query}` : ""}`;
}
