import { ChevronDown, Search, Upload, X } from "lucide-react";
import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useI18n } from "../i18n/react";
import { examples } from "../examples";
import type { TopologyGraph } from "../engine";
import type { ConfigIssue } from "../engine";
import type { ConfigOrigin, IssueFilter, IssueScope } from "../app/state";
import { IssuesPanel } from "./IssuesPanel";

interface ConfigPanelProps {
  graph: TopologyGraph;
  issues: ConfigIssue[];
  counts: { error: number; warning: number; info: number };
  filter: IssueFilter;
  scope: IssueScope;
  query: string;
  collapsed: boolean;
  origin: ConfigOrigin;
  hasParseErrors: boolean;
  onQuery: (query: string) => void;
  onToggle: () => void;
  onFile: (file: File) => void;
  onExample: (id: string) => void;
  onClear: () => void;
  onIssueFilter: (filter: IssueFilter) => void;
  onIssueScope: (scope: IssueScope) => void;
  onIssueJump: (issue: ConfigIssue) => void;
  onCopy: (text: string) => void;
  searchRef: (element: HTMLInputElement | null) => void;
  children: React.ReactNode;
}

/** Drag handle that writes the panel width to the `--left-panel-width` custom property. */
function PanelResizeHandle() {
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const width = document.querySelector<HTMLElement>(".workspace")
      ? parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--left-panel-width")) || 340
      : 340;
    drag.current = { startX: event.clientX, startWidth: width };
    event.currentTarget.setPointerCapture(event.pointerId);
  }, []);

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const next = Math.min(560, Math.max(260, drag.current.startWidth + event.clientX - drag.current.startX));
    document.documentElement.style.setProperty("--left-panel-width", `${next}px`);
  }, []);

  const onPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  }, []);

  return (
    <div
      className="panel-resize-handle"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize configuration panel"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <span />
    </div>
  );
}

export function ConfigPanel({
  graph,
  issues,
  counts,
  filter,
  scope,
  query,
  collapsed,
  origin,
  hasParseErrors,
  onQuery,
  onToggle,
  onFile,
  onExample,
  onClear,
  onIssueFilter,
  onIssueScope,
  onIssueJump,
  onCopy,
  searchRef,
  children
}: ConfigPanelProps) {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [examplesOpen, setExamplesOpen] = useState(false);

  return (
    <aside className={`left-panel ${collapsed ? "panel-collapsed" : ""}`} aria-label={t("config.title")}>
      <button
        type="button"
        className="collapse-button"
        aria-label={collapsed ? t("config.expand") : t("config.collapse")}
        aria-expanded={!collapsed}
        title={collapsed ? t("config.expand") : t("config.collapse")}
        onClick={onToggle}
      >
        <ChevronDown size={17} aria-hidden="true" className={collapsed ? "" : "rotated"} />
      </button>

      <div className="panel-content">
        <div className="panel-tools">
          <label className="icon-upload" title={t("config.upload")}>
            <Upload size={17} aria-hidden="true" />
            <span className="tool-label">{t("config.uploadShort")}</span>
            <input
              aria-label={t("config.uploadLabel")}
              type="file"
              accept=".conf,.txt,text/plain"
              ref={fileInputRef}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) onFile(file);
                event.target.value = "";
              }}
            />
          </label>

          <div className="menu-dropdown">
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={examplesOpen}
              aria-label={t("config.examples")}
              title={t("config.examples")}
              onClick={() => setExamplesOpen((open) => !open)}
              onBlur={() => {
                // Close after a tick so the option's own click still lands.
                window.setTimeout(() => setExamplesOpen(false), 150);
              }}
            >
              <span className="tool-label">{t("config.examples")}</span>
              <ChevronDown size={14} aria-hidden="true" className={examplesOpen ? "rotated" : ""} />
            </button>
            {examplesOpen ? (
              <ul role="listbox" aria-label={t("config.examples")}>
                {examples.map((example) => (
                  <li key={example.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        onExample(example.id);
                        setExamplesOpen(false);
                      }}
                    >
                      <strong>{t(example.name)}</strong>
                      <span>{t(example.description)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <button
            type="button"
            className="panel-tool-button"
            aria-label={t("config.clear")}
            title={t("config.clear")}
            onClick={onClear}
          >
            <X size={16} aria-hidden="true" />
            <span className="tool-label">{t("config.clear")}</span>
          </button>

          <div className="search-box">
            <Search size={16} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
              placeholder={t("config.searchPlaceholder")}
              aria-label={t("config.search")}
            />
          </div>
        </div>

        <div className="panel-meta">
          <div className="status-grid" aria-hidden="true">
            <div>
              <strong>{graph.nodes.length}</strong>
              <span>{t("status.nodes")}</span>
            </div>
            <div>
              <strong>{graph.edges.length}</strong>
              <span>{t("status.edges")}</span>
            </div>
            <div className={hasParseErrors ? "has-errors" : ""}>
              <strong>{counts.error}</strong>
              <span>{t("status.errors")}</span>
            </div>
          </div>
          <IssuesPanel
            issues={issues}
            counts={counts}
            filter={filter}
            scope={scope}
            hasParseErrors={hasParseErrors}
            onFilter={onIssueFilter}
            onScope={onIssueScope}
            onJump={onIssueJump}
            onCopy={onCopy}
          />
        </div>

        <div className="config-textarea-area">
          <div className="config-origin" role="status">
            <strong>{origin === "example" ? t("config.origin.sample") : t("config.origin.session")}</strong>
            <span>
              {origin === "example" ? t("config.origin.sampleDescription") : t("config.origin.sessionDescription")}
            </span>
          </div>
          {children}
        </div>
      </div>
      <PanelResizeHandle />
    </aside>
  );
}
