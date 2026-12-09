import { hash, type NginxBlock, type NginxDirective, type ParsedSource, type SourceLocation } from "./ast";
import {
  directiveRouteNodeId,
  edgeId,
  entryNodeId,
  locationNodeId,
  serverNodeId,
  targetNodeId,
  upstreamNodeId,
  variableNodeId
} from "./ids";
import type { ConfigModel, LocationModel } from "./model";
import { PASS_DIRECTIVES, ROUTE_DIRECTIVES, firstVariable, upstreamName } from "./directives";
import type { ConfigIssue, NginxReport, TopologyEdge, TopologyEdgeType, TopologyGraph, TopologyNode } from "./types";

/**
 * Derives the canvas model from the configuration model: entry points,
 * servers, locations, upstreams, backends and variables, plus the edges that
 * show how requests can flow between them.
 */

export function buildTopologyGraph(model: ConfigModel, parsed: ParsedSource, issues: ConfigIssue[]): TopologyGraph {
  const nodes = new Map<string, TopologyNode>();
  const edges = new Map<string, TopologyEdge>();

  const addNode = (node: TopologyNode) => {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
  };
  const addEdge = (
    source: string,
    target: string,
    type: TopologyEdgeType,
    label: string,
    directive?: NginxDirective,
    location?: SourceLocation
  ) => {
    const id = edgeId(source, target, label);
    if (edges.has(id)) return;
    edges.set(id, {
      id,
      source,
      target,
      type,
      label,
      sourceLocation: location ?? directive?.loc,
      sourceRaw: directive?.raw,
      directiveIds: directive ? [directive.id] : []
    });
  };

  for (const upstreams of model.upstreams.values()) {
    for (const upstream of upstreams) {
      addNode({
        id: upstreamNodeId(upstream),
        type: "upstream",
        label: upstream.name,
        subtitle: upstream.context === "stream" ? "stream upstream" : "upstream group",
        source: upstream.directive.loc,
        raw: upstream.directive.raw,
        directiveIds: [upstream.id]
      });
      for (const backend of upstream.servers) {
        const id = `backend-${hash(`${upstream.name}-${backend.address}`)}-${backend.directive.id}`;
        const flags = [
          backend.down ? "down" : "",
          backend.backup ? "backup" : "",
          backend.weight !== 1 ? `weight=${backend.weight}` : ""
        ].filter(Boolean);
        addNode({
          id,
          type: "target",
          label: backend.address,
          subtitle: flags.join(" · ") || "backend",
          source: backend.directive.loc,
          raw: backend.directive.raw,
          directiveIds: [backend.directive.id]
        });
        addEdge(upstreamNodeId(upstream), id, "flow", "balances", backend.directive);
      }
    }
  }

  for (const map of model.maps) {
    const id = variableNodeId(model, map.directive, map.target.replace(/^\$/, ""));
    addNode({
      id,
      type: "variable",
      label: map.target,
      subtitle: `map ${map.source}`,
      source: map.directive.loc,
      raw: map.directive.raw,
      confidence: "medium",
      directiveIds: [map.id]
    });
    for (const entry of map.entries) {
      if (entry.regex) continue;
      const upstream = model.upstreams.get(entry.value)?.[0];
      if (upstream) addEdge(id, upstreamNodeId(upstream), "map", entry.match);
    }
  }

  for (const server of model.servers) {
    const serverId = serverNodeId(server);
    const names = server.names.map((name) => name.name).join(" ");
    addNode({
      id: serverId,
      type: "server",
      label: names || (server.context === "stream" ? "stream server" : "default server"),
      subtitle: server.context,
      source: server.directive.loc,
      raw: server.directive.raw,
      directiveIds: [server.id],
      serverId: server.id
    });

    if (server.listens.length === 0) {
      const id = `${server.context}-entry-default-${server.id}`;
      addNode({
        id,
        type: "entry",
        label: server.context === "stream" ? "stream listen (implicit)" : "listen 80 (implicit)",
        subtitle: "no listen directive",
        source: server.directive.loc,
        raw: server.directive.raw,
        confidence: "medium",
        directiveIds: [server.id]
      });
      addEdge(id, serverId, "flow", "serves", server.directive);
    }

    for (const listen of server.listens) {
      addNode({
        id: entryNodeId(listen),
        type: "entry",
        label: listen.text,
        subtitle: listen.defaultServer ? `${server.context} · default_server` : server.context,
        source: listen.directive.loc,
        raw: listen.directive.raw,
        directiveIds: [listen.id]
      });
      addEdge(entryNodeId(listen), serverId, "flow", "serves", listen.directive);
    }

    connectDirectives(server.directive, serverId, model, addNode, addEdge);
    for (const location of server.locations)
      connectLocation(location, serverId, server.id, true, model, addNode, addEdge);
  }

  const graphNodes = [...nodes.values()];
  const graphEdges = [...edges.values()];

  // Pre-index nodes and edges by directiveId and source location for O(N + E + I) issue linkage.
  const nodesByDirective = new Map<string, string[]>();
  const nodesByLoc = new Map<string, string[]>();
  for (const node of graphNodes) {
    for (const dirId of node.directiveIds) {
      const list = nodesByDirective.get(dirId);
      if (list) list.push(node.id);
      else nodesByDirective.set(dirId, [node.id]);
    }
    if (node.source) {
      const key = locKey(node.source);
      const list = nodesByLoc.get(key);
      if (list) list.push(node.id);
      else nodesByLoc.set(key, [node.id]);
    }
  }

  const edgesByDirective = new Map<string, string[]>();
  const edgesByLoc = new Map<string, string[]>();
  for (const edge of graphEdges) {
    for (const dirId of edge.directiveIds) {
      const list = edgesByDirective.get(dirId);
      if (list) list.push(edge.id);
      else edgesByDirective.set(dirId, [edge.id]);
    }
    if (edge.sourceLocation) {
      const key = locKey(edge.sourceLocation);
      const list = edgesByLoc.get(key);
      if (list) list.push(edge.id);
      else edgesByLoc.set(key, [edge.id]);
    }
  }

  const lookupRelated = (
    byDirective: Map<string, string[]>,
    byLoc: Map<string, string[]>,
    issue: ConfigIssue
  ): string[] => {
    const matched = new Set<string>();
    if (issue.directiveIds) {
      for (const dirId of issue.directiveIds) {
        const list = byDirective.get(dirId);
        if (list) for (const id of list) matched.add(id);
      }
    }
    if (issue.loc) {
      const list = byLoc.get(locKey(issue.loc));
      if (list) for (const id of list) matched.add(id);
    }
    return [...matched];
  };

  return {
    nodes: graphNodes,
    edges: graphEdges,
    issues: issues.map((issue) => ({
      ...issue,
      relatedNodeIds: lookupRelated(nodesByDirective, nodesByLoc, issue),
      relatedEdgeIds: lookupRelated(edgesByDirective, edgesByLoc, issue)
    })),
    source: describeSource(parsed)
  };
}

function connectLocation(
  location: LocationModel,
  parentId: string,
  serverId: string,
  topLevel: boolean,
  model: ConfigModel,
  addNode: (node: TopologyNode) => void,
  addEdge: (
    source: string,
    target: string,
    type: TopologyEdgeType,
    label: string,
    directive?: NginxDirective,
    location?: SourceLocation
  ) => void
) {
  const id = locationNodeId(location);
  addNode({
    id,
    type: "route",
    label: `location ${location.modifier ? `${location.modifier} ` : ""}${location.pattern}`,
    subtitle: location.named ? "named location" : location.kind.replace(/-/g, " "),
    source: location.directive.loc,
    raw: location.directive.raw,
    location: { kind: location.kind, pattern: location.pattern, modifier: location.modifier, named: location.named },
    directiveIds: [location.id],
    serverId
  });
  addEdge(parentId, id, "flow", location.named ? "named" : topLevel ? "matches" : "contains", location.directive);
  connectDirectives(location.directive, id, model, addNode, addEdge);
  for (const nested of location.nested) connectLocation(nested, id, serverId, false, model, addNode, addEdge);
}

function connectDirectives(
  block: NginxBlock,
  parentId: string,
  model: ConfigModel,
  addNode: (node: TopologyNode) => void,
  addEdge: (
    source: string,
    target: string,
    type: TopologyEdgeType,
    label: string,
    directive?: NginxDirective,
    location?: SourceLocation
  ) => void
) {
  for (const child of block.children) {
    // Directives inside `if` blocks route requests too; they hang off the enclosing block.
    if ("children" in child) {
      if (child.name === "if") connectDirectives(child, parentId, model, addNode, addEdge);
      continue;
    }
    if (ROUTE_DIRECTIVES.includes(child.name)) {
      const routeId = directiveRouteNodeId(child);
      addNode({
        id: routeId,
        type: "route",
        label: `${child.name} ${summarizeArgs(child)}`,
        subtitle: child.name,
        source: child.loc,
        raw: child.raw,
        directiveIds: [child.id]
      });
      addEdge(parentId, routeId, child.name === "rewrite" ? "rewrite" : "flow", child.name, child);
      continue;
    }
    if (!PASS_DIRECTIVES.includes(child.name)) continue;

    const target = child.args[0] ?? "";
    const variable = firstVariable(target);
    if (variable) {
      const variableId = variableNodeId(model, child, variable);
      // A `map` decides the value: every upstream it can produce is a possible next hop.
      for (const map of model.maps.filter((candidate) => candidate.target === `$${variable}`)) {
        for (const value of new Set(map.entries.map((entry) => upstreamName(entry.value)))) {
          const upstream = model.upstreams.get(value)?.[0];
          if (upstream) addEdge(parentId, upstreamNodeId(upstream), "dynamic", child.name, child);
        }
      }
      addNode({
        id: variableId,
        type: "variable",
        label: `$${variable}`,
        subtitle: model.maps.some((map) => map.target === `$${variable}`) ? "map target" : "dynamic target",
        source: child.loc,
        raw: child.raw,
        confidence: "low",
        directiveIds: [child.id]
      });
      addEdge(parentId, variableId, "dynamic", child.name, child);
      const targetId = targetNodeId(child, target);
      addNode({
        id: targetId,
        type: "target",
        label: target,
        subtitle: child.name,
        source: child.loc,
        raw: child.raw,
        confidence: "low",
        directiveIds: [child.id]
      });
      addEdge(variableId, targetId, "dynamic", "resolves", child);
      continue;
    }

    const upstream = model.upstreams.get(upstreamName(target))?.[0];
    if (upstream) {
      addEdge(parentId, upstreamNodeId(upstream), "flow", child.name, child);
      continue;
    }
    const targetId = targetNodeId(child, target);
    addNode({
      id: targetId,
      type: "target",
      label: target || child.name,
      subtitle: child.name,
      source: child.loc,
      raw: child.raw,
      directiveIds: [child.id]
    });
    addEdge(parentId, targetId, "flow", child.name, child);
  }
}

function summarizeArgs(directive: NginxDirective) {
  const text = directive.args.join(" ");
  return text.length > 48 ? `${text.slice(0, 47)}…` : text;
}

function locKey(loc: SourceLocation) {
  return `${loc.file ?? ""}:${loc.line}:${loc.column}`;
}

function describeSource(parsed: ParsedSource): TopologyGraph["source"] {
  const lines = parsed.source.split("\n");
  const lineCount = lines.length;
  const files = parsed.files.map((file, index) => {
    const next = parsed.files[index + 1];
    let end = next ? next.markerLine : lineCount + 1;
    // Trim trailing blank lines that belong to the separator, not the file.
    while (end > file.startLine && lines[end - 2]?.trim() === "") end -= 1;
    return { path: file.path, lines: end - file.startLine, startLine: file.startLine };
  });

  const nginx: NginxReport = {
    status: "not-included",
    syntaxOk: false,
    testPassed: false,
    messages: []
  };
  for (const diagnostic of parsed.diagnostics) {
    if (diagnostic.kind === "syntax-ok") nginx.syntaxOk = true;
    if (diagnostic.kind === "test-passed") nginx.testPassed = true;
    if (diagnostic.kind === "message" || diagnostic.kind === "test-failed") {
      nginx.messages.push({
        level: diagnostic.level,
        text: diagnostic.text,
        file: diagnostic.file,
        fileLine: diagnostic.fileLine,
        line: diagnostic.line
      });
    }
  }
  const failed =
    nginx.messages.some((message) => message.level && ["emerg", "alert", "crit", "error"].includes(message.level)) ||
    parsed.diagnostics.some((item) => item.kind === "test-failed");
  nginx.status = failed ? "failed" : nginx.syntaxOk || nginx.testPassed ? "passed" : "not-included";

  return { files, lineCount, truncated: parsed.truncated, nginx };
}
