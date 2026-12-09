import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactFlow, {
  Background,
  ControlButton,
  Controls,
  MiniMap,
  Panel,
  useReactFlow,
  applyNodeChanges,
  type OnNodesChange
} from "reactflow";
import "reactflow/dist/style.css";
import { FileCode2, Maximize2, Minimize, RefreshCcw, RefreshCw } from "lucide-react";
import { useI18n } from "../i18n/useI18n";
import type { TopologyGraph, TopologyNode } from "../engine";
import { toFlowElements, type FlowData, type FlowHighlight, type LayoutDirection } from "../graph/graphLayout";
import { LaneGroup } from "./LaneGroup";
import { NginxNode } from "./NginxNode";
import { FlowEdge } from "./FlowEdge";

const nodeTypes = { nginxNode: NginxNode, laneGroup: LaneGroup };
const edgeTypes = { flowEdge: FlowEdge };

export interface TopologyCanvasProps {
  graph: TopologyGraph;
  query: string;
  layout: LayoutDirection;
  selectedNodeId?: string;
  selectedEdgeId?: string;
  highlight: FlowHighlight;
  updating: boolean;
  canvasFocused: boolean;
  fitTrigger: number;
  positions: Record<string, { x: number; y: number }>;
  onSelectNode: (node: TopologyNode) => void;
  onSelectEdge: (edgeId: string) => void;
  onClearSelection: () => void;
  onRotate: () => void;
  onFocus: (focused: boolean) => void;
  onMove: (position: { id: string; x: number; y: number }) => void;
  onLoadSample: () => void;
}

/**
 * The React Flow wiring. Dragged positions are reported to the workspace and
 * reapplied by content-addressed engine id, so they survive unrelated edits.
 */
export function TopologyCanvas({
  graph,
  query,
  layout,
  selectedNodeId,
  selectedEdgeId,
  highlight,
  updating,
  canvasFocused,
  fitTrigger,
  positions,
  onSelectNode,
  onSelectEdge,
  onClearSelection,
  onRotate,
  onFocus,
  onMove,
  onLoadSample
}: TopologyCanvasProps) {
  const { t } = useI18n();
  const { fitView } = useReactFlow();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [nodes, setNodes] = useState<ReactFlowNode[]>([]);
  const structureRef = useRef("");

  const elements = useMemo(
    () => toFlowElements({ graph, query, selectedNodeId, selectedEdgeId, layout, highlight }),
    [graph, query, selectedNodeId, selectedEdgeId, layout, highlight]
  );

  useEffect(() => {
    const structure = `${graph.nodes.map((node) => node.id).join(",")}|${layout}`;
    setNodes((previous) => {
      const previousById = new Map(previous.map((node) => [node.id, node]));
      if (structure !== structureRef.current) {
        structureRef.current = structure;
        return elements.nodes.map((computed) => {
          const dragged = positions[computed.id];
          return dragged ? { ...computed, position: dragged } : computed;
        });
      }
      return elements.nodes.map((computed) => {
        const existing = previousById.get(computed.id);
        return existing ? { ...computed, position: existing.position } : computed;
      });
    });
    // `positions` is read once per structure change; dragging flows through onNodeDragStop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elements.nodes, graph.nodes, layout]);

  const onNodesChange: OnNodesChange = useCallback((changes) => {
    setNodes((current) => applyNodeChanges(changes, current));
  }, []);

  const fit = useCallback(() => fitView({ padding: 0.16, duration: 300 }), [fitView]);

  // Keyboard `F` (via fitTrigger or `ngui-fit`), layout rotation and focus mode refit the view.
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    element.addEventListener("ngui-fit", fit);
    const timer = window.setTimeout(fit, 80);
    return () => {
      element.removeEventListener("ngui-fit", fit);
      window.clearTimeout(timer);
    };
  }, [fit, layout, canvasFocused, fitTrigger]);

  return (
    <main
      className={`canvas ${canvasFocused ? "canvas-focused" : ""}`}
      ref={containerRef}
      aria-label={t("canvas.title")}
      aria-busy={updating}
    >
      {graph.nodes.length === 0 ? (
        <div className="canvas-empty">
          <FileCode2 size={36} aria-hidden="true" />
          <h2>{t("canvas.emptyTitle")}</h2>
          <p>{t("canvas.emptyBody")}</p>
          <button type="button" className="canvas-empty__action" onClick={onLoadSample}>
            {t("canvas.emptyLoadExample")}
          </button>
        </div>
      ) : (
        <ReactFlow
          nodes={nodes}
          edges={elements.edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          fitView
          minZoom={0.15}
          maxZoom={1.8}
          onlyRenderVisibleElements={nodes.length > 300}
          onNodesChange={onNodesChange}
          onNodeClick={(_, node) => {
            const data = node.data as FlowData;
            if (data.node) onSelectNode(data.node);
          }}
          onEdgeClick={(_, edge) => onSelectEdge((edge.data as FlowData).edge?.id ?? edge.id)}
          onPaneClick={onClearSelection}
          onNodeDragStop={(_, node) => onMove({ id: node.id, x: node.position.x, y: node.position.y })}
        >
          <Background gap={28} size={1} />
          <MiniMap
            pannable
            zoomable
            ariaLabel={t("canvas.minimap")}
            nodeColor={(node) => {
              if (node.type === "laneGroup") return "transparent";
              const topoType = (node.data as FlowData | undefined)?.node?.type;
              switch (topoType) {
                case "entry":
                  return "var(--node-entry)";
                case "server":
                  return "var(--node-server)";
                case "route":
                  return "var(--node-route)";
                case "variable":
                  return "var(--node-variable)";
                case "target":
                  return "var(--node-target)";
                default:
                  return "var(--node-upstream)";
              }
            }}
            nodeStrokeColor="transparent"
          />
          <Controls showInteractive={false}>
            <ControlButton title={t("canvas.rotate")} aria-label={t("canvas.rotate")} onClick={onRotate}>
              <RefreshCw size={16} aria-hidden="true" />
            </ControlButton>
            <ControlButton title={t("canvas.fit")} aria-label={t("canvas.fit")} onClick={fit}>
              <RefreshCcw size={16} aria-hidden="true" />
            </ControlButton>
          </Controls>
          <Panel position="top-right" className="canvas-actions">
            <button
              type="button"
              aria-label={canvasFocused ? t("canvas.showPanels") : t("canvas.focus")}
              aria-pressed={canvasFocused}
              title={canvasFocused ? t("canvas.showPanels") : t("canvas.focus")}
              onClick={() => onFocus(!canvasFocused)}
            >
              {canvasFocused ? <Minimize size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
            </button>
            <button type="button" aria-label={t("canvas.clear")} title={t("canvas.clear")} onClick={onClearSelection}>
              <RefreshCcw size={16} aria-hidden="true" />
            </button>
          </Panel>
        </ReactFlow>
      )}
      {updating ? (
        <div className="topology-progress" role="status">
          {t("canvas.updating")}
        </div>
      ) : null}
    </main>
  );
}

type ReactFlowNode = import("reactflow").Node;
