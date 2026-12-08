# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Nginx UI Topology — local-first web tool that analyzes `nginx -T` output and traces how nginx would route a request, phase by phase, on an interactive topology canvas. All processing happens in the browser; the production build ships a no-network CSP and there is no backend.

## Commands

```bash
npm run dev       # Vite dev server on 0.0.0.0:5173
npm run build     # tsc type-check + Vite production build (injects the CSP meta tag)
npm test          # Vitest unit suite (jsdom environment)
npm run test:e2e  # Playwright across Chromium, Firefox, WebKit
npm run check     # typecheck + lint + format:check + unit tests
npm run lint      # ESLint (flat config)
npm run format    # Prettier (write); CI enforces format:check
```

Run a single test file: `npx vitest run src/engine/trace.test.ts`. E2e: `npx playwright test --project=chromium`.

## Architecture

### Engine: config text → AST → model → traces and issues (`src/engine/`, pure and DOM-free)

1. **AST** (`src/engine/ast.ts`) — nginx tokenizer + parser with `nginx -T` file-marker framing (`# configuration file /path:`), content-addressed stable node ids, nesting-depth guard. Empty quoted strings are real tokens.
2. **Regex** (`src/engine/regex.ts`) — PCRE→JS translation. Non-evaluable patterns are _unknown_, never "no match"; risky quantifier nesting is flagged.
3. **Model** (`src/engine/model.ts`) — topology graph (entry/server/route/upstream/target/variable nodes; serves/matches/passes edges), config model for tracing.
4. **Trace** (`src/engine/trace/`) — the request interpreter: `select.ts` (server/location selection with nginx precedence rules), `rewrite.ts` (rewrite/return/URI caps), `content.ts` (try_files/error_page/handlers), `variables.ts`, `normalize.ts` (URI normalization, 8 KiB request-line cap), `request.ts` (URL parsing/merging), `engine.ts` (phase loop producing `RouteTrace` with steps, alternatives, limitations).
5. **Analyze** (`src/engine/analyze.ts`) — ~40 configuration checks over the same model; issues carry severity, source location, related node/edge ids.
6. **Suggest** (`src/engine/suggest.ts`) — derives representative requests per server for the request bar's prefilled suggestion.
7. **Worker** (`src/engine/traceClient.ts` + `traceWorker.ts`) — tracing runs off the main thread with a hard timeout; synchronous fallback when workers are unavailable.

Engine semantics are pinned by tests that encode nginx behavior (verified against the nginx 1.27 source): `src/engine/ast.test.ts`, `src/engine/trace.test.ts`, `src/engine/analyze.test.ts`. Keep them green.

### UI: workspace shell (`src/app/`) + components (`src/components/`)

- **App.tsx** — error boundary, i18n provider, `Workspace` composition; shortcuts (`/`, `r`, `f`, `[`, `]`, `?`, `Esc`).
- **state.ts** — one reducer (`WorkspaceEvent` union) for config, request, selection, issue filters, panel layout, canvas positions.
- **useWorkspace.ts** — debounces editor/request/query input, runs `analyze`, traces via the worker client, computes visible issues.
- **preferences.ts** — theme/language/tour in localStorage (the only persisted state; configuration text is never stored).
- **useTour.ts** — driver.js tour, lazily imported.
- Components: TopBar (nginx self-test chip), RequestBar, ConfigPanel + IssuesPanel, CodeEditor (highlighted textarea with line jumping), DetailPanel (route result/steps/alternatives/limitations), TopologyCanvas + NginxNode/FlowEdge/LaneGroup, ExportDialog, ErrorBoundary.

### Graph + i18n

- `src/graph/graphLayout.ts` — lane-based React Flow layout; lane frames are click-through (the node's inline style vetoes React Flow 11's pointer-events).
- `src/i18n/` — typed message catalogs: `en/ui.ts` + `en/engine.ts` are the sources of truth; `MessageKey` is derived from them; zh mirrors both (see `parity.test.ts`). Components use `t()` from `src/i18n/react.tsx`; engine messages are `{key, params}` descriptors rendered by `translate.ts`.

### Lib, styles, examples

- `src/lib/` — export (JSON `schemaVersion: 2`), PNG export, clipboard, formatting (`SourceChip`, `MessageText`).
- `src/styles/` — split stylesheets; theme tokens on `:root` and `:root[data-theme="light"]`.
- `src/examples.ts` — four built-in example configurations.

## Key conventions

- Vite base path switches to `/ngui/` under GitHub Actions (`process.env.GITHUB_ACTIONS`).
- Vitest is configured inside `vite.config.ts`; test setup in `src/test/setup.ts` (localStorage shim for Node 25+, `<dialog>` polyfill for jsdom).
- The CSP in `vite.config.ts` is a design constraint: nothing in the runtime may fetch (`connect-src 'none'`). Verify build changes against `vite preview`.
- React Flow is pinned to v11; node components spread their own inline style last to veto React Flow's pointer-events on wrappers.
- TypeScript strict mode; ESLint warnings are acceptable at `--max-warnings 20`, errors are not.
- Design tokens are documented in `DESIGN.md`; decisions in `docs/adr/`.
