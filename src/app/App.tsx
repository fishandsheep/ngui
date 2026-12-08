import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ReactFlowProvider } from "reactflow";
import { useI18n, I18nProvider } from "../i18n/react";
import type { ConfigIssue, RouteStep } from "../engine";
import { buildTopologyExport, type TopologyExport } from "../lib/export";
import { copyText, readTextFile } from "../lib/clipboard";
import { exportPng } from "../lib/png";
import { CodeEditor, type CodeEditorHandle } from "../components/CodeEditor";
import { ConfigPanel } from "../components/ConfigPanel";
import { DetailPanel } from "../components/DetailPanel";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { ExportDialog } from "../components/ExportDialog";
import { RequestBar } from "../components/RequestBar";
import { TopologyCanvas } from "../components/TopologyCanvas";
import { TopBar } from "../components/TopBar";
import { usePreferences } from "./preferences";
import { useTour } from "./useTour";
import { useWorkspace } from "./useWorkspace";
import { examples } from "../examples";

/**
 * The workspace shell: top bar, configuration panel, request bar above the
 * canvas, and the details panel. Everything user-facing reads its strings
 * from the i18n layer.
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
  const { state, dispatch, graph, trace, suggestions, issues, issueCounts, updating } = workspace;
  const { theme, setTheme, language: preferredLanguage, setLanguage, tourDone, markTourDone } = preferences;
  const { start: startTour } = useTour(theme, markTourDone);

  const [exportOpen, setExportOpen] = useState(false);
  const [includeDirectives, setIncludeDirectives] = useState(false);
  const [includeTrace, setIncludeTrace] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const requestInputRef = useRef<HTMLInputElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const tourStarted = useRef<boolean>(false);

  const hasParseErrors = graph.issues.some((issue) => issue.source === "parse");
  const highlight = useMemo(
    () => ({
      nodeIds: trace?.nodeIds ?? [],
      edgeIds: [...(trace?.edgeIds ?? []), ...(state.selection.edgeId ? [state.selection.edgeId] : [])],
      active: Boolean(trace) || Boolean(state.selection.edgeId)
    }),
    [trace, state.selection.edgeId]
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

  const focusLine = useCallback((line: number) => {
    editorRef.current?.focusLine(line);
  }, []);

  const selectRelated = useCallback(
    (issue: ConfigIssue) => {
      const nodeId = issue.relatedNodeIds?.[0];
      const edgeId = issue.relatedEdgeIds?.[0];
      if (edgeId && !nodeId) dispatch({ type: "selection/edge", edgeId });
      else dispatch({ type: "selection/node", nodeId });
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
      dispatch({ type: "config/set", config: result.text, origin: "session" });
      dispatch({ type: "status", status: t("config.loaded", { name: file.name }) });
    },
    [dispatch, t]
  );

  const doExportJson = useCallback(() => {
    const data: TopologyExport = buildTopologyExport(graph, trace, {
      includeDirectives,
      includeTrace,
      language,
      render: (value) => message(value as never)
    });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "nginx-topology.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    setExportOpen(false);
    dispatch({ type: "status", status: t("export.done", { name: "nginx-topology.json" }) });
  }, [graph, trace, includeDirectives, includeTrace, language, message, dispatch, t]);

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

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.matches("input, textarea, select, [contenteditable='true']");
      if (event.key === "Escape") {
        dispatch({ type: "selection/clear" });
        if (typing) (target as HTMLElement).blur();
        return;
      }
      if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "/") {
        event.preventDefault();
        searchRef.current?.focus();
      } else if (event.key.toLowerCase() === "r") {
        event.preventDefault();
        requestInputRef.current?.focus();
      } else if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        canvasRef.current?.dispatchEvent(new CustomEvent("ngui-fit"));
      } else if (event.key === "[" || event.key === "]") {
        const direction = event.key === "]" ? 1 : -1;
        const current = issues.findIndex(
          (issue) => state.selection.nodeId && issue.relatedNodeIds?.includes(state.selection.nodeId)
        );
        const next = issues[(current + direction + issues.length) % issues.length];
        if (next) selectRelated(next);
      } else if (event.key === "?") {
        dispatch({ type: "status", status: t("app.shortcuts") });
      }
    };
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, [dispatch, issues, selectRelated, state.selection.nodeId, t]);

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
        onLive={(on) => dispatch({ type: "live/toggle", on })}
        onTouch={() => dispatch({ type: "request/touch" })}
        onFocusEditor={() => dispatch({ type: "status", status: "" })}
      />
      <div ref={canvasRef} className="canvas-holder">
        <TopologyCanvas
          graph={graph}
          query={state.query}
          layout={state.layout}
          selectedNodeId={state.selection.nodeId}
          selectedEdgeId={state.selection.edgeId}
          highlight={highlight}
          updating={updating}
          canvasFocused={state.canvasFocused}
          positions={state.positions}
          onSelectNode={(node) => dispatch({ type: "selection/node", nodeId: node.id })}
          onSelectEdge={(edgeId) => dispatch({ type: "selection/edge", edgeId })}
          onClearSelection={() => dispatch({ type: "selection/clear" })}
          onRotate={() => dispatch({ type: "layout/rotate" })}
          onFocus={(focused) => dispatch({ type: "panel/canvasFocus", focused })}
          onMove={({ id, x, y }) => dispatch({ type: "canvas/move", positions: { [id]: { x, y } } })}
        />
      </div>
    </div>
  );

  return (
    <div
      className={`app-shell ${state.canvasFocused ? "canvas-focused" : ""} ${dragOver ? "drag-over" : ""}`}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        setDragOver(false);
        void onFile(event.dataTransfer.files[0]);
      }}
    >
      <TopBar
        graph={graph}
        theme={theme}
        fullscreen={fullscreen}
        onToggleTheme={() => setTheme(theme === "dark" ? "light" : "dark")}
        onToggleLanguage={() => setLanguage(preferredLanguage === "en" ? "zh" : "en")}
        onExportJson={() => setExportOpen(true)}
        onExportPng={() => void doExportPng()}
        onStartTour={() => void startTour()}
        onToggleFullscreen={() => void toggleFullscreen()}
        onShowNginxReport={() => dispatch({ type: "issue/filter", filter: "all" })}
      />
      <div className="workspace">
        <ConfigPanel
          graph={graph}
          issues={issues}
          counts={issueCounts}
          filter={state.issueFilter}
          scope={state.issueScope}
          query={state.query}
          collapsed={state.leftCollapsed}
          origin={state.configOrigin}
          hasParseErrors={hasParseErrors}
          onQuery={(query) => dispatch({ type: "query/set", query })}
          onToggle={() => dispatch({ type: "panel/left", collapsed: !state.leftCollapsed })}
          onFile={(file) => void onFile(file)}
          onExample={(id) => {
            const example = examples.find((candidate) => candidate.id === id);
            if (example) dispatch({ type: "config/set", config: example.config, origin: "example" });
          }}
          onClear={() => dispatch({ type: "config/clear" })}
          onIssueFilter={(filter) => dispatch({ type: "issue/filter", filter })}
          onIssueScope={(scope) => dispatch({ type: "issue/scope", scope })}
          onIssueJump={selectRelated}
          onCopy={(text) => void copy(text)}
          searchRef={(element) => {
            searchRef.current = element;
          }}
        >
          <CodeEditor
            ref={editorRef}
            value={state.config}
            label={t("config.title")}
            onChange={(config) => dispatch({ type: "config/set", config, origin: "session" })}
          />
        </ConfigPanel>
        {canvasColumn}
        <DetailPanel
          trace={trace}
          graph={graph}
          selection={state.selection}
          onStep={selectStep}
          onJump={focusLine}
          onCopy={(text) => void copy(text)}
        />
      </div>
      <ExportDialog
        open={exportOpen}
        secretWarning={graph.issues.some((issue) => issue.messageKey === "secret.embeddedCredential")}
        includeDirectives={includeDirectives}
        includeTrace={includeTrace}
        onToggleDirectives={() => setIncludeDirectives((value) => !value)}
        onToggleTrace={() => setIncludeTrace((value) => !value)}
        onConfirm={doExportJson}
        onClose={() => setExportOpen(false)}
      />
      <div className="sr-only" role="status" aria-live="polite">
        {state.status}
      </div>
    </div>
  );
}
