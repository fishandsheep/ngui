import { Compass, Download, FileJson, Github, Keyboard, Languages, Maximize, Minimize, Moon, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "../i18n/useI18n";
import type { Theme } from "../app/preferences";
import type { TopologyGraph } from "../engine";

interface TopBarProps {
  graph: TopologyGraph;
  theme: Theme;
  fullscreen: boolean;
  onToggleTheme: () => void;
  onToggleLanguage: () => void;
  onExportJson: () => void;
  onExportPng: () => void;
  onStartTour: () => void;
  onShowShortcuts: () => void;
  onToggleFullscreen: () => void;
  onShowNginxReport: () => void;
  children?: ReactNode;
}

export function TopBar({
  graph,
  theme,
  fullscreen,
  onToggleTheme,
  onToggleLanguage,
  onExportJson,
  onExportPng,
  onStartTour,
  onShowShortcuts,
  onToggleFullscreen,
  onShowNginxReport,
  children
}: TopBarProps) {
  const { t } = useI18n();
  const nginx = graph.source.nginx;
  const chip = nginx.status === "passed" ? "passed" : nginx.status === "failed" ? "failed" : "unknown";
  const chipLabel =
    nginx.status === "passed"
      ? t("nginx.passed")
      : nginx.status === "failed"
        ? t("nginx.failed")
        : t("nginx.notIncluded");

  return (
    <header className="topbar">
      <div className="brand">
        <h1 className="brand__title">{t("app.name")}</h1>
        <button
          type="button"
          className={`nginx-chip nginx-chip--${chip}`}
          title={chipLabel}
          aria-label={`${chipLabel}. ${t("nginx.viewReport")}`}
          onClick={onShowNginxReport}
        >
          <span aria-hidden="true">{nginx.status === "passed" ? "✓" : nginx.status === "failed" ? "✕" : "·"}</span>
          {chipLabel}
        </button>
        {graph.source.truncated ? <span className="nginx-chip nginx-chip--failed">{t("nginx.truncated")}</span> : null}
      </div>
      <div className="topbar-stats" aria-hidden="true">
        <span>
          {graph.nodes.length} {t("status.nodes")}
        </span>
        <span>
          {graph.edges.length} {t("status.edges")}
        </span>
        {graph.source.files.length > 0 ? (
          <span>
            {graph.source.files.length} {t("status.files")}
          </span>
        ) : null}
        <span className={graph.issues.some((issue) => issue.severity === "error") ? "has-errors" : ""}>
          {graph.issues.length} {t("status.issues")}
        </span>
      </div>
      <nav className="menu" aria-label={t("app.toolbar")}>
        {children}
        <button
          type="button"
          aria-label={t("app.switchLanguage")}
          title={t("app.switchLanguage")}
          onClick={onToggleLanguage}
        >
          <Languages size={16} aria-hidden="true" />
          <span>{t("app.languageButton")}</span>
        </button>
        <button
          type="button"
          aria-label={theme === "dark" ? t("app.lightTheme") : t("app.darkTheme")}
          aria-pressed={theme === "light"}
          title={theme === "dark" ? t("app.lightTheme") : t("app.darkTheme")}
          onClick={onToggleTheme}
        >
          {theme === "dark" ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
          <span className="menu-action-label">
            {theme === "dark" ? t("app.lightThemeShort") : t("app.darkThemeShort")}
          </span>
        </button>
        <button type="button" aria-label={t("export.json")} title={t("export.json")} onClick={onExportJson}>
          <FileJson size={16} aria-hidden="true" />
          <span className="menu-action-label">{t("export.jsonShort")}</span>
        </button>
        <button type="button" aria-label={t("export.png")} title={t("export.png")} onClick={onExportPng}>
          <Download size={16} aria-hidden="true" />
          <span className="menu-action-label">{t("export.pngShort")}</span>
        </button>
        <button
          type="button"
          className="tour-button"
          aria-label={t("app.tour")}
          title={t("app.tour")}
          onClick={onStartTour}
        >
          <Compass size={16} aria-hidden="true" />
          <span className="menu-action-label">{t("app.tourShort")}</span>
        </button>
        <button
          type="button"
          aria-label={t("app.shortcutsButton")}
          title={t("app.shortcutsButton")}
          onClick={onShowShortcuts}
        >
          <Keyboard size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={fullscreen ? t("app.exitFullscreen") : t("app.fullscreen")}
          aria-pressed={fullscreen}
          title={fullscreen ? t("app.exitFullscreen") : t("app.fullscreen")}
          onClick={onToggleFullscreen}
        >
          {fullscreen ? <Minimize size={16} aria-hidden="true" /> : <Maximize size={16} aria-hidden="true" />}
        </button>
        <a
          href="https://github.com/fishandsheep/ngui"
          target="_blank"
          rel="noopener noreferrer"
          className="menu-link"
          aria-label="GitHub"
          title="GitHub"
        >
          <Github size={16} aria-hidden="true" />
        </a>
      </nav>
    </header>
  );
}
