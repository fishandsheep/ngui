import { ChevronDown, ChevronUp, X } from "lucide-react";
import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { ConfigIssue, IssueSeverity } from "../engine";
import { useOptionalI18n } from "../i18n/useI18n";

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  issues?: ConfigIssue[];
}

export interface CodeEditorHandle {
  focusLine: (line: number) => void;
  openFind: () => void;
}

const blockKeywords = new Set([
  "http",
  "server",
  "location",
  "upstream",
  "stream",
  "map",
  "events",
  "if",
  "types",
  "limit_except",
  "geo",
  "split_clients"
]);
const directiveKeywords = new Set([
  "listen",
  "server_name",
  "proxy_pass",
  "fastcgi_pass",
  "grpc_pass",
  "uwsgi_pass",
  "scgi_pass",
  "memcached_pass",
  "rewrite",
  "return",
  "try_files",
  "error_page",
  "include",
  "ssl_certificate",
  "ssl_certificate_key",
  "ssl_protocols",
  "proxy_set_header",
  "proxy_http_version",
  "add_header",
  "fastcgi_param",
  "root",
  "alias",
  "index",
  "autoindex",
  "resolver",
  "set",
  "allow",
  "deny",
  "internal",
  "keepalive",
  "merge_slashes"
]);

const highlightDurationMs = 1400;
const fallbackLineHeight = 20;
const SEVERITY_RANK: Record<IssueSeverity, number> = { error: 0, warning: 1, info: 2 };

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { value, onChange, label, issues = [] },
  ref
) {
  const editorId = useId();
  const i18n = useOptionalI18n();
  const t = i18n?.t;
  const effectiveLabel = label ?? t?.("config.title") ?? "Nginx configuration";
  const gutterRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const clearHighlightTimeoutRef = useRef<number | null>(null);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(0);

  const lineSeverity = useMemo(() => {
    const map = new Map<number, IssueSeverity>();
    for (const issue of issues) {
      const existing = map.get(issue.loc.line);
      if (!existing || SEVERITY_RANK[issue.severity] < SEVERITY_RANK[existing]) {
        map.set(issue.loc.line, issue.severity);
      }
    }
    return map;
  }, [issues]);

  const findMatches = useMemo(() => {
    if (!findOpen || !findQuery) return [];
    const needle = findQuery.toLowerCase();
    const lines = value.split("\n");
    const matches: { line: number; start: number; end: number }[] = [];
    let offset = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const lower = lines[i].toLowerCase();
      let pos = 0;
      while ((pos = lower.indexOf(needle, pos)) !== -1) {
        matches.push({ line: i + 1, start: offset + pos, end: offset + pos + needle.length });
        pos += Math.max(1, needle.length);
      }
      offset += lines[i].length + 1;
    }
    return matches;
  }, [findOpen, findQuery, value]);

  const highlighted = useMemo(() => highlightNginx(value, activeLine, lineSeverity), [activeLine, lineSeverity, value]);
  const lineNumbers = useMemo(
    () => buildLineNumbers(value, activeLine, lineSeverity),
    [activeLine, lineSeverity, value]
  );

  useEffect(() => {
    return () => {
      if (clearHighlightTimeoutRef.current !== null) window.clearTimeout(clearHighlightTimeoutRef.current);
    };
  }, []);

  const scrollToLine = useCallback(
    (line: number, selection?: { start: number; end: number }, focusTextarea = true) => {
      const textarea = textareaRef.current;
      const highlight = highlightRef.current;
      if (!textarea || !highlight || !Number.isFinite(line)) return;

      const offsets = selection ?? getLineOffsets(value, line);
      if (!offsets) return;

      if (focusTextarea) textarea.focus();
      textarea.setSelectionRange(offsets.start, offsets.end);

      const style = window.getComputedStyle(textarea);
      const lineHeight = resolveLineHeight(style);
      const paddingTop = Number.parseFloat(style.paddingTop) || 12;
      const targetScrollTop = Math.max(
        0,
        paddingTop + (line - 1) * lineHeight - Math.max(0, textarea.clientHeight / 2 - lineHeight)
      );
      textarea.scrollTop = targetScrollTop;
      if (gutterRef.current) gutterRef.current.scrollTop = targetScrollTop;
      highlight.scrollTop = targetScrollTop;
      highlight.scrollLeft = textarea.scrollLeft;

      setActiveLine(line);
      if (clearHighlightTimeoutRef.current !== null) window.clearTimeout(clearHighlightTimeoutRef.current);
      clearHighlightTimeoutRef.current = window.setTimeout(() => {
        setActiveLine((current) => (current === line ? null : current));
      }, highlightDurationMs);
    },
    [value]
  );

  const openFind = useCallback(() => {
    setFindOpen(true);
    window.setTimeout(() => findInputRef.current?.focus(), 0);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      focusLine(line: number) {
        scrollToLine(line, undefined, true);
      },
      openFind
    }),
    [openFind, scrollToLine]
  );

  const jumpToMatch = useCallback(
    (nextIdx: number) => {
      if (findMatches.length === 0) return;
      const wrapped = ((nextIdx % findMatches.length) + findMatches.length) % findMatches.length;
      setFindIndex(wrapped);
      const match = findMatches[wrapped];
      scrollToLine(match.line, { start: match.start, end: match.end }, false);
    },
    [findMatches, scrollToLine]
  );

  return (
    <div className={`code-editor ${findOpen ? "code-editor--finding" : ""}`}>
      {findOpen ? (
        <div className="code-find" role="search">
          <input
            ref={findInputRef}
            type="search"
            value={findQuery}
            placeholder={t?.("config.findPlaceholder") ?? "Find in config..."}
            aria-label={t?.("config.findPlaceholder") ?? "Find in config..."}
            onChange={(event) => {
              setFindQuery(event.target.value);
              setFindIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                jumpToMatch(event.shiftKey ? findIndex - 1 : findIndex + 1);
              } else if (event.key === "Escape") {
                event.stopPropagation();
                setFindOpen(false);
                textareaRef.current?.focus();
              }
            }}
          />
          <span className="code-find__count" aria-live="polite">
            {findQuery
              ? findMatches.length > 0
                ? (t?.("config.findCount", {
                    current: (findIndex % findMatches.length) + 1,
                    total: findMatches.length
                  }) ?? `${(findIndex % findMatches.length) + 1} / ${findMatches.length}`)
                : (t?.("config.findNone") ?? "0 matches")
              : ""}
          </span>
          <button
            type="button"
            aria-label={t?.("config.findPrev") ?? "Previous match"}
            title={t?.("config.findPrev") ?? "Previous match"}
            disabled={findMatches.length === 0}
            onClick={() => jumpToMatch(findIndex - 1)}
          >
            <ChevronUp size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={t?.("config.findNext") ?? "Next match"}
            title={t?.("config.findNext") ?? "Next match"}
            disabled={findMatches.length === 0}
            onClick={() => jumpToMatch(findIndex + 1)}
          >
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={t?.("config.findClose") ?? "Close find"}
            title={t?.("config.findClose") ?? "Close find"}
            onClick={() => {
              setFindOpen(false);
              textareaRef.current?.focus();
            }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <label className="sr-only" htmlFor={editorId}>
        {effectiveLabel}
      </label>
      <div className="code-editor__body">
        <div ref={gutterRef} className="code-gutter" aria-hidden="true">
          <div dangerouslySetInnerHTML={{ __html: lineNumbers }} />
        </div>
        <pre ref={highlightRef} className="code-highlight" aria-hidden="true">
          <code dangerouslySetInnerHTML={{ __html: highlighted }} />
        </pre>
        <textarea
          id={editorId}
          ref={textareaRef}
          aria-label={effectiveLabel}
          spellCheck={false}
          wrap="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
              event.preventDefault();
              openFind();
            }
          }}
          onScroll={(event) => {
            if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
            if (!highlightRef.current) return;
            highlightRef.current.scrollTop = event.currentTarget.scrollTop;
            highlightRef.current.scrollLeft = event.currentTarget.scrollLeft;
          }}
        />
      </div>
    </div>
  );
});

/** Finds the index of an nginx `#` comment, ignoring `#` inside quotes or mid-word. */
function findCommentStart(line: string): number {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\" && i + 1 < line.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (i === 0 || /\s/.test(line[i - 1])) quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /[\s;{}]/.test(line[i - 1]))) {
      return i;
    }
  }
  return -1;
}

function highlightNginx(input: string, activeLine: number | null, lineSeverity: Map<number, IssueSeverity>) {
  return input
    .split("\n")
    .map((line, index) => {
      const commentIndex = findCommentStart(line);
      const code = commentIndex >= 0 ? line.slice(0, commentIndex) : line;
      const comment = commentIndex >= 0 ? line.slice(commentIndex) : "";
      const highlightedLine = `${highlightCode(code)}${comment ? `<span class="tok-comment">${escapeHtml(comment)}</span>` : ""}`;
      const lineNumber = index + 1;
      const severity = lineSeverity.get(lineNumber);
      const sevClass = severity === "error" || severity === "warning" ? ` code-line--${severity}` : "";
      const activeClass = lineNumber === activeLine ? " code-line-active" : "";
      return `<span class="code-line${sevClass}${activeClass}" data-line="${lineNumber}">${highlightedLine || "&nbsp;"}</span>`;
    })
    .join("");
}

function buildLineNumbers(input: string, activeLine: number | null, lineSeverity: Map<number, IssueSeverity>) {
  return input
    .split("\n")
    .map((_, index) => {
      const lineNumber = index + 1;
      const severity = lineSeverity.get(lineNumber);
      const sevClass = severity === "error" || severity === "warning" ? ` code-gutter-line--${severity}` : "";
      const activeClass = lineNumber === activeLine ? " code-gutter-line-active" : "";
      return `<span class="code-gutter-line${sevClass}${activeClass}" data-line="${lineNumber}">${lineNumber}</span>`;
    })
    .join("");
}

function highlightCode(input: string) {
  // nginx splits tokens on whitespace, `{`, `}`, `;` — quotes make one token.
  const tokenPattern =
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:https?|grpcs?):\/\/[^\s;{}]+|unix:[^\s;{}]+|\$(?:\{[a-zA-Z0-9_]+\}|[a-zA-Z0-9_]+)|[{};])/g;
  let result = "";
  let cursor = 0;
  for (const match of input.matchAll(tokenPattern)) {
    const token = match[0];
    const index = match.index ?? 0;
    result += highlightWords(input.slice(cursor, index));
    result += renderToken(token);
    cursor = index + token.length;
  }
  result += highlightWords(input.slice(cursor));
  return result;
}

/** Escapes all raw HTML while highlighting block and directive keywords safely. */
function highlightWords(input: string) {
  let result = "";
  let cursor = 0;
  const wordPattern = /[a-zA-Z_]\w*/g;
  for (const match of input.matchAll(wordPattern)) {
    const word = match[0];
    const index = match.index ?? 0;
    result += escapeHtml(input.slice(cursor, index));
    result += renderWord(word);
    cursor = index + word.length;
  }
  result += escapeHtml(input.slice(cursor));
  return result;
}

function renderWord(word: string) {
  if (blockKeywords.has(word)) return `<span class="tok-block">${word}</span>`;
  if (directiveKeywords.has(word)) return `<span class="tok-directive">${word}</span>`;
  return word;
}

function renderToken(token: string) {
  const escaped = escapeHtml(token);
  if (token.startsWith("$")) return `<span class="tok-variable">${escaped}</span>`;
  if (/^(https?:\/\/|grpcs?:\/\/|unix:)/.test(token) || /^["']/.test(token))
    return `<span class="tok-target">${escaped}</span>`;
  if (/^[{};]$/.test(token)) return `<span class="tok-punct">${escaped}</span>`;
  return escaped;
}

function escapeHtml(input: string) {
  return input.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function getLineOffsets(value: string, line: number) {
  if (line < 1) return null;
  const lines = value.split("\n");
  if (line > lines.length) return null;

  let start = 0;
  for (let index = 1; index < line; index += 1) {
    start += lines[index - 1].length + 1;
  }

  return { start, end: start + lines[line - 1].length };
}

function resolveLineHeight(style: CSSStyleDeclaration) {
  const lineHeight = Number.parseFloat(style.lineHeight);
  if (Number.isFinite(lineHeight) && style.lineHeight.endsWith("px")) return lineHeight;
  const fontSize = Number.parseFloat(style.fontSize);
  if (Number.isFinite(lineHeight) && Number.isFinite(fontSize)) return lineHeight * fontSize;
  return fallbackLineHeight;
}
