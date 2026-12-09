import { Handle, Position, type NodeProps } from "reactflow";
import { GitBranch, Globe2, HardDrive, Route, Server, Shuffle } from "lucide-react";
import { useI18n } from "../i18n/useI18n";
import type { MessageKey } from "../i18n/types";
import type { Confidence, TopologyNode, TopologyNodeType } from "../engine";
import type { FlowData } from "../graph/graphLayout";

const icons: Record<TopologyNodeType, typeof Globe2> = {
  entry: Globe2,
  server: Server,
  route: Route,
  upstream: GitBranch,
  target: HardDrive,
  variable: Shuffle
};

const kindKeys: Record<TopologyNodeType, MessageKey> = {
  entry: "canvas.entry",
  server: "canvas.server",
  route: "canvas.route",
  upstream: "canvas.upstream",
  target: "canvas.target",
  variable: "canvas.variable"
};

const confidenceKeys: Record<Confidence, MessageKey> = {
  high: "route.confidence.high",
  medium: "route.confidence.medium",
  low: "route.confidence.low"
};

export function NginxNode({ data, selected }: NodeProps<FlowData>) {
  const { t } = useI18n();
  const node = data.node as TopologyNode;
  const Icon = icons[node.type];
  const vertical = data.layout === "vertical";

  const kind = kindKeys[node.type];
  const confidence = node.confidence ? t(confidenceKeys[node.confidence]) : undefined;

  return (
    <div
      className={`nginx-node ${node.type} ${selected ? "selected" : ""} ${data.matches ? "matches" : ""} ${data.related ? "related" : ""} ${data.dimmed ? "dimmed" : ""}`}
      aria-label={`${t(kind)} ${node.label}`}
    >
      <Handle
        id={vertical ? "target-top" : "target-left"}
        type="target"
        position={vertical ? Position.Top : Position.Left}
      />
      <div className="node-topline">
        <span className="node-icon" aria-hidden="true">
          <Icon size={15} />
        </span>
        <span className="node-type">{t(kind)}</span>
        {confidence && node.confidence ? <span className={`confidence ${node.confidence}`}>{confidence}</span> : null}
      </div>
      <div className="node-label">{node.label}</div>
      {node.subtitle ? <div className="node-subtitle">{node.subtitle}</div> : null}
      {node.type !== "target" ? (
        <Handle
          id={vertical ? "source-bottom" : "source-right"}
          type="source"
          position={vertical ? Position.Bottom : Position.Right}
        />
      ) : null}
    </div>
  );
}
