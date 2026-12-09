import type { NodeProps } from "reactflow";
import { Globe2, Layers, Network } from "lucide-react";
import { useI18n } from "../i18n/useI18n";
import type { FlowData } from "../graph/graphLayout";

/** Lane frame for a virtual server (HTTP L7 or Stream L4) or unlinked definitions. */
export function LaneGroup({ data }: NodeProps<FlowData>) {
  const { t } = useI18n();
  const isStream = data.laneKind === "stream";
  const isUnlinked = data.laneKind === "unlinked";
  const title = isUnlinked ? t("canvas.unlinkedLane") : data.label;
  const subtitle = isUnlinked ? t("canvas.unlinkedSubtitle") : (data.subtitle ?? t("canvas.entry"));

  return (
    <div
      className={`lane-group ${isStream ? "lane-group--stream" : ""} ${isUnlinked ? "lane-group--unlinked" : ""} ${data.dimmed ? "lane-group--dimmed" : ""}`}
      aria-label={isUnlinked ? t("canvas.unlinkedLane") : t("canvas.server")}
    >
      <div className="lane-group__header">
        <span className={`lane-group__badge ${isStream ? "is-stream" : isUnlinked ? "is-unlinked" : "is-http"}`}>
          {isStream ? "L4 STREAM" : isUnlinked ? "SHARED" : "L7 HTTP"}
        </span>
        <span className="lane-group__title">{title}</span>
        <span className="lane-group__entries">
          {isStream ? (
            <Network size={12} aria-hidden="true" />
          ) : isUnlinked ? (
            <Layers size={12} aria-hidden="true" />
          ) : (
            <Globe2 size={12} aria-hidden="true" />
          )}
          {subtitle}
        </span>
      </div>
    </div>
  );
}
