import { Pause, Play, Plus, Route, SlidersHorizontal, X } from "lucide-react";
import { useId, useState } from "react";
import { useI18n } from "../i18n/useI18n";
import { formatRequestUrl, parseRequestUrl, type FilesystemAssumption, type RouteRequest } from "../engine";
import type { MessageKey } from "../i18n/types";
import { formatRequest } from "../app/state";
import { MessageText } from "../lib/format";

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

interface RequestBarProps {
  request: RouteRequest;
  requestText: string;
  requestInvalid: MessageKey | "";
  suggestions: RouteRequest[];
  live: boolean;
  inputRef?: (element: HTMLInputElement | null) => void;
  onText: (text: string) => void;
  onMethod: (method: string) => void;
  onHeaders: (headers: Record<string, string>) => void;
  onFilesystem: (mode: FilesystemAssumption) => void;
  onLive: (on: boolean) => void;
  onTouch: () => void;
  onFocusEditor: () => void;
}

/**
 * The command line of the workspace: paste any request — a full URL,
 * `host:port/path`, or a bare path — optionally tweak HTTP method, request
 * headers, or filesystem assumptions, and trace it live.
 */
export function RequestBar({
  request,
  requestText,
  requestInvalid,
  suggestions,
  live,
  inputRef,
  onText,
  onMethod,
  onHeaders,
  onFilesystem,
  onLive,
  onTouch,
  onFocusEditor
}: RequestBarProps) {
  const { t } = useI18n();
  const [focused, setFocused] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [draftHeaderName, setDraftHeaderName] = useState("");
  const [draftHeaderValue, setDraftHeaderValue] = useState("");
  const suggestionListId = useId();
  const hintId = useId();

  const parsed = parseRequestUrl(requestText);
  const notes = focused && parsed.notes.length > 0 ? parsed.notes : [];
  const headerEntries = Object.entries(request.headers);
  const fsMode: FilesystemAssumption = request.assumptions?.filesystem ?? "auto";
  const activeOptionCount = headerEntries.length + (fsMode !== "auto" ? 1 : 0);

  const apply = (text: string) => {
    onText(text);
    onTouch();
  };

  const addHeader = (rawName: string, rawValue: string) => {
    const normalized = rawName.trim().toLowerCase().replace(/-/g, "_");
    if (!normalized) return;
    onHeaders({ ...request.headers, [normalized]: rawValue.trim() });
  };

  const removeHeader = (key: string) => {
    const next = { ...request.headers };
    delete next[key];
    onHeaders(next);
  };

  return (
    <section className="request-bar-wrap" aria-label={t("request.label")}>
      <div className="request-bar">
        <span className="request-bar__icon" aria-hidden="true">
          <Route size={16} />
        </span>
        <select
          className="request-bar__method"
          aria-label={t("request.method")}
          value={request.method}
          onChange={(event) => onMethod(event.target.value)}
        >
          {HTTP_METHODS.map((method) => (
            <option key={method} value={method}>
              {method}
            </option>
          ))}
        </select>
        <input
          ref={inputRef}
          className="request-bar__input"
          type="text"
          list={suggestionListId}
          value={requestText}
          spellCheck={false}
          autoComplete="off"
          aria-label={t("request.label")}
          aria-invalid={Boolean(requestInvalid)}
          aria-describedby={requestInvalid || notes.length > 0 ? hintId : undefined}
          placeholder={t("request.placeholder")}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(event) => apply(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              (event.target as HTMLInputElement).blur();
              onFocusEditor();
            }
          }}
        />
        <datalist id={suggestionListId}>
          {suggestions.map((suggestion) => (
            <option key={formatRequest(suggestion)} value={formatRequestUrl(suggestion)}>
              {`${suggestion.host || "*"}:${suggestion.port} ${suggestion.path}`}
            </option>
          ))}
        </datalist>
        <span className="request-bar__preview" aria-hidden="true">
          {requestText.trim() ? (
            <>
              {request.host ? t("request.host", { host: request.host }) : ""}
              {request.port ? ` · ${t("request.port", { port: request.port })}` : ""}
            </>
          ) : null}
        </span>
        <button
          type="button"
          className={`request-options-toggle ${optionsOpen || activeOptionCount > 0 ? "is-active" : ""}`}
          aria-label={t("request.options")}
          aria-expanded={optionsOpen}
          title={t("request.options")}
          onClick={() => setOptionsOpen((open) => !open)}
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          <span className="request-options-toggle__label">{t("request.optionsShort")}</span>
          {activeOptionCount > 0 ? <span className="request-options-toggle__badge">{activeOptionCount}</span> : null}
        </button>
        <button
          type="button"
          className={`request-live ${live ? "is-live" : ""}`}
          aria-label={live ? t("request.liveOn") : t("request.liveOff")}
          aria-pressed={live}
          title={live ? t("request.liveOn") : t("request.liveOff")}
          onClick={() => onLive(!live)}
        >
          {live ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
          <span>{t("request.liveShort")}</span>
        </button>
        {requestInvalid || notes.length > 0 ? (
          <div
            id={hintId}
            className={`request-hint ${requestInvalid ? "is-invalid" : ""}`}
            role={requestInvalid ? "alert" : "status"}
          >
            {requestInvalid ? (
              t("request.invalid", { reason: t(requestInvalid) })
            ) : (
              <MessageText text={notes.map((note) => t(note.key, note.params)).join(" · ")} />
            )}
          </div>
        ) : null}
      </div>

      {optionsOpen ? (
        <div className="request-drawer">
          <div className="request-drawer__section">
            <div className="request-drawer__header">
              <strong>{t("request.headersTitle")}</strong>
              <div className="request-drawer__presets">
                <button
                  type="button"
                  onClick={() => onHeaders({ ...request.headers, upgrade: "websocket", connection: "Upgrade" })}
                >
                  {t("request.presetWebsocket")}
                </button>
                <button type="button" onClick={() => onHeaders({ ...request.headers, x_forwarded_proto: "https" })}>
                  {t("request.presetForwarded")}
                </button>
                <button type="button" onClick={() => onHeaders({ ...request.headers, authorization: "Bearer demo" })}>
                  {t("request.presetAuth")}
                </button>
              </div>
            </div>
            {headerEntries.length > 0 ? (
              <ul className="request-headers-list">
                {headerEntries.map(([key, value]) => (
                  <li key={key}>
                    <code>
                      {formatHeaderName(key)}: {value}
                    </code>
                    <button
                      type="button"
                      aria-label={t("request.removeHeader", { name: formatHeaderName(key) })}
                      onClick={() => removeHeader(key)}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <form
              className="request-header-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!draftHeaderName.trim()) return;
                addHeader(draftHeaderName, draftHeaderValue);
                setDraftHeaderName("");
                setDraftHeaderValue("");
              }}
            >
              <input
                type="text"
                value={draftHeaderName}
                placeholder={t("request.headerName")}
                aria-label={t("request.headerName")}
                onChange={(event) => setDraftHeaderName(event.target.value)}
              />
              <input
                type="text"
                value={draftHeaderValue}
                placeholder={t("request.headerValue")}
                aria-label={t("request.headerValue")}
                onChange={(event) => setDraftHeaderValue(event.target.value)}
              />
              <button type="submit" aria-label={t("request.addHeader")} title={t("request.addHeader")}>
                <Plus size={14} aria-hidden="true" />
              </button>
            </form>
          </div>

          <div className="request-drawer__section">
            <strong>{t("request.filesystemTitle")}</strong>
            <div className="request-fs-group" role="radiogroup" aria-label={t("request.filesystemTitle")}>
              {(
                [
                  ["auto", "request.fsAuto"],
                  ["exists", "request.fsExists"],
                  ["missing", "request.fsMissing"]
                ] as const
              ).map(([mode, labelKey]) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={fsMode === mode}
                  className={fsMode === mode ? "is-active" : ""}
                  onClick={() => onFilesystem(mode)}
                >
                  {t(labelKey)}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function formatHeaderName(key: string) {
  return key
    .split("_")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
    .join("-");
}
