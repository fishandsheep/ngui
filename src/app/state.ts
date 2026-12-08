import { examples } from "../examples";
import type { RouteRequest } from "../engine";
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

export interface WorkspaceState {
  config: string;
  configOrigin: ConfigOrigin;
  request: RouteRequest;
  requestText: string;
  requestInvalid: LocaleKey | "";
  requestTouched: boolean;
  live: boolean;
  query: string;
  selection: { nodeId?: string; edgeId?: string };
  layout: LayoutDirection;
  leftCollapsed: boolean;
  canvasFocused: boolean;
  issueFilter: IssueFilter;
  issueScope: IssueScope;
  status: string;
  /** Positions the user dragged; keyed by canvas element id. */
  positions: Record<string, { x: number; y: number }>;
}

export type WorkspaceEvent =
  | { type: "config/set"; config: string; origin: ConfigOrigin }
  | { type: "config/clear" }
  | { type: "request/text"; text: string }
  | { type: "request/apply"; text: string }
  | { type: "request/touch" }
  | { type: "request/suggestion"; request: RouteRequest; text: string }
  | { type: "live/toggle"; on: boolean }
  | { type: "query/set"; query: string }
  | { type: "selection/node"; nodeId?: string }
  | { type: "selection/edge"; edgeId?: string }
  | { type: "selection/clear" }
  | { type: "layout/rotate" }
  | { type: "panel/left"; collapsed: boolean }
  | { type: "panel/canvasFocus"; focused: boolean }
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
    live: false,
    query: "",
    selection: {},
    layout: "horizontal",
    leftCollapsed: false,
    canvasFocused: false,
    issueFilter: "all",
    issueScope: "all",
    status: "",
    positions: {}
  };
}

export function workspaceReducer(state: WorkspaceState, event: WorkspaceEvent): WorkspaceState {
  switch (event.type) {
    case "config/set":
      return {
        ...state,
        config: event.config,
        configOrigin: event.origin,
        selection: {},
        requestTouched: false,
        status: ""
      };
    case "config/clear":
      return { ...state, config: "", configOrigin: "session", selection: {}, query: "", status: "" };
    case "request/text":
    case "request/apply": {
      const result = parseRequestUrl(event.text);
      if (result.invalid) {
        return { ...state, requestText: event.text, requestInvalid: result.invalid.key };
      }
      if (!result.request) {
        return { ...state, requestText: event.text, requestInvalid: "" };
      }
      return {
        ...state,
        requestText: event.text,
        requestInvalid: "",
        requestTouched: true,
        request: mergeRequest(state.request, result.request)
      };
    }
    case "request/touch":
      return { ...state, requestTouched: true };
    case "request/suggestion":
      return {
        ...state,
        request: event.request,
        requestText: event.text,
        requestInvalid: "",
        requestTouched: true,
        status: ""
      };
    case "live/toggle":
      return { ...state, live: event.on, issueScope: event.on ? "route" : state.issueScope };
    case "query/set":
      return { ...state, query: event.query };
    case "selection/node":
      return { ...state, selection: { nodeId: event.nodeId } };
    case "selection/edge":
      return { ...state, selection: { edgeId: event.edgeId } };
    case "selection/clear":
      return { ...state, selection: {} };
    case "layout/rotate":
      return { ...state, layout: state.layout === "horizontal" ? "vertical" : "horizontal" };
    case "panel/left":
      return { ...state, leftCollapsed: event.collapsed };
    case "panel/canvasFocus":
      return { ...state, canvasFocused: event.focused };
    case "issue/filter":
      return { ...state, issueFilter: event.filter };
    case "issue/scope":
      return { ...state, issueScope: event.scope };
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
