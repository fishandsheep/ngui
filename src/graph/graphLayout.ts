import type { Edge, Node } from "reactflow";
import type { TopologyEdge, TopologyGraph, TopologyNode } from "../engine";

/**
 * Canvas model: every server becomes a lane that contains its reachable
 * subgraph, so a virtual host can be read on its own. Node positions are
 * computed from scratch here; the interface preserves user-dragged positions
 * because engine ids are content-addressed.
 */

export type LayoutDirection = "horizontal" | "vertical";

export interface FlowHighlight {
  nodeIds: string[];
  edgeIds: string[];
  active: boolean;
}

export interface FlowElementInput {
  graph: TopologyGraph;
  query: string;
  selectedNodeId?: string;
  selectedEdgeId?: string;
  layout: LayoutDirection;
  highlight: FlowHighlight;
}

const ranks: Record<TopologyNode["type"], number> = {
  entry: 0,
  server: 1,
  route: 2,
  variable: 3,
  upstream: 4,
  target: 5
};

const horizontalRankGap = 290;
const horizontalNodeGap = 132;
const verticalRankGap = 180;
const verticalNodeGap = 250;
const start = 80;
const lanePaddingX = 28;
const lanePaddingY = 26;
const laneGap = 72;
const groupNodeWidth = 216;
const groupNodeHeight = 78;
const groupMinWidth = 320;
const groupMinHeight = 148;
const groupBoundsPadding = 18;

export interface FlowData {
  node?: TopologyNode;
  edge?: TopologyEdge;
  nodeId?: string;
  label?: string;
  subtitle?: string;
  entryCount?: number;
  selected?: boolean;
  offset?: number;
  matches: boolean;
  related: boolean;
  dimmed: boolean;
  layout: LayoutDirection;
}

export function toFlowElements({ graph, query, selectedNodeId, selectedEdgeId, layout, highlight }: FlowElementInput): {
  nodes: Node[];
  edges: Edge[];
} {
  const lowerQuery = query.trim().toLowerCase();
  const queryActive = lowerQuery.length > 0;
  const grouped = buildServerLanes({
    graph,
    lowerQuery,
    queryActive,
    selectedNodeId,
    selectedEdgeId,
    layout,
    highlight
  });
  if (grouped) return grouped;
  return buildFlatElements({ graph, lowerQuery, queryActive, selectedNodeId, selectedEdgeId, layout, highlight });
}

interface BuildInput {
  graph: TopologyGraph;
  lowerQuery: string;
  queryActive: boolean;
  selectedNodeId?: string;
  selectedEdgeId?: string;
  layout: LayoutDirection;
  highlight: FlowHighlight;
}

function buildFlatElements(input: BuildInput): { nodes: Node[]; edges: Edge[] } {
  const { graph, lowerQuery, queryActive, selectedNodeId, layout, highlight } = input;
  const matchedNodeIds = new Set(
    queryActive ? graph.nodes.filter((node) => searchable(node).includes(lowerQuery)).map((node) => node.id) : []
  );
  const connected = new Set<string>();
  if (selectedNodeId) {
    connected.add(selectedNodeId);
    graph.edges.forEach((edge) => {
      if (edge.source === selectedNodeId || edge.target === selectedNodeId) {
        connected.add(edge.source);
        connected.add(edge.target);
      }
    });
  }

  const nodes = graph.nodes.map((node) => {
    const dimmed = dimState({
      id: node.id,
      selectedId: selectedNodeId,
      matchedNodeIds,
      queryActive,
      connected,
      highlight
    });
    return {
      id: node.id,
      type: "nginxNode",
      position: flatPosition(graph, node, layout),
      data: {
        node,
        matches: matchedNodeIds.has(node.id),
        related: node.id === selectedNodeId || connected.has(node.id),
        dimmed,
        layout
      } satisfies FlowData
    };
  });

  return { nodes, edges: buildEdges(input, null) };
}

function flatPosition(graph: TopologyGraph, node: TopologyNode, layout: LayoutDirection) {
  const buckets = new Map<number, TopologyNode[]>();
  for (const other of graph.nodes) {
    const rank = ranks[other.type];
    const bucket = buckets.get(rank);
    if (bucket) bucket.push(other);
    else buckets.set(rank, [other]);
  }
  const index = (buckets.get(ranks[node.type]) ?? []).findIndex((item) => item.id === node.id);
  const rank = ranks[node.type];
  return layout === "horizontal"
    ? { x: start + rank * horizontalRankGap, y: start + index * horizontalNodeGap }
    : { x: start + index * verticalNodeGap, y: start + rank * verticalRankGap };
}

function buildServerLanes(input: BuildInput): { nodes: Node[]; edges: Edge[] } | null {
  const { graph } = input;
  const serverNodes = graph.nodes.filter((node) => node.type === "server");
  if (serverNodes.length === 0) return null;

  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const adjacency = new Map<string, string[]>();
  const outgoingEdges = new Map<string, TopologyEdge[]>();
  const incomingEdges = new Map<string, TopologyEdge[]>();

  graph.edges.forEach((edge) => {
    pushMap(outgoingEdges, edge.source, edge);
    pushMap(incomingEdges, edge.target, edge);
    pushMap(adjacency, edge.source, edge.target);
  });

  const lanes = serverNodes.map((server) => {
    const nodeIds = reachableNodeIds(server.id, adjacency);
    nodeIds.add(server.id);
    const directEntries = (incomingEdges.get(server.id) ?? [])
      .filter((edge) => nodesById.get(edge.source)?.type === "entry")
      .map((edge) => nodesById.get(edge.source))
      .filter((node): node is TopologyNode => Boolean(node))
      .sort((left, right) => left.label.localeCompare(right.label));
    directEntries.forEach((entry) => nodeIds.add(entry.id));

    const edgeIds = reachableEdgeIds(server.id, outgoingEdges, nodeIds);
    (incomingEdges.get(server.id) ?? []).forEach((edge) => {
      if (directEntries.some((entry) => entry.id === edge.source)) edgeIds.add(edge.id);
    });

    return { server, directEntries, nodeIds, edgeIds };
  });

  const matchedNodeIds = new Set(
    input.queryActive
      ? graph.nodes.filter((node) => searchable(node).includes(input.lowerQuery)).map((node) => node.id)
      : []
  );
  const connectedLayoutIds = new Set<string>();
  if (input.selectedNodeId) {
    lanes.forEach((lane) => {
      connectedLayoutIds.add(`${lane.server.id}::${input.selectedNodeId}`);
      graph.edges.forEach((edge) => {
        if (!lane.edgeIds.has(edge.id)) return;
        if (edge.source === input.selectedNodeId || edge.target === input.selectedNodeId) {
          connectedLayoutIds.add(`${lane.server.id}::${edge.source}`);
          connectedLayoutIds.add(`${lane.server.id}::${edge.target}`);
        }
      });
    });
  }

  const nodes: Node[] = [];
  const edges: Edge[] = [];
  let laneCursorX = start;
  let laneCursorY = start;

  lanes.forEach((lane) => {
    const laneNodes = [...lane.nodeIds]
      .map((id) => nodesById.get(id))
      .filter((node): node is TopologyNode => Boolean(node))
      .sort((left, right) => ranks[left.type] - ranks[right.type] || left.label.localeCompare(right.label));

    const buckets = new Map<number, TopologyNode[]>();
    laneNodes.forEach((node) => {
      const rank = ranks[node.type];
      const bucket = buckets.get(rank);
      if (bucket) bucket.push(node);
      else buckets.set(rank, [node]);
    });

    const maxBucketSize = Math.max(1, ...[...buckets.values()].map((bucket) => bucket.length));
    const horizontalCenter = lanePaddingY + ((maxBucketSize - 1) * horizontalNodeGap) / 2;
    const verticalCenter = lanePaddingX + ((maxBucketSize - 1) * verticalNodeGap) / 2;

    const positioned = laneNodes.map((node) => ({
      node,
      x:
        input.layout === "horizontal"
          ? lanePaddingX + ranks[node.type] * horizontalRankGap
          : verticalCenter -
            ((bucketSize(buckets, node.type) - 1) * verticalNodeGap) / 2 +
            indexInBucket(buckets, node) * verticalNodeGap,
      y:
        input.layout === "horizontal"
          ? horizontalCenter -
            ((bucketSize(buckets, node.type) - 1) * horizontalNodeGap) / 2 +
            indexInBucket(buckets, node) * horizontalNodeGap
          : lanePaddingY + ranks[node.type] * verticalRankGap
    }));

    const bounds = computeLaneBounds(positioned);
    const laneOffset = { x: laneCursorX, y: laneCursorY };
    const laneId = `server-group-${lane.server.id}`;

    nodes.push({
      id: laneId,
      type: "laneGroup",
      position: laneOffset,
      data: {
        label: lane.server.label,
        subtitle: summarizeEntries(lane.directEntries),
        entryCount: lane.directEntries.length,
        matches: false,
        related: false,
        dimmed: false,
        layout: input.layout
      },
      draggable: false,
      selectable: false,
      connectable: false,
      focusable: false,
      // React Flow writes inline `pointer-events: all` after our stylesheet, so the
      // lane frame must opt out through the same inline style to stay click-through.
      style: { width: bounds.width, height: bounds.height, pointerEvents: "none" }
    });

    positioned.forEach(({ node, x, y }) => {
      const layoutId = `${lane.server.id}::${node.id}`;
      const dimmed = dimState({
        id: node.id,
        selectedId: input.selectedNodeId,
        matchedNodeIds,
        queryActive: input.queryActive,
        connected: connectedLayoutIds,
        highlight: input.highlight,
        prefix: lane.server.id
      });
      nodes.push({
        id: layoutId,
        type: "nginxNode",
        position: { x: laneOffset.x + x - bounds.minX, y: laneOffset.y + y - bounds.minY },
        data: {
          node,
          nodeId: node.id,
          matches: matchedNodeIds.has(node.id),
          related: Boolean(input.selectedNodeId && connectedLayoutIds.has(layoutId)),
          dimmed,
          layout: input.layout
        } satisfies FlowData
      });
    });

    graph.edges.forEach((edge) => {
      if (!lane.edgeIds.has(edge.id) || !lane.nodeIds.has(edge.source) || !lane.nodeIds.has(edge.target)) return;
      const highlightedEdge = input.highlight.edgeIds.includes(edge.id);
      const selected =
        highlightedEdge ||
        Boolean(input.selectedEdgeId && edge.id === input.selectedEdgeId) ||
        Boolean(input.selectedNodeId && (edge.source === input.selectedNodeId || edge.target === input.selectedNodeId));
      const matches =
        input.queryActive &&
        (Boolean(edge.label?.toLowerCase().includes(input.lowerQuery)) ||
          matchedNodeIds.has(edge.source) ||
          matchedNodeIds.has(edge.target));
      const dimmed = Boolean(
        (input.selectedNodeId &&
          !selected &&
          edge.source !== input.selectedNodeId &&
          edge.target !== input.selectedNodeId &&
          input.highlight.active) ||
        (input.queryActive && !matches) ||
        (input.highlight.active && !highlightedEdge)
      );
      edges.push({
        id: `${lane.server.id}::${edge.id}`,
        source: `${lane.server.id}::${edge.source}`,
        target: `${lane.server.id}::${edge.target}`,
        sourceHandle: input.layout === "vertical" ? "source-bottom" : "source-right",
        targetHandle: input.layout === "vertical" ? "target-top" : "target-left",
        animated: false,
        label: edge.label,
        type: "flowEdge",
        className: edgeClassName(edge, { selected, highlightedEdge, matches, dimmed }),
        data: { edge, selected, matches, related: false, dimmed, offset: 0, layout: input.layout } satisfies FlowData,
        style: { strokeWidth: selected ? 3 : 2, opacity: dimmed ? 0.18 : 1 }
      });
    });

    if (input.layout === "horizontal") laneCursorY += bounds.height + laneGap;
    else laneCursorX += bounds.width + laneGap;
  });

  return { nodes, edges };
}

function buildEdges(input: BuildInput, prefix: string | null): Edge[] {
  return input.graph.edges.map((edge) => {
    const highlightedEdge = input.highlight.edgeIds.includes(edge.id);
    const selected =
      highlightedEdge ||
      Boolean(input.selectedEdgeId && edge.id === input.selectedEdgeId) ||
      Boolean(input.selectedNodeId && (edge.source === input.selectedNodeId || edge.target === input.selectedNodeId));
    const matches =
      input.queryActive &&
      (Boolean(edge.label?.toLowerCase().includes(input.lowerQuery)) ||
        input.graph.nodes
          .filter((node) => searchable(node).includes(input.lowerQuery))
          .some((node) => node.id === edge.source || node.id === edge.target));
    const dimmed = Boolean(
      (input.selectedNodeId && !selected) ||
      (input.queryActive && !matches) ||
      (input.highlight.active && !highlightedEdge)
    );
    return {
      id: prefix ? `${prefix}::${edge.id}` : edge.id,
      source: prefix ? `${prefix}::${edge.source}` : edge.source,
      target: prefix ? `${prefix}::${edge.target}` : edge.target,
      sourceHandle: input.layout === "vertical" ? "source-bottom" : "source-right",
      targetHandle: input.layout === "vertical" ? "target-top" : "target-left",
      animated: false,
      label: edge.label,
      type: "flowEdge",
      className: edgeClassName(edge, { selected, highlightedEdge, matches, dimmed }),
      data: { edge, selected, matches, related: false, dimmed, offset: 0, layout: input.layout } satisfies FlowData,
      style: { strokeWidth: selected ? 3 : 2, opacity: dimmed ? 0.18 : 1 }
    };
  });
}

function edgeClassName(
  edge: TopologyEdge,
  state: { selected: boolean; highlightedEdge: boolean; matches: boolean; dimmed: boolean }
) {
  return [
    `${edge.type}-edge`,
    state.selected ? "selected-edge" : "",
    state.highlightedEdge ? "simulation-edge" : "",
    state.matches ? "search-edge" : "",
    state.dimmed ? "dimmed-edge" : ""
  ]
    .filter(Boolean)
    .join(" ");
}

function dimState(state: {
  id: string;
  selectedId?: string;
  matchedNodeIds: Set<string>;
  queryActive: boolean;
  connected: Set<string>;
  highlight: FlowHighlight;
  prefix?: string;
}) {
  const related =
    state.highlight.nodeIds.includes(state.id) ||
    (state.selectedId
      ? state.connected.has(state.prefix ? `${state.prefix}::${state.id}` : state.id) || state.connected.has(state.id)
      : false);
  const dimmedBySelection = Boolean(state.selectedId && !related && state.selectedId !== state.id);
  const dimmedByQuery = state.queryActive && !state.matchedNodeIds.has(state.id);
  const dimmedByHighlight = state.highlight.active && !related;
  return dimmedBySelection || dimmedByQuery || dimmedByHighlight;
}

function pushMap<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

function reachableNodeIds(sourceId: string, adjacency: Map<string, string[]>) {
  const visited = new Set<string>();
  const queue = [sourceId];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current)) continue;
    visited.add(current);
    (adjacency.get(current) ?? []).forEach((target) => {
      if (!visited.has(target)) queue.push(target);
    });
  }
  return visited;
}

function reachableEdgeIds(sourceId: string, outgoingEdges: Map<string, TopologyEdge[]>, visitedNodeIds: Set<string>) {
  const visitedEdges = new Set<string>();
  const traversed = new Set<string>();
  const queue = [sourceId];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || traversed.has(current)) continue;
    traversed.add(current);
    (outgoingEdges.get(current) ?? []).forEach((edge) => {
      if (!visitedNodeIds.has(edge.target)) return;
      visitedEdges.add(edge.id);
      queue.push(edge.target);
    });
  }
  return visitedEdges;
}

function bucketSize(buckets: Map<number, TopologyNode[]>, type: TopologyNode["type"]) {
  return Math.max(1, buckets.get(ranks[type])?.length ?? 1);
}

function indexInBucket(buckets: Map<number, TopologyNode[]>, node: TopologyNode) {
  return Math.max(
    0,
    (buckets.get(ranks[node.type]) ?? []).findIndex((item) => item.id === node.id)
  );
}

function computeLaneBounds(nodes: Array<{ x: number; y: number }>) {
  if (nodes.length === 0) return { minX: 0, minY: 0, width: groupMinWidth, height: groupMinHeight };
  const minX = Math.min(...nodes.map((node) => node.x)) - groupBoundsPadding;
  const maxX = Math.max(...nodes.map((node) => node.x + groupNodeWidth)) + groupBoundsPadding;
  const maxY = Math.max(...nodes.map((node) => node.y + groupNodeHeight)) + groupBoundsPadding;
  return { minX, minY: 0, width: Math.max(groupMinWidth, maxX - minX), height: Math.max(groupMinHeight, maxY) };
}

function summarizeEntries(entries: TopologyNode[]) {
  if (entries.length === 0) return undefined;
  if (entries.length === 1) return entries[0].label;
  const preview = entries
    .slice(0, 2)
    .map((entry) => entry.label)
    .join(" | ");
  return entries.length > 2 ? `${preview} | +${entries.length - 2}` : preview;
}

function searchable(node: TopologyNode) {
  return `${node.label} ${node.subtitle ?? ""} ${node.location?.pattern ?? ""}`.toLowerCase();
}
