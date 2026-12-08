import { Pause, Play, Route } from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "../i18n/react";
import { formatRequestUrl, mergeRequest, parseRequestUrl, type RouteRequest } from "../engine";
import type { MessageKey } from "../i18n/types";
import { formatRequest } from "../app/state";
import { MessageText } from "../lib/format";

interface RequestBarProps {
  request: RouteRequest;
  requestText: string;
  requestInvalid: MessageKey | "";
  suggestions: RouteRequest[];
  live: boolean;
  inputRef?: (element: HTMLInputElement | null) => void;
  onText: (text: string) => void;
  onLive: (on: boolean) => void;
  onTouch: () => void;
  onFocusEditor: () => void;
}

/**
 * The command line of the workspace: paste any request — a full URL,
 * `host:port/path`, or a bare path — and the workspace traces it live.
 */
export function RequestBar({
  request,
  requestText,
  requestInvalid,
  suggestions,
  live,
  inputRef,
  onText,
  onLive,
  onTouch,
  onFocusEditor
}: RequestBarProps) {
  const { t } = useI18n();
  const [focused, setFocused] = useState(false);
  const suggestionListId = useMemo(() => `request-suggestions-${Math.random().toString(36).slice(2, 8)}`, []);

  const parsed = parseRequestUrl(requestText);
  const notes = focused && parsed.notes.length > 0 ? parsed.notes : [];

  const apply = (text: string) => {
    onText(text);
    onTouch();
  };

  return (
    <section className="request-bar" aria-label={t("request.label")}>
      <span className="request-bar__icon" aria-hidden="true">
        <Route size={16} />
      </span>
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
        aria-describedby={requestInvalid || notes.length > 0 ? "request-hint" : undefined}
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
            {t("request.suggestions")}
          </option>
        ))}
      </datalist>
      <span className="request-bar__preview" aria-hidden="true">
        {request.host ? `${t("request.host", { host: request.host })}` : ""}
        {request.port ? ` · ${t("request.port", { port: request.port })}` : ""}
      </span>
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
          id="request-hint"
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
    </section>
  );
}

/** Builds the request object for an edited URL, merged with what came before. */
export function requestFromText(previous: RouteRequest, text: string): RouteRequest | undefined {
  const result = parseRequestUrl(text);
  if (!result.request) return undefined;
  return mergeRequest(previous, result.request);
}
