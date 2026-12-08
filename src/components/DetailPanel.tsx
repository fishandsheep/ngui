import { Copy } from "lucide-react";
import { useI18n } from "../i18n/react";
import type { Message } from "../i18n/types";
import type { RouteStep, RouteTrace, TopologyEdge, TopologyGraph, TopologyNode } from "../engine";
import { CONFIDENCE_HELP_KEYS, CONFIDENCE_KEYS, MessageText, SourceChip, locationText } from "../lib/format";

interface DetailPanelProps {
  trace?: RouteTrace;
  graph: TopologyGraph;
  selection: { nodeId?: string; edgeId?: string };
  onStep: (step: RouteStep) => void;
  onJump: (line: number) => void;
  onCopy: (text: string) => void;
}

const STEP_ICONS: Record<RouteStep["phase"], string> = {
  request: "→",
  server: "◆",
  rewrite: "↻",
  location: "⌖",
  redirect: "↝",
  content: "▣",
  upstream: "⇒",
  "error-page": "!",
  limit: "⦸"
};

export function DetailPanel({ trace, graph, selection, onStep, onJump, onCopy }: DetailPanelProps) {
  const { t } = useI18n();
  const selectedNode = selection.nodeId ? graph.nodes.find((node) => node.id === selection.nodeId) : undefined;
  const selectedEdge = selection.edgeId ? graph.edges.find((edge) => edge.id === selection.edgeId) : undefined;

  return (
    <aside className="right-panel" aria-label={t("details.title")}>
      <RouteResult trace={trace} onStep={onStep} onJump={onJump} onCopy={onCopy} />
      {selectedNode ? <NodeDetails node={selectedNode} graph={graph} onJump={onJump} /> : null}
      {selectedEdge ? <EdgeDetails edge={selectedEdge} onJump={onJump} /> : null}
    </aside>
  );
}

function RouteResult({
  trace,
  onStep,
  onJump,
  onCopy
}: {
  trace?: RouteTrace;
  onStep: (step: RouteStep) => void;
  onJump: (line: number) => void;
  onCopy: (text: string) => void;
}) {
  const { t, message } = useI18n();

  if (!trace) {
    return (
      <section className="route-result route-result--idle" aria-label={t("route.result")}>
        <h2>{t("route.result")}</h2>
        <p>{t("route.noRequest")}</p>
      </section>
    );
  }

  return (
    <section
      className={`route-result route-result--${trace.outcome.kind} confidence-${trace.confidence}`}
      aria-label={t("route.result")}
    >
      <div className="route-result__header">
        <h2>{t("route.result")}</h2>
        <span
          className={`confidence-badge confidence-${trace.confidence}`}
          title={t(CONFIDENCE_HELP_KEYS[trace.confidence])}
        >
          {t("route.confidence")}: {t(CONFIDENCE_KEYS[trace.confidence])}
        </span>
        <button
          type="button"
          className="route-result__copy"
          aria-label={t("route.copyTrace")}
          title={t("route.copyTrace")}
          onClick={() => onCopy(copyableTrace(trace, message))}
        >
          <Copy size={14} aria-hidden="true" />
          <span>{t("route.copyTraceShort")}</span>
        </button>
      </div>
      <p className="route-result__summary">
        <MessageText text={message(trace.summary)} />
      </p>
      {trace.outcome.status ? (
        <span className="route-result__status">{t("route.status", { status: trace.outcome.status })}</span>
      ) : null}
      {trace.outcome.conditional ? (
        <p className="route-result__conditional">
          <strong>{t("route.conditional")}:</strong> <MessageText text={message(trace.outcome.conditional)} />
        </p>
      ) : null}
      {trace.outcome.kind === "proxy" ? <ProxyOutcome trace={trace} /> : null}

      <div className="route-trace" aria-label={t("route.trace")}>
        <h3>{t("route.trace")}</h3>
        <ol>
          {trace.steps.map((step) => (
            <li key={step.id} className={`route-step route-step--${step.status}`}>
              <button type="button" onClick={() => onStep(step)} title={t("route.step.inspect")}>
                <span className="route-step__marker" aria-hidden="true">
                  {STEP_ICONS[step.phase]}
                </span>
                <span className="route-step__body">
                  <MessageText text={message(step.title)} />
                  <span className="route-step__details">
                    {step.details.map((detail, index) => (
                      <MessageText key={index} text={message(detail)} />
                    ))}
                  </span>
                </span>
              </button>
              {step.sources.length > 0 ? (
                <span className="route-step__sources">
                  {step.sources.slice(0, 3).map((source, index) => (
                    <SourceChip key={`${step.id}-${index}`} location={source} onJump={onJump}>
                      {locationText(source)}
                    </SourceChip>
                  ))}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      </div>

      {trace.alternatives.length > 0 ? (
        <details className="route-alternatives">
          <summary>
            {t("route.alternatives")} · {trace.alternatives.length}
          </summary>
          <ul>
            {trace.alternatives.map((alternative, index) => (
              <li
                key={`${alternative.summary.key}-${index}`}
                className={`route-alternative confidence-${alternative.confidence}`}
              >
                <MessageText text={message(alternative.summary)} />
                {alternative.assumptions.map((assumption, index) => (
                  <MessageText key={index} text={message(assumption)} className="route-alternative__assumption" />
                ))}
                <ol>
                  {alternative.steps.slice(1).map((step) => (
                    <li key={step.id}>
                      <MessageText text={message(step.title)} />
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {trace.assumptions.length > 0 ? (
        <div className="route-notes route-notes--assumptions">
          <h3>{t("route.assumptions")}</h3>
          <ul>
            {trace.assumptions.map((assumption, index) => (
              <li key={index}>
                <MessageText text={message(assumption)} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {trace.limitations.length > 0 ? (
        <div className="route-notes route-notes--limitations">
          <h3>{t("route.limitations")}</h3>
          <ul>
            {trace.limitations.map((limitation, index) => (
              <li key={index}>
                <MessageText text={message(limitation)} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function ProxyOutcome({ trace }: { trace: RouteTrace }) {
  const proxy = trace.outcome.proxy;
  if (!proxy) return null;

  return (
    <div className="proxy-outcome">
      <p>
        <span className="proxy-outcome__target">{proxy.target}</span>
        <span className="proxy-outcome__uri">{proxy.uri}</span>
      </p>
      {proxy.upstream ? (
        <ul className="proxy-outcome__backends">
          {proxy.upstream.backends.map((backend) => (
            <li key={backend.address} className={`backend backend--${backend.state}`}>
              <span>{backend.address}</span>
              <span className="backend__meta">
                {backend.weight !== 1 ? `weight=${backend.weight}` : ""}
                {backend.state !== "primary" ? backend.state : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function NodeDetails({
  node,
  graph,
  onJump
}: {
  node: TopologyNode;
  graph: TopologyGraph;
  onJump: (line: number) => void;
}) {
  const { t } = useI18n();
  const nodesById = new Map(graph.nodes.map((candidate) => [candidate.id, candidate]));
  const connections = graph.edges
    .filter((edge) => edge.source === node.id || edge.target === node.id)
    .map((edge) => {
      const outgoing = edge.source === node.id;
      const other = nodesById.get(outgoing ? edge.target : edge.source);
      return { edge, outgoing, other };
    });
  const related = graph.issues.filter((issue) => issue.relatedNodeIds?.includes(node.id));

  return (
    <section className="node-details" aria-label={t("details.title")}>
      <span className="detail-kind">{node.type}</span>
      <h2>{node.label}</h2>
      {node.subtitle ? <p className="node-details__subtitle">{node.subtitle}</p> : null}
      {node.location ? (
        <p className="node-details__match">
          {t("details.location")}: {node.location.kind} {node.location.pattern}
        </p>
      ) : null}
      {node.confidence ? (
        <p className={`confidence-note confidence-${node.confidence}`}>
          {t("details.confidence")}: {t(CONFIDENCE_KEYS[node.confidence])}
        </p>
      ) : null}
      {node.source ? (
        <p className="node-details__source">
          <SourceChip location={node.source} onJump={onJump} />
        </p>
      ) : null}
      {connections.length > 0 ? (
        <div>
          <h3>{t("details.connections")}</h3>
          <ul>
            {connections.map(({ edge, outgoing, other }) => (
              <li key={edge.id}>
                <span className="edge-label">{edge.label}</span> {outgoing ? "→" : "←"}{" "}
                {other?.label ?? (outgoing ? edge.target : edge.source)}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p>{t("details.noConnections")}</p>
      )}
      {related.length > 0 ? (
        <p className="node-details__issues">
          {t("details.relatedIssues")}: {related.length}
        </p>
      ) : null}
    </section>
  );
}

function EdgeDetails({ edge, onJump }: { edge: TopologyEdge; onJump: (line: number) => void }) {
  const { t } = useI18n();
  return (
    <section className="node-details" aria-label={t("details.title")}>
      <span className="detail-kind">{t("details.edge")}</span>
      <h2>{edge.label}</h2>
      <p>
        {edge.source} → {edge.target}
      </p>
      {edge.sourceLocation ? (
        <p className="node-details__source">
          <SourceChip location={edge.sourceLocation} onJump={onJump} />
        </p>
      ) : null}
    </section>
  );
}

function copyableTrace(trace: RouteTrace, message: (value: Message) => string) {
  const lines = [message(trace.summary)];
  for (const step of trace.steps) {
    lines.push(`${step.phase}: ${message(step.title)}`);
    for (const detail of step.details) lines.push(`  ${message(detail)}`);
  }
  if (trace.alternatives.length > 0) {
    lines.push("");
    for (const alternative of trace.alternatives) {
      lines.push(`- ${message(alternative.summary)}`);
      for (const assumption of alternative.assumptions) lines.push(`  ${message(assumption)}`);
    }
  }
  if (trace.limitations.length > 0) {
    lines.push("");
    for (const limitation of trace.limitations) lines.push(`! ${message(limitation)}`);
  }
  return lines.join("\n");
}
