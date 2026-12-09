import type { Edge, Node } from "reactflow";
import type { TopologyEdge, TopologyGraph, TopologyNode } from "../engine";

/**
 * Canvas model: every server becomes a lane that contains its reachable
 * subgraph, and any unlinked definitions (unused upstreams, standalone maps)
 * get their own lane so nothing silently vanishes. Parallel edges receive
 * curve offsets so labels never stack invisibly.
 */

export type LayoutDirection = "horizontal" | "vertical";

export interface FlowHighlight {
  nodeIds: string[];
  edgeIds: string[];
  /** Active server node id for scoping shared-upstream highlights to the traced lane. */
  serverNodeId?: string;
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
const horizontalNodeGap = 136;
const verticalRankGap = 185;
const verticalNodeGap = 250;
const start = 80;
const lanePaddingX = 28;
const lanePaddingTop = 52;
const lanePaddingBottom = 26;
const laneGap = 72;
const groupNodeWidth = 220;
const groupNodeHeight = 84;
const groupMinWidth = 340;
const groupMinHeight = 172;
const groupBoundsPadding = 20;

export interface FlowData {
  node?: TopologyNode;
  edge?: TopologyEdge;
  nodeId?: string;
  label?: string;
  subtitle?: string;
  laneKind?: "http" | "stream" | "unlinked";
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

  // O(N) pre-bucketed positions.
  const buckets = new Map<number, TopologyNode[]>();
  for (const node of graph.nodes) {
    const rank = ranks[node.type];
    const bucket = buckets.get(rank);
    if (bucket) bucket.push(node);
    else buckets.set(rank, [node]);
  }
  const indexById = new Map<string, number>();
  for (const bucket of buckets.values()) {
    bucket.forEach((node, idx) => indexById.set(node.id, idx));
  }

  const highlightNodeSet = new Set(highlight.nodeIds);
  const nodes = graph.nodes.map((node) => {
    const rank = ranks[node.type];
    const idx = indexById.get(node.id) ?? 0;
    const position =
      layout === "horizontal"
        ? { x: start + rank * horizontalRankGap, y: start + idx * horizontalNodeGap }
        : { x: start + idx * verticalNodeGap, y: start + rank * verticalRankGap };
    const dimmed = dimState({
      id: node.id,
      selectedId: selectedNodeId,
      matchedNodeIds,
      queryActive,
      connected,
      highlightActive: highlight.active,
      highlighted: highlightNodeSet.has(node.id)
    });
    return {
      id: node.id,
      type: "nginxNode",
      position,
      data: {
        node,
        matches: matchedNodeIds.has(node.id),
        related: node.id === selectedNodeId || connected.has(node.id),
        dimmed,
        layout
      } satisfies FlowData
    };
  });

  return { nodes, edges: buildFlatEdges(input, matchedNodeIds) };
}

function computeParallelOffsets(edgeList: TopologyEdge[]): Map<string, number> {
  const groups = new Map<string, TopologyEdge[]>();
  for (const edge of edgeList) {
    const pairKey = edge.source < edge.target ? `${edge.source}|${edge.target}` : `${edge.target}|${edge.source}`;
    pushMap(groups, pairKey, edge);
  }
  const offsets = new Map<string, number>();
  for (const group of groups.values()) {
    if (group.length <= 1) {
      offsets.set(group[0].id, 0);
      continue;
    }
    const step = 34;
    const center = (group.length - 1) / 2;
    group.forEach((edge, idx) => {
      offsets.set(edge.id, Math.round((idx - center) * step));
    });
  }
  return offsets;
}

interface LaneSpec {
  id: string;
  label: string;
  subtitle?: string;
  laneKind: "http" | "stream" | "unlinked";
  serverNodeId?: string;
  entryCount: number;
  nodeIds: Set<string>;
  edgeIds: Set<string>;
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

  const placedNodeIds = new Set<string>();
  const lanes: LaneSpec[] = serverNodes.map((server) => {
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
    nodeIds.forEach((id) => placedNodeIds.add(id));

    return {
      id: server.id,
      label: server.label,
      subtitle: summarizeEntries(directEntries),
      laneKind: server.subtitle === "stream" ? "stream" : "http",
      serverNodeId: server.id,
      entryCount: directEntries.length,
      nodeIds,
      edgeIds
    };
  });

  // Collect any orphan/unlinked definitions (unused upstreams, standalone maps & their backends) into a dedicated lane.
  const orphanNodeIds = new Set<string>();
  for (const node of graph.nodes) {
    if (!placedNodeIds.has(node.id)) orphanNodeIds.add(node.id);
  }
  if (orphanNodeIds.size > 0) {
    const orphanEdgeIds = new Set<string>();
    for (const edge of graph.edges) {
      if (orphanNodeIds.has(edge.source) && orphanNodeIds.has(edge.target)) {
        orphanEdgeIds.add(edge.id);
      }
    }
    lanes.push({
      id: "__unlinked__",
      label: "",
      subtitle: undefined,
      laneKind: "unlinked",
      entryCount: 0,
      nodeIds: orphanNodeIds,
      edgeIds: orphanEdgeIds
    });
  }

  const matchedNodeIds = new Set(
    input.queryActive
      ? graph.nodes.filter((node) => searchable(node).includes(input.lowerQuery)).map((node) => node.id)
      : []
  );
  const connectedLayoutIds = new Set<string>();
  if (input.selectedNodeId) {
    lanes.forEach((lane) => {
      if (!lane.nodeIds.has(input.selectedNodeId!)) return;
      connectedLayoutIds.add(`${lane.id}::${input.selectedNodeId}`);
      graph.edges.forEach((edge) => {
        if (!lane.edgeIds.has(edge.id)) return;
        if (edge.source === input.selectedNodeId || edge.target === input.selectedNodeId) {
          connectedLayoutIds.add(`${lane.id}::${edge.source}`);
          connectedLayoutIds.add(`${lane.id}::${edge.target}`);
        }
      });
    });
  }

  const highlightNodeSet = new Set(input.highlight.nodeIds);
  const highlightEdgeSet = new Set(input.highlight.edgeIds);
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
    const horizontalCenter = lanePaddingTop + ((maxBucketSize - 1) * horizontalNodeGap) / 2;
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
          : lanePaddingTop + ranks[node.type] * verticalRankGap
    }));

    const bounds = computeLaneBounds(positioned);
    const laneOffset = { x: laneCursorX, y: laneCursorY };
    const laneId = `server-group-${lane.id}`;
    // Scope trace highlight to the traced server's lane so shared upstreams don't bleed into unrelated server lanes.
    const laneMatchesHighlightServer =
      !input.highlight.serverNodeId || lane.serverNodeId === input.highlight.serverNodeId;

    nodes.push({
      id: laneId,
      type: "laneGroup",
      position: laneOffset,
      data: {
        label: lane.label,
        subtitle: lane.subtitle,
        laneKind: lane.laneKind,
        entryCount: lane.entryCount,
        matches: false,
        related: false,
        dimmed: input.highlight.active && !laneMatchesHighlightServer,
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
      const layoutId = `${lane.id}::${node.id}`;
      const highlighted = laneMatchesHighlightServer && highlightNodeSet.has(node.id);
      const dimmed = dimState({
        id: node.id,
        selectedId: input.selectedNodeId,
        matchedNodeIds,
        queryActive: input.queryActive,
        connected: connectedLayoutIds,
        highlightActive: input.highlight.active,
        highlighted,
        prefix: lane.id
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

    const laneEdges = graph.edges.filter(
      (edge) => lane.edgeIds.has(edge.id) && lane.nodeIds.has(edge.source) && lane.nodeIds.has(edge.target)
    );
    const offsets = computeParallelOffsets(laneEdges);

    laneEdges.forEach((edge) => {
      const highlightedEdge = laneMatchesHighlightServer && highlightEdgeSet.has(edge.id);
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
        id: `${lane.id}::${edge.id}`,
        source: `${lane.id}::${edge.source}`,
        target: `${lane.id}::${edge.target}`,
        sourceHandle: input.layout === "vertical" ? "source-bottom" : "source-right",
        targetHandle: input.layout === "vertical" ? "target-top" : "target-left",
        animated: false,
        label: edge.label,
        type: "flowEdge",
        className: edgeClassName(edge, { selected, highlightedEdge, matches, dimmed }),
        data: {
          edge,
          selected,
          matches,
          related: false,
          dimmed,
          offset: offsets.get(edge.id) ?? 0,
          layout: input.layout
        } satisfies FlowData,
        style: { strokeWidth: selected ? 3 : 2, opacity: dimmed ? 0.18 : 1 }
      });
    });

    if (input.layout === "horizontal") laneCursorY += bounds.height + laneGap;
    else laneCursorX += bounds.width + laneGap;
  });

  return { nodes, edges };
}

function buildFlatEdges(input: BuildInput, matchedNodeIds: Set<string>): Edge[] {
  const highlightEdgeSet = new Set(input.highlight.edgeIds);
  const offsets = computeParallelOffsets(input.graph.edges);
  return input.graph.edges.map((edge) => {
    const highlightedEdge = highlightEdgeSet.has(edge.id);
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
      (input.selectedNodeId && !selected) ||
      (input.queryActive && !matches) ||
      (input.highlight.active && !highlightedEdge)
    );
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: input.layout === "vertical" ? "source-bottom" : "source-right",
      targetHandle: input.layout === "vertical" ? "target-top" : "target-left",
      animated: false,
      label: edge.label,
      type: "flowEdge",
      className: edgeClassName(edge, { selected, highlightedEdge, matches, dimmed }),
      data: {
        edge,
        selected,
        matches,
        related: false,
        dimmed,
        offset: offsets.get(edge.id) ?? 0,
        layout: input.layout
      } satisfies FlowData,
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
  highlightActive: boolean;
  highlighted: boolean;
  prefix?: string;
}) {
  const related =
    state.highlighted ||
    (state.selectedId
      ? state.connected.has(state.prefix ? `${state.prefix}::${state.id}` : state.id) || state.connected.has(state.id)
      : false);
  const dimmedBySelection = Boolean(state.selectedId && !related && state.selectedId !== state.id);
  const dimmedByQuery = state.queryActive && !state.matchedNodeIds.has(state.id);
  const dimmedByHighlight = state.highlightActive && !related;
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
  const minY = Math.min(...nodes.map((node) => node.y)) - lanePaddingTop;
  const maxX = Math.max(...nodes.map((node) => node.x + groupNodeWidth)) + groupBoundsPadding;
  const maxY = Math.max(...nodes.map((node) => node.y + groupNodeHeight)) + lanePaddingBottom;
  return {
    minX,
    minY,
    width: Math.max(groupMinWidth, maxX - minX),
    height: Math.max(groupMinHeight, maxY - minY)
  };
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
