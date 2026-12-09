import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ReactFlowProvider } from "reactflow";
import { I18nProvider } from "../i18n/react";
import { useI18n } from "../i18n/useI18n";
import type { ConfigIssue, RouteStep } from "../engine";
import {
  buildMarkdownReport,
  buildMermaidDiagram,
  buildTopologyExport,
  downloadBlob,
  type ExportFormat
} from "../lib/export";
import { copyText, readTextFile } from "../lib/clipboard";
import { exportPng } from "../lib/png";
import { CodeEditor, type CodeEditorHandle } from "../components/CodeEditor";
import { ConfigPanel } from "../components/ConfigPanel";
import { DetailPanel } from "../components/DetailPanel";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { ExportDialog } from "../components/ExportDialog";
import { RequestBar } from "../components/RequestBar";
import { ShortcutsDialog } from "../components/ShortcutsDialog";
import { Toast } from "../components/Toast";
import { TopologyCanvas } from "../components/TopologyCanvas";
import { TopBar } from "../components/TopBar";
import { usePreferences } from "./preferences";
import { useTour } from "./useTour";
import { useWorkspace } from "./useWorkspace";
import { examples } from "../examples";

/**
 * The workspace shell: top bar, configuration panel, request bar above the
 * canvas, details panel, toast feedback, and export/shortcuts dialogs.
 */
export function AppRoot() {
  const preferences = usePreferences();
  const resetKey = useRef(0);
  const [, forceReset] = useState(0);

  return (
    <I18nProvider language={preferences.language}>
      <ErrorBoundary
        language={preferences.language}
        onReset={() => {
          resetKey.current += 1;
          forceReset((value) => value + 1);
        }}
      >
        <ReactFlowProvider>
          <Workspace key={resetKey.current} preferences={preferences} />
        </ReactFlowProvider>
      </ErrorBoundary>
    </I18nProvider>
  );
}

function Workspace({ preferences }: { preferences: ReturnType<typeof usePreferences> }) {
  const { t, language, message } = useI18n();
  const workspace = useWorkspace();
  const {
    state,
    dispatch,
    graph,
    trace,
    suggestions,
    issues,
    issueCounts,
    totalIssueCounts,
    debouncedQuery,
    updating
  } = workspace;
  const { theme, setTheme, language: preferredLanguage, setLanguage, tourDone, markTourDone } = preferences;
  const { start: startTour } = useTour(theme, markTourDone);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("json");
  const [includeDirectives, setIncludeDirectives] = useState(false);
  const [includeTrace, setIncludeTrace] = useState(true);
  const [redactExport, setRedactExport] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const requestInputRef = useRef<HTMLInputElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const tourStarted = useRef<boolean>(false);

  const hasParseErrors = graph.issues.some((issue) => issue.source === "parse");
  const hasSecretWarning = graph.issues.some((issue) => issue.messageKey === "secret.embeddedCredential");

  const activeHighlightTrace = useMemo(() => {
    if (!trace) return undefined;
    if (state.previewAlternativeIndex !== null && trace.alternatives[state.previewAlternativeIndex]) {
      return trace.alternatives[state.previewAlternativeIndex];
    }
    return trace;
  }, [state.previewAlternativeIndex, trace]);

  const highlight = useMemo(
    () => ({
      nodeIds: activeHighlightTrace?.nodeIds ?? [],
      edgeIds: [...(activeHighlightTrace?.edgeIds ?? []), ...(state.selection.edgeId ? [state.selection.edgeId] : [])],
      serverNodeId: activeHighlightTrace?.server?.nodeId,
      active: Boolean(activeHighlightTrace) || Boolean(state.selection.edgeId)
    }),
    [activeHighlightTrace, state.selection.edgeId]
  );

  useEffect(() => {
    // StrictMode runs mount/cleanup twice: the flag must reset with the timer,
    // or the second mount sees a "started" tour that never actually starts.
    if (tourStarted.current || tourDone) return;
    tourStarted.current = true;
    const timer = window.setTimeout(() => void startTour(), 400);
    return () => {
      window.clearTimeout(timer);
      tourStarted.current = false;
    };
    // The tour runs once per fresh visit, intentionally ignoring later dependency changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const sync = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      dispatch({ type: "status", status: t("app.fullscreenUnavailable") });
    }
  }, [dispatch, t]);

  const focusLine = useCallback(
    (line: number) => {
      if (state.leftCollapsed) {
        dispatch({ type: "panel/left", collapsed: false });
        window.setTimeout(() => editorRef.current?.focusLine(line), 60);
        return;
      }
      if (state.canvasFocused) {
        dispatch({ type: "panel/canvasFocus", focused: false });
        window.setTimeout(() => editorRef.current?.focusLine(line), 60);
        return;
      }
      editorRef.current?.focusLine(line);
    },
    [dispatch, state.canvasFocused, state.leftCollapsed]
  );

  const selectRelated = useCallback(
    (issue: ConfigIssue) => {
      const nodeId = issue.relatedNodeIds?.[0];
      const edgeId = issue.relatedEdgeIds?.[0];
      if (edgeId && !nodeId) dispatch({ type: "selection/edge", edgeId, issueId: issue.id });
      else if (nodeId) dispatch({ type: "selection/node", nodeId, issueId: issue.id });
      else dispatch({ type: "selection/issue", issueId: issue.id });
      focusLine(issue.loc.line);
    },
    [dispatch, focusLine]
  );

  const selectStep = useCallback(
    (step: RouteStep) => {
      const nodeId = step.nodeIds.at(-1);
      const edgeId = step.edgeIds.at(-1);
      if (edgeId && !nodeId) dispatch({ type: "selection/edge", edgeId });
      else dispatch({ type: "selection/node", nodeId });
      const source = step.sources[0];
      if (source) focusLine(source.line);
    },
    [dispatch, focusLine]
  );

  const copy = useCallback(
    async (text: string) => {
      const copied = await copyText(text);
      dispatch({ type: "status", status: copied ? t("issues.copied") : t("issues.copyFailed") });
    },
    [dispatch, t]
  );

  const onFile = useCallback(
    async (file: File) => {
      const result = await readTextFile(file);
      if (result.text === undefined) {
        dispatch({
          type: "status",
          status:
            result.error === "binary"
              ? t("config.binary", { name: file.name })
              : t("config.tooLarge", { name: file.name, limit: 20 })
        });
        return;
      }
      dispatch({ type: "config/load", config: result.text, origin: "session" });
      dispatch({ type: "status", status: t("config.loaded", { name: file.name }) });
    },
    [dispatch, t]
  );

  const doExportPng = useCallback(async () => {
    const viewport = canvasRef.current?.querySelector(".react-flow__viewport") as HTMLElement | null;
    if (!viewport) {
      dispatch({ type: "status", status: t("export.failed") });
      return;
    }
    try {
      await exportPng(viewport, theme === "dark" ? "#0b1020" : "#f7f8fb");
      dispatch({ type: "status", status: t("export.done", { name: "nginx-topology.png" }) });
    } catch {
      dispatch({ type: "status", status: t("export.failed") });
    }
  }, [dispatch, t, theme]);

  const doExportConfirm = useCallback(async () => {
    const opts = {
      includeDirectives,
      includeTrace,
      redact: redactExport,
      language,
      render: (value: { key: string; params?: Record<string, string | number> }) => message(value as never)
    };
    if (exportFormat === "png") {
      setExportOpen(false);
      await doExportPng();
      return;
    }
    if (exportFormat === "markdown") {
      const md = buildMarkdownReport(graph, trace, opts);
      downloadBlob("nginx-report.md", md, "text/markdown;charset=utf-8");
      setExportOpen(false);
      dispatch({ type: "status", status: t("export.done", { name: "nginx-report.md" }) });
      return;
    }
    if (exportFormat === "mermaid") {
      const mmd = buildMermaidDiagram(graph, { redact: redactExport });
      downloadBlob("nginx-topology.mmd", mmd, "text/plain;charset=utf-8");
      setExportOpen(false);
      dispatch({ type: "status", status: t("export.done", { name: "nginx-topology.mmd" }) });
      return;
    }
    const data = buildTopologyExport(graph, trace, opts);
    downloadBlob("nginx-topology.json", JSON.stringify(data, null, 2), "application/json");
    setExportOpen(false);
    dispatch({ type: "status", status: t("export.done", { name: "nginx-topology.json" }) });
  }, [
    dispatch,
    doExportPng,
    exportFormat,
    graph,
    includeDirectives,
    includeTrace,
    language,
    message,
    redactExport,
    t,
    trace
  ]);

  const handlePngButton = useCallback(() => {
    if (hasSecretWarning) {
      setExportFormat("png");
      setExportOpen(true);
    } else {
      void doExportPng();
    }
  }, [doExportPng, hasSecretWarning]);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.matches("input, textarea, select, [contenteditable='true']");
      if (event.key === "Escape") {
        if (exportOpen) {
          setExportOpen(false);
          return;
        }
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        dispatch({ type: "selection/clear" });
        if (typing) (target as HTMLElement).blur();
        return;
      }
      if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "/") {
        event.preventDefault();
        if (state.leftCollapsed) dispatch({ type: "panel/left", collapsed: false });
        searchRef.current?.focus();
      } else if (event.key.toLowerCase() === "r") {
        event.preventDefault();
        requestInputRef.current?.focus();
      } else if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        setFitTrigger((count) => count + 1);
      } else if (event.key === "[" || event.key === "]") {
        if (issues.length === 0) return;
        const direction = event.key === "]" ? 1 : -1;
        const current = state.selection.issueId
          ? issues.findIndex((issue) => issue.id === state.selection.issueId)
          : -1;
        const nextIndex =
          current === -1
            ? direction > 0
              ? 0
              : issues.length - 1
            : (current + direction + issues.length) % issues.length;
        const next = issues[nextIndex];
        if (next) selectRelated(next);
      } else if (event.key === "?") {
        event.preventDefault();
        setShortcutsOpen(true);
      }
    };
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, [dispatch, exportOpen, issues, selectRelated, shortcutsOpen, state.leftCollapsed, state.selection.issueId]);

  const canvasColumn = (
    <div className="canvas-column">
      <RequestBar
        request={state.request}
        requestText={state.requestText}
        requestInvalid={state.requestInvalid}
        suggestions={suggestions}
        live={state.live}
        inputRef={(element) => {
          requestInputRef.current = element;
        }}
        onText={(text) => dispatch({ type: "request/text", text })}
        onMethod={(method) => dispatch({ type: "request/method", method })}
        onHeaders={(headers) => dispatch({ type: "request/headers", headers })}
        onFilesystem={(filesystem) => dispatch({ type: "request/filesystem", filesystem })}
        onLive={(on) => dispatch({ type: "live/toggle", on })}
        onTouch={() => dispatch({ type: "request/touch" })}
        onFocusEditor={() => dispatch({ type: "status", status: "" })}
      />
      <div ref={canvasRef} className="canvas-holder">
        <TopologyCanvas
          graph={graph}
          query={debouncedQuery}
          layout={state.layout}
          selectedNodeId={state.selection.nodeId}
          selectedEdgeId={state.selection.edgeId}
          highlight={highlight}
          updating={updating}
          canvasFocused={state.canvasFocused}
          fitTrigger={fitTrigger}
          positions={state.positions}
          onSelectNode={(node) => dispatch({ type: "selection/node", nodeId: node.id })}
          onSelectEdge={(edgeId) => dispatch({ type: "selection/edge", edgeId })}
          onClearSelection={() => dispatch({ type: "selection/clear" })}
          onRotate={() => dispatch({ type: "layout/rotate" })}
          onFocus={(focused) => dispatch({ type: "panel/canvasFocus", focused })}
          onMove={({ id, x, y }) => dispatch({ type: "canvas/move", positions: { [id]: { x, y } } })}
          onLoadSample={() => dispatch({ type: "config/load", config: examples[0].config, origin: "example" })}
        />
      </div>
    </div>
  );

  return (
    <div
      className={`app-shell ${state.canvasFocused ? "canvas-focused" : ""} ${dragOver ? "drag-over" : ""}`}
      data-mobile-tab={state.mobileTab}
      onDragEnter={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          dragDepthRef.current += 1;
          setDragOver(true);
        }
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
        }
      }}
      onDragLeave={() => {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragOver(false);
      }}
      onDrop={(event) => {
        dragDepthRef.current = 0;
        setDragOver(false);
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        void onFile(event.dataTransfer.files[0]);
      }}
    >
      <TopBar
        graph={graph}
        theme={theme}
        fullscreen={fullscreen}
        onToggleTheme={() => setTheme(theme === "dark" ? "light" : "dark")}
        onToggleLanguage={() => setLanguage(preferredLanguage === "en" ? "zh" : "en")}
        onExportJson={() => {
          setExportFormat("json");
          setExportOpen(true);
        }}
        onExportPng={handlePngButton}
        onStartTour={() => void startTour()}
        onShowShortcuts={() => setShortcutsOpen(true)}
        onToggleFullscreen={() => void toggleFullscreen()}
        onShowNginxReport={() => {
          dispatch({ type: "panel/left", collapsed: false });
          dispatch({ type: "panel/canvasFocus", focused: false });
          dispatch({ type: "issue/scope", scope: "all" });
          dispatch({ type: "issue/filter", filter: "all" });
          dispatch({ type: "panel/mobileTab", tab: "config" });
        }}
      />
      <div className="mobile-tabs" role="tablist" aria-label={t("app.toolbar")}>
        {(
          [
            ["config", "app.tab.config"],
            ["canvas", "app.tab.canvas"],
            ["result", "app.tab.result"]
          ] as const
        ).map(([tab, labelKey]) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={state.mobileTab === tab}
            className={state.mobileTab === tab ? "is-active" : ""}
            onClick={() => dispatch({ type: "panel/mobileTab", tab })}
          >
            {t(labelKey)}
          </button>
        ))}
      </div>
      <div className="workspace">
        <ConfigPanel
          graph={graph}
          issues={issues}
          counts={issueCounts}
          totalErrors={totalIssueCounts.error}
          filter={state.issueFilter}
          scope={state.issueScope}
          query={state.query}
          issueQuery={state.issueQuery}
          collapsed={state.leftCollapsed}
          origin={state.configOrigin}
          hasParseErrors={hasParseErrors}
          onQuery={(query) => dispatch({ type: "query/set", query })}
          onIssueQuery={(query) => dispatch({ type: "issue/query", query })}
          onToggle={() => dispatch({ type: "panel/left", collapsed: !state.leftCollapsed })}
          onFile={(file) => void onFile(file)}
          onExample={(id) => {
            const example = examples.find((candidate) => candidate.id === id);
            if (example) dispatch({ type: "config/load", config: example.config, origin: "example" });
          }}
          onClear={() => dispatch({ type: "config/clear" })}
          onIssueFilter={(filter) => dispatch({ type: "issue/filter", filter })}
          onIssueScope={(scope) => dispatch({ type: "issue/scope", scope })}
          onIssueJump={selectRelated}
          onJumpLine={focusLine}
          onCopy={(text) => void copy(text)}
          searchRef={(element) => {
            searchRef.current = element;
          }}
        >
          <CodeEditor
            ref={editorRef}
            value={state.config}
            label={t("config.title")}
            issues={graph.issues}
            onChange={(config) => dispatch({ type: "config/set", config, origin: "session" })}
          />
        </ConfigPanel>
        {canvasColumn}
        <DetailPanel
          trace={trace}
          request={state.request}
          graph={graph}
          selection={state.selection}
          collapsed={state.rightCollapsed}
          previewAlternativeIndex={state.previewAlternativeIndex}
          onToggle={() => dispatch({ type: "panel/right", collapsed: !state.rightCollapsed })}
          onStep={selectStep}
          onJump={focusLine}
          onSelectIssue={selectRelated}
          onPreviewAlternative={(index) => dispatch({ type: "trace/previewAlternative", index })}
          onCopy={(text) => void copy(text)}
        />
      </div>
      <ExportDialog
        open={exportOpen}
        format={exportFormat}
        secretWarning={hasSecretWarning}
        includeDirectives={includeDirectives}
        includeTrace={includeTrace}
        redact={redactExport}
        onFormatChange={setExportFormat}
        onToggleDirectives={() => setIncludeDirectives((value) => !value)}
        onToggleTrace={() => setIncludeTrace((value) => !value)}
        onToggleRedact={() => setRedactExport((value) => !value)}
        onConfirm={() => void doExportConfirm()}
        onClose={() => setExportOpen(false)}
      />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <Toast message={state.status} onDismiss={() => dispatch({ type: "status", status: "" })} />
    </div>
  );
}
