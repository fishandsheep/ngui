import type { NodeProps } from "reactflow";
import { Globe2 } from "lucide-react";
import { useI18n } from "../i18n/react";
import type { FlowData } from "../graph/graphLayout";

/** Lane frame for a virtual server and its reachable subgraph. */
export function LaneGroup({ data }: NodeProps<FlowData>) {
  const { t } = useI18n();
  return (
    <div className="lane-group" aria-label={t("canvas.server")}>
      <span className="lane-group__title">{data.label}</span>
      <span className="lane-group__entries">
        <Globe2 size={12} aria-hidden="true" />
        {data.subtitle ?? t("canvas.entry")}
      </span>
    </div>
  );
}
