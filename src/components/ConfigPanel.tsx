import { ChevronDown, FileText, Search, Upload, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from "react";
import { useI18n } from "../i18n/useI18n";
import { examples } from "../examples";
import type { ConfigIssue, TopologyGraph } from "../engine";
import type { ConfigOrigin, IssueFilter, IssueScope } from "../app/state";
import { IssuesPanel } from "./IssuesPanel";

interface ConfigPanelProps {
  graph: TopologyGraph;
  issues: ConfigIssue[];
  counts: { error: number; warning: number; info: number };
  totalErrors: number;
  filter: IssueFilter;
  scope: IssueScope;
  query: string;
  issueQuery: string;
  collapsed: boolean;
  origin: ConfigOrigin;
  hasParseErrors: boolean;
  onQuery: (query: string) => void;
  onIssueQuery: (query: string) => void;
  onToggle: () => void;
  onFile: (file: File) => void;
  onExample: (id: string) => void;
  onClear: () => void;
  onIssueFilter: (filter: IssueFilter) => void;
  onIssueScope: (scope: IssueScope) => void;
  onIssueJump: (issue: ConfigIssue) => void;
  onJumpLine: (line: number) => void;
  onCopy: (text: string) => void;
  searchRef: (element: HTMLInputElement | null) => void;
  children: React.ReactNode;
}

const MIN_PANEL_WIDTH = 260;
const MAX_PANEL_WIDTH = 560;
const DEFAULT_PANEL_WIDTH = 340;

/** Accessible pointer & keyboard resize handle writing `--left-panel-width`. */
function PanelResizeHandle() {
  const { t } = useI18n();
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);
  const [width, setWidth] = useState(DEFAULT_PANEL_WIDTH);

  const applyWidth = useCallback((next: number) => {
    const clamped = Math.min(MAX_PANEL_WIDTH, Math.max(MIN_PANEL_WIDTH, next));
    setWidth(clamped);
    document.documentElement.style.setProperty("--left-panel-width", `${clamped}px`);
  }, []);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const current =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--left-panel-width")) ||
      DEFAULT_PANEL_WIDTH;
    drag.current = { startX: event.clientX, startWidth: current };
    event.currentTarget.setPointerCapture(event.pointerId);
  }, []);

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (!drag.current) return;
      applyWidth(drag.current.startWidth + event.clientX - drag.current.startX);
    },
    [applyWidth]
  );

  const onPointerUp = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  }, []);

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        applyWidth(width - 20);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        applyWidth(width + 20);
      } else if (event.key === "Home") {
        event.preventDefault();
        applyWidth(MIN_PANEL_WIDTH);
      } else if (event.key === "End") {
        event.preventDefault();
        applyWidth(MAX_PANEL_WIDTH);
      }
    },
    [applyWidth, width]
  );

  return (
    <button
      type="button"
      className="panel-resize-handle"
      aria-label={t("config.resize")}
      title={t("config.resize")}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
    >
      <span aria-hidden="true" />
    </button>
  );
}

export function ConfigPanel({
  graph,
  issues,
  counts,
  totalErrors,
  filter,
  scope,
  query,
  issueQuery,
  collapsed,
  origin,
  hasParseErrors,
  onQuery,
  onIssueQuery,
  onToggle,
  onFile,
  onExample,
  onClear,
  onIssueFilter,
  onIssueScope,
  onIssueJump,
  onJumpLine,
  onCopy,
  searchRef,
  children
}: ConfigPanelProps) {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [examplesOpen, setExamplesOpen] = useState(false);

  // Close examples dropdown on outside click or Escape.
  useEffect(() => {
    if (!examplesOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!dropdownRef.current?.contains(event.target as Node)) {
        setExamplesOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExamplesOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [examplesOpen]);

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

          <div className="menu-dropdown" ref={dropdownRef}>
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={examplesOpen}
              aria-label={t("config.examples")}
              title={t("config.examples")}
              onClick={() => setExamplesOpen((open) => !open)}
            >
              <span className="tool-label">{t("config.examples")}</span>
              <ChevronDown size={14} aria-hidden="true" className={examplesOpen ? "rotated" : ""} />
            </button>
            {examplesOpen ? (
              <ul role="listbox" aria-label={t("config.examples")}>
                {examples.map((example) => (
                  <li key={example.id} role="presentation">
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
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
            <div className={totalErrors > 0 || hasParseErrors ? "has-errors" : ""}>
              <strong>{totalErrors}</strong>
              <span>{t("status.errors")}</span>
            </div>
          </div>
          <IssuesPanel
            issues={issues}
            counts={counts}
            filter={filter}
            scope={scope}
            issueQuery={issueQuery}
            hasParseErrors={hasParseErrors}
            onFilter={onIssueFilter}
            onScope={onIssueScope}
            onIssueQuery={onIssueQuery}
            onJump={onIssueJump}
            onCopy={onCopy}
          />
        </div>

        <div className="config-textarea-area">
          <div className="config-origin-row">
            <div className="config-origin" role="status">
              <strong>{origin === "example" ? t("config.origin.sample") : t("config.origin.session")}</strong>
              <span>
                {origin === "example" ? t("config.origin.sampleDescription") : t("config.origin.sessionDescription")}
              </span>
            </div>
            {graph.source.files.length > 1 ? (
              <label className="config-file-picker">
                <FileText size={13} aria-hidden="true" />
                <select
                  aria-label={t("config.files")}
                  defaultValue=""
                  onChange={(event) => {
                    const line = Number(event.target.value);
                    if (line > 0) onJumpLine(line);
                    event.target.value = "";
                  }}
                >
                  <option value="" disabled>
                    {t("config.files")} ({graph.source.files.length})
                  </option>
                  {graph.source.files.map((file) => (
                    <option key={`${file.path}-${file.startLine ?? 1}`} value={file.startLine ?? 1}>
                      {file.path} ({file.lines})
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
          {children}
        </div>
      </div>
      <PanelResizeHandle />
    </aside>
  );
}
