import { ChevronRight, Copy, Terminal, X } from "lucide-react";
import { useI18n } from "../i18n/useI18n";
import type { Message, MessageKey } from "../i18n/types";
import type {
  ConfigIssue,
  RouteRequest,
  RouteStep,
  RouteTrace,
  TopologyEdge,
  TopologyGraph,
  TopologyNode,
  TopologyNodeType
} from "../engine";
import { buildCurlCommand } from "../lib/export";
import { MessageText, SourceChip } from "../lib/format";
import { CONFIDENCE_HELP_KEYS, CONFIDENCE_KEYS, locationText, responseHeaderFlag } from "../lib/formatHelpers";

interface DetailPanelProps {
  trace?: RouteTrace;
  request: RouteRequest;
  graph: TopologyGraph;
  selection: { nodeId?: string; edgeId?: string; issueId?: string };
  collapsed: boolean;
  previewAlternativeIndex: number | null;
  onToggle: () => void;
  onStep: (step: RouteStep) => void;
  onJump: (line: number) => void;
  onSelectIssue: (issue: ConfigIssue) => void;
  onPreviewAlternative: (index: number | null) => void;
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

const NODE_TYPE_KEYS: Record<TopologyNodeType, MessageKey> = {
  entry: "canvas.entry",
  server: "canvas.server",
  route: "canvas.route",
  upstream: "canvas.upstream",
  target: "canvas.target",
  variable: "canvas.variable"
};

export function DetailPanel({
  trace,
  request,
  graph,
  selection,
  collapsed,
  previewAlternativeIndex,
  onToggle,
  onStep,
  onJump,
  onSelectIssue,
  onPreviewAlternative,
  onCopy
}: DetailPanelProps) {
  const { t } = useI18n();
  const selectedNode = selection.nodeId ? graph.nodes.find((node) => node.id === selection.nodeId) : undefined;
  const selectedEdge = selection.edgeId ? graph.edges.find((edge) => edge.id === selection.edgeId) : undefined;

  return (
    <aside className={`right-panel ${collapsed ? "panel-collapsed" : ""}`} aria-label={t("details.title")}>
      <button
        type="button"
        className="right-collapse-button"
        aria-label={collapsed ? t("details.expand") : t("details.collapse")}
        aria-expanded={!collapsed}
        title={collapsed ? t("details.expand") : t("details.collapse")}
        onClick={onToggle}
      >
        <ChevronRight size={17} aria-hidden="true" className={collapsed ? "rotated" : ""} />
      </button>
      <div className="right-panel__content">
        <RouteResult
          trace={trace}
          request={request}
          previewAlternativeIndex={previewAlternativeIndex}
          onStep={onStep}
          onJump={onJump}
          onPreviewAlternative={onPreviewAlternative}
          onCopy={onCopy}
        />
        {selectedNode ? (
          <NodeDetails
            node={selectedNode}
            graph={graph}
            onJump={onJump}
            onSelectIssue={onSelectIssue}
            onCopy={onCopy}
          />
        ) : null}
        {selectedEdge ? <EdgeDetails edge={selectedEdge} graph={graph} onJump={onJump} /> : null}
      </div>
    </aside>
  );
}

function RouteResult({
  trace,
  request,
  previewAlternativeIndex,
  onStep,
  onJump,
  onPreviewAlternative,
  onCopy
}: {
  trace?: RouteTrace;
  request: RouteRequest;
  previewAlternativeIndex: number | null;
  onStep: (step: RouteStep) => void;
  onJump: (line: number) => void;
  onPreviewAlternative: (index: number | null) => void;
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
        <div className="route-result__actions">
          <button
            type="button"
            className="route-result__copy"
            aria-label={t("route.copyCurl")}
            title={t("route.copyCurl")}
            onClick={() => onCopy(buildCurlCommand(request))}
          >
            <Terminal size={13} aria-hidden="true" />
            <span>{t("route.copyCurlShort")}</span>
          </button>
          <button
            type="button"
            className="route-result__copy"
            aria-label={t("route.copyTrace")}
            title={t("route.copyTrace")}
            onClick={() => onCopy(copyableTrace(trace, message))}
          >
            <Copy size={13} aria-hidden="true" />
            <span>{t("route.copyTraceShort")}</span>
          </button>
        </div>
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
      {trace.outcome.static ? <StaticOutcome trace={trace} /> : null}
      {trace.outcome.location ? (
        <div className="outcome-card">
          <span className="outcome-card__label">{t("route.redirectTarget")}</span>
          <code className="outcome-card__value">{trace.outcome.location}</code>
        </div>
      ) : null}
      {trace.outcome.body ? (
        <div className="outcome-card">
          <span className="outcome-card__label">{t("route.responseBody")}</span>
          <code className="outcome-card__value">{trace.outcome.body}</code>
        </div>
      ) : null}
      {trace.outcome.responseHeaders ? <ResponseHeadersOutcome trace={trace} /> : null}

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
                  {step.sources.map((source, index) => (
                    <SourceChip key={`${step.id}-${index}`} location={source} onJump={onJump}>
                      {locationText(source, t)}
                    </SourceChip>
                  ))}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      </div>

      {trace.alternatives.length > 0 ? (
        <details className="route-alternatives" open={previewAlternativeIndex !== null}>
          <summary>
            {t("route.alternatives")} · {trace.alternatives.length}
          </summary>
          {previewAlternativeIndex !== null ? (
            <button type="button" className="route-alternatives__clear" onClick={() => onPreviewAlternative(null)}>
              <span>{t("route.clearPreview")}</span>
              <X size={12} aria-hidden="true" />
            </button>
          ) : null}
          <ul>
            {trace.alternatives.map((alternative, index) => {
              const active = previewAlternativeIndex === index;
              return (
                <li
                  key={`${alternative.summary.key}-${index}`}
                  className={`route-alternative confidence-${alternative.confidence} ${active ? "is-previewing" : ""}`}
                >
                  <button
                    type="button"
                    className="route-alternative__trigger"
                    aria-pressed={active}
                    title={t("route.previewAlternative")}
                    onClick={() => onPreviewAlternative(active ? null : index)}
                  >
                    <MessageText text={message(alternative.summary)} />
                    {alternative.assumptions.map((assumption, idx) => (
                      <MessageText key={idx} text={message(assumption)} className="route-alternative__assumption" />
                    ))}
                  </button>
                  <ol>
                    {alternative.steps.slice(1).map((step) => (
                      <li key={step.id}>
                        <MessageText text={message(step.title)} />
                      </li>
                    ))}
                  </ol>
                </li>
              );
            })}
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
  const { t } = useI18n();
  const proxy = trace.outcome.proxy;
  if (!proxy) return null;

  return (
    <div className="proxy-outcome">
      <div className="proxy-outcome__badges">
        <span className="proxy-badge">{proxy.protocol}</span>
        {proxy.upstream ? <span className="proxy-badge">{proxy.upstream.balancing}</span> : null}
        {proxy.websocketUpgrade ? <span className="proxy-badge proxy-badge--ws">{t("route.websocket")}</span> : null}
      </div>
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
                {backend.state !== "primary" ? ` ${backend.state}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {proxy.headers.length > 0 ? (
        <div className="proxy-outcome__headers">
          <span className="outcome-card__label">{t("route.proxyHeaders")}</span>
          <ul>
            {proxy.headers.map((header, idx) => (
              <li key={idx}>
                <code>{header}</code>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function ResponseHeadersOutcome({ trace }: { trace: RouteTrace }) {
  const { t, message } = useI18n();
  const headers = trace.outcome.responseHeaders;
  if (!headers) return null;

  return (
    <div className="outcome-card response-headers-card">
      <span className="outcome-card__label">{t("route.responseHeaders")}</span>
      <ul className="response-headers-list">
        {headers.effective.map((entry, idx) => {
          const flag = responseHeaderFlag(entry, trace.outcome.status);
          return (
            <li key={`${entry.name}-${idx}`} className={entry.omittedForStatus ? "is-omitted" : ""}>
              <code>
                {entry.name}: {entry.value}
              </code>
              {flag && (
                <span className="response-headers-list__flags">
                  <span className={entry.omittedForStatus ? "proxy-badge proxy-badge--warn" : "proxy-badge"}>
                    {message(flag)}
                  </span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {headers.droppedInherited.length > 0 ? (
        <p className="response-headers-dropped">
          {t("route.responseHeadersDropped", { headers: headers.droppedInherited.join(", ") })}
        </p>
      ) : null}
    </div>
  );
}

function StaticOutcome({ trace }: { trace: RouteTrace }) {
  const { t } = useI18n();
  const info = trace.outcome.static;
  if (!info) return null;

  return (
    <div className="outcome-card">
      <div>
        <span className="outcome-card__label">{t("route.staticRoot")}</span>
        <code className="outcome-card__value">{info.documentRoot}</code>
      </div>
      {info.file ? (
        <div>
          <span className="outcome-card__label">{t("route.staticFile")}</span>
          <code className="outcome-card__value">{info.file}</code>
        </div>
      ) : null}
      {info.indexFiles.length > 0 ? (
        <div>
          <span className="outcome-card__label">{t("route.staticIndex")}</span>
          <code className="outcome-card__value">{info.indexFiles.join(", ")}</code>
        </div>
      ) : null}
      {info.autoindex ? <span className="proxy-badge">{t("route.staticAutoindex")}</span> : null}
    </div>
  );
}

function NodeDetails({
  node,
  graph,
  onJump,
  onSelectIssue,
  onCopy
}: {
  node: TopologyNode;
  graph: TopologyGraph;
  onJump: (line: number) => void;
  onSelectIssue: (issue: ConfigIssue) => void;
  onCopy: (text: string) => void;
}) {
  const { t, message } = useI18n();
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
      <span className="detail-kind">{t(NODE_TYPE_KEYS[node.type])}</span>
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
      {node.raw ? (
        <div className="node-details__raw">
          <div className="node-details__raw-header">
            <h3>{t("details.directives")}</h3>
            <button type="button" aria-label={t("route.copyTraceShort")} onClick={() => onCopy(node.raw!)}>
              <Copy size={12} aria-hidden="true" />
            </button>
          </div>
          <pre>
            <code>{node.raw}</code>
          </pre>
        </div>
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
        <div className="node-details__issues">
          <h3>
            {t("details.relatedIssues")} ({related.length})
          </h3>
          <ul>
            {related.map((issue) => (
              <li key={issue.id}>
                <button type="button" className="node-details__issue-link" onClick={() => onSelectIssue(issue)}>
                  <MessageText text={message({ key: issue.messageKey, params: issue.params })} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function EdgeDetails({
  edge,
  graph,
  onJump
}: {
  edge: TopologyEdge;
  graph: TopologyGraph;
  onJump: (line: number) => void;
}) {
  const { t } = useI18n();
  const sourceNode = graph.nodes.find((n) => n.id === edge.source);
  const targetNode = graph.nodes.find((n) => n.id === edge.target);

  return (
    <section className="node-details" aria-label={t("details.title")}>
      <span className="detail-kind">{t("details.edge")}</span>
      <h2>{edge.label}</h2>
      <p>
        {sourceNode?.label ?? edge.source} → {targetNode?.label ?? edge.target}
      </p>
      {edge.sourceRaw ? (
        <div className="node-details__raw">
          <h3>{t("details.directives")}</h3>
          <pre>
            <code>{edge.sourceRaw}</code>
          </pre>
        </div>
      ) : null}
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
