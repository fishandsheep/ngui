# Changelog

## [Unreleased] - 0.2.0-beta.1

### Added

- **Request-phase tracing engine.** A new pure, DOM-free engine under `src/engine/` replaces the shallow routing simulation: nginx-framing AST parsing (`nginx -T` file markers preserved), PCRE→JS regex translation that reports unevaluable patterns as unknown instead of "no match", and a phase-by-phase trace with evidence-cited steps, confidence, alternative outcomes, and explicit limitations. Key semantics (server-name precedence, location matching and `^~`, `proxy_pass` URI replacement, `try_files`, `error_page`, `limit_except`, URI change caps, 8 KiB request-line rejection) were verified against the nginx 1.27 source.
- **Request bar.** The host/path/scheme/port form is replaced by one input that accepts a full URL, `host:port/path`, or a bare path, with datalist suggestions derived from the configuration. The first configured route is traced live from the moment the app opens, and tracing follows edits as you type.
- **Issue workspace.** All configuration issues in one list with severity filter chips and a route/all scope toggle; clicking an issue jumps to its editor line, selects the related topology element, and explains its connection to the trace. ~40 checks including empty upstreams, TLS gaps, duplicate listeners and upstreams, unreachable locations, risky `proxy_pass` URI forms, and embedded credentials.
- **No-network Content-Security-Policy** shipped in the production build (`default-src 'none'`, `connect-src 'none'`, scripts and workers `'self'`), making the browser-local promise mechanical: a compromised dependency cannot exfiltrate configuration text. Verified against `vite preview` with worker tracing, PNG and JSON export.
- **Worker isolation for tracing** with a hard timeout: a catastrophic regex can delay one trace but never freeze the interface; hosts without Web Workers fall back to synchronous tracing.
- **Export controls.** JSON exports are `schemaVersion: 2` with source directives and the current trace as opt-in checkboxes, and a credential scan warns before anything with an embedded secret is written.
- **Keyboard shortcuts:** `/` search, `r` request bar, `f` fit view, `[`/`]` cycle issues, `?` shortcut list, `Esc` clear selection.
- **Guided tour** auto-starts on a first visit and replays from the toolbar (fixed a StrictMode bug where it never auto-started).
- **Full Chinese interface** for every UI string, locked to the English catalog by a parity test.
- **Four built-in examples** (reverse proxy, SPA + PHP, microservices, deliberately broken) that demonstrate the tool end to end with correct nginx.

### Changed

- Rebuilt the UI into a component architecture (`src/app/`, `src/components/`, `src/graph/`, `src/lib/`, split stylesheets) with a single workspace state reducer; removed the old parser, sample configuration, and simulator pill UI.
- The topology keeps its lane layout, with lane frames made click-through and the minimap colored per node type.
- The tooling baseline now includes ESLint 9-style flat config, Prettier with a format check in CI, Node 24 via `.nvmrc`, and Dependabot.

### Removed

- The request simulator pill and its host/path/scheme/port form.
- The legacy `src/parser/` analysis pipeline and its golden fixtures (superseded by the engine's test suite: 116 unit tests plus Playwright e2e across Chromium, Firefox, and WebKit).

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
