# Changelog

## [Unreleased] - 0.2.0-beta.1

### Added

- Traces and security warnings account for `add_header_inherit` on Nginx 1.29.3 and later.

- **Request-phase tracing engine.** A new pure, DOM-free engine under `src/engine/` replaces the shallow routing simulation: nginx-framing AST parsing (`nginx -T` file markers and multi-file `include` resolution preserved), braced `${var}` tokenization/interpolation, PCRE→JS regex translation that honestly marks possessive quantifiers, atomic groups, and scoped inline flags as unknown instead of approximating them, and a phase-by-phase trace with evidence-cited steps, confidence, interactive filesystem assumptions, alternative outcomes, and explicit limitations. Key semantics (dual-stack IPv4/IPv6 listeners, server-name precedence, location matching with captures and `^~`, `try_files` precontent phase before `*_pass`, `proxy_pass` URI replacement, `error_page` bare `=` status adoption, standalone `allow`/`deny`, `limit_except` `GET`→`HEAD`, URI change caps, 8 KiB request-line rejection) were verified against the nginx 1.27 source.
- **Request bar & inspector.** The host/path/scheme/port form is replaced by one input that accepts a full URL, `host:port/path`, or a bare path, paired with an HTTP method selector, expandable custom headers drawer (with WebSocket/`X-Forwarded-Proto`/`Authorization` presets), and interactive filesystem assumption toggles (`auto`/`exists`/`missing`). Live tracing stays active while editing without overwriting user-entered URLs. The Details panel shows protocol/balancing/WebSocket badges, effective `proxy_set_header` directives, effective `add_header` response headers (including inherited headers dropped by inner overrides and status-dependent omission when `always` is absent), static/redirect/body cards, clickable alternative branch previews, node source directives, and one-click `curl` copy.
- **60+ checks including Gixy-class security rules.** Parse errors, nginx diagnostics, semantic checks, and security checks (CRLF / HTTP response splitting, SSRF via client-controlled `proxy_pass`, `Host` spoofing via `$http_host`, `alias` traversal, `add_header` & `proxy_set_header` inheritance overrides, insecure CORS origin regex & credentials combinations, `valid_referers none`, `autoindex on`, deprecated `listen ... http2`, `allow` without `deny all`, location `if` hazards, `merge_slashes off`, `keepalive` without HTTP/1.1, embedded credentials) appear in one searchable (across localized messages, suggestions, codes, and filenames), scope-aware list wired to editor gutter markers, source lines, and canvas highlights.
- **No-network Content-Security-Policy** shipped in the production build (`default-src 'none'`, `connect-src 'none'`, scripts and workers `'self'`), making the browser-local promise mechanical: a compromised dependency cannot exfiltrate configuration text. Verified end-to-end by Playwright against `vite preview` with worker tracing, PNG, JSON, and Markdown exports exercised under the shipped CSP.
- **Worker isolation & performance.** Request tracing runs in a model-caching Web Worker with a hard timeout that terminates hung workers and returns a structured timeout trace without falling back to the main thread. Cyclic `map` protection and bounded fork budgets prevent stack overflows and combinatorial blowups.
- **Multi-format, redactable exports.** Export schema v2 JSON, full-bounds PNG (with `skipFonts: true` CSP safety), localized (English/Chinese) Markdown diagnostic reports, or Mermaid diagrams, with opt-in directives/trace, comprehensive redaction (hostnames, IPv4/IPv6, URL credentials, sensitive headers, `set` secrets, query tokens, and trace payloads), and pre-export credential warnings (including before PNG export).
- **Editor & accessibility upgrades.** Fixed HTML/XSS escaping in `CodeEditor` (safely rendering PCRE named captures `(?<id>...)`), quote-aware `#` comments, error/warning gutter markers, built-in `Ctrl+F` find bar, `nginx -T` multi-file jump picker, WCAG 2.1 AA contrast in dark/light themes, restored keyboard focus rings, visible status toast notifications, keyboard shortcuts modal (`?`), collapsible right panel, and narrow-viewport tabs.
- **Keyboard shortcuts:** `/` search, `r` request bar, `f` fit view, `[`/`]` cycle issues, `Ctrl+F` editor find, `?` shortcuts dialog, `Esc` clear selection / close dialogs.
- **Guided tour** auto-starts on a first visit and replays from the toolbar (fixed a StrictMode bug where it never auto-started).
- **Full Chinese interface** for every UI and engine string, locked to the English catalog by a parity test that also guards against untranslated sentences.
- **Four built-in examples** (reverse proxy, SPA + PHP, microservices, broken config) that demonstrate the tool end to end.

### Changed

- Improved readability of topology labels, node borders and connections outside the highlighted path in both themes.
- Rebuilt the UI into a component architecture (`src/app/`, `src/components/`, `src/graph/`, `src/lib/`, split stylesheets) with a single workspace state reducer; removed the old parser, sample configuration, and simulator pill UI.
- The topology keeps its lane layout, with lane frames made click-through and the minimap colored per node type.
- The tooling baseline now includes ESLint 9-style flat config, Prettier with a format check in CI, Node 24 via `.nvmrc`, and Dependabot.

### Removed

- The request simulator pill and its host/path/scheme/port form.
- The legacy `src/parser/` analysis pipeline and its golden fixtures (superseded by the engine's test suite: unit tests plus Playwright e2e across Chromium, Firefox, and WebKit).

## [0.1.0-beta.2] - 2026-11-26

- Refresh the interface typography and layout: one unified type scale, quieter headings, and fewer decorative badges and borders.
- Make the top-bar fullscreen control icon-only; its accessible name is unchanged.
- Fix route trace steps being centered instead of left-aligned.

## [0.1.0-beta.1] - 2026-08-06

Initial public Beta release.

- Visualize Nginx `http` and `stream` routing topology locally in the browser.
- Inspect explainable route candidates, configuration issues, source locations, and confidence.
- Export topology as versioned JSON or PNG.
- Support Chinese and English interfaces, dark and light themes, and current desktop Chrome, Firefox, and Safari.

This release does not claim to emulate complete Nginx runtime behavior. See the supported and unsupported concepts in the README.
