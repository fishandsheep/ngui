import { hash, type NginxDirective } from "./ast";
import type { ConfigModel, ListenModel, LocationModel, ServerModel, UpstreamModel } from "./model";

/**
 * Node and edge identifiers. The topology builder and the trace engine both
 * derive them from these helpers, so a trace can light up exactly the nodes
 * and edges it walked without the engine knowing anything about the canvas.
 */

export const entryNodeId = (listen: ListenModel) => listen.nodeId;
export const serverNodeId = (server: ServerModel) => server.nodeId;
export const locationNodeId = (location: LocationModel) => location.nodeId;
export const upstreamNodeId = (upstream: UpstreamModel) => upstream.nodeId;
export const directiveRouteNodeId = (directive: NginxDirective) => `route-${directive.id}`;
export const targetNodeId = (directive: NginxDirective, label: string) => `target-${hash(label)}-${directive.id}`;

/** A map-produced variable belongs to the `map` block; anything else is a dynamic target of the directive using it. */
export function variableNodeId(model: Pick<ConfigModel, "maps">, directive: NginxDirective, name: string) {
  const map = model.maps.find((candidate) => candidate.target === `$${name}`);
  return `variable-${hash(`$${name}`)}-${map ? map.id : directive.id}`;
}

export function edgeId(source: string, target: string, label?: string) {
  return `${source}->${target}-${label || "flow"}`;
}
