# Handoff — orchestrator/finish-line, December 2026

State of the branch for the next engineer (human or agent). Everything below is committed on `orchestrator/finish-line` unless marked otherwise; nothing has been pushed to origin.

## What this branch is

A ground-up rebuild of the product core on top of v0.1.0-beta.2:

1. **Request-phase engine** (`src/engine/`) replacing the old `src/parser/` heuristic pipeline. Deterministic, DOM-free, semantics verified against the nginx 1.27 source. ~116 unit tests pin the behavior (`ast.test.ts`, `trace.test.ts`, `analyze.test.ts`).
2. **Request bar workspace** (`src/app/`, `src/components/`) replacing the simulator pill: one input accepts any request, the first configured route is traced live from load, issues are a full filterable list wired to editor lines and canvas highlights.
3. **No-network CSP** shipped in the build (`vite.config.ts` plugin), verified against `vite preview`.
4. **Full zh interface** with a parity test (`src/i18n/parity.test.ts`) that fails if either catalog drifts.
5. Docs: README/README-en rewritten (schema v2 export, comparisons, shortcuts), CHANGELOG Unreleased, ADRs 0002–0004, CLAUDE.md rewritten for the new architecture, DESIGN.md updated (issues panel has no 5-item cap anymore), REFACTOR-SPEC marked implemented. Version is `0.2.0-beta.1` (unreleased).

## Verification status (all green at time of writing)

- `npm run check` — typecheck + ESLint (0 errors) + format:check + 116 unit tests.
- `npx playwright test --project=chromium --project=firefox` — 12 e2e specs pass on both.
- WebKit cannot launch on this Arch machine: Playwright's build needs `libicudata.so.74`, and Arch ships a different ICU soname. CI (ubuntu runners) covers WebKit; run it there or on a Debian-based machine before tagging.
- `npm audit` — clean (0 vulnerabilities) against the final dependency set.
- Fresh screenshots in `src/image/black.png` / `white.png` (dark/light, new UI, en locale).

## Deferred, deliberately

- **reactflow → @xyflow/react migration.** reactflow v11 still works; the migration is mechanical but touches every canvas file and was deferred to keep this branch reviewable. Node components currently veto React Flow 11's inline `pointer-events` by spreading their own style last — the xyflow equivalent should be checked during migration.
- **Bundle chunking.** The main bundle is ~468 KB (~148 KB gzip); driver.js is already code-split. Consider manual chunks for reactflow if startup time matters more than simplicity.
- **Golden fixture harness.** The old parser's fixture format died with the parser; if you want golden-file regression for the engine, add a fixture test against `analyze()`/`traceRequest()` output rather than resurrecting the old format.

## Known sharp edges

- **jsdom gaps** are polyfilled in `src/test/setup.ts`: a localStorage shim (Node ≥25 global shadows jsdom's) and `HTMLDialogElement.showModal`. If tests crash inside ExportDialog, check the polyfill first.
- **Testing Library role quirks:** an `<input list=...>` (the request bar) resolves to `combobox`, not `textbox`. Debounce timing (180 ms config, 120 ms request) means tests must wait for _settled_ text; `useWorkspace` skips tracing while the debounced request lags the live one, so equilibrium assertions are stable.
- **Issue scope resets to `route` whenever live tracing re-arms** (`live/toggle` in `src/app/state.ts`). Unit tests that flip scope must do it _after_ the config settles, or the click is silently overridden.
- **React StrictMode double-mount:** the tour's auto-start effect resets its guard flag in cleanup (see `App.tsx`) — preserve that or the tour never auto-starts.
- **The engine reports unknowns as unknown.** When adding checks or trace steps, never collapse "cannot evaluate" into a negative answer; that invariant is tested.
- **`navigator.language` in the unit setup is pinned to zh-CN** (`src/test/setup.ts`), but tests seed `ngui-language=en` in localStorage — UI tests run in English with the zh fallback chain. Don't rely on the navigator override alone.

## Release checklist (for the maintainer)

1. Re-read `docs/adr/0001-browser-local-public-beta.md` gates: CI green (unit + 3-browser e2e + build + dependency review), changelog, security guidance.
2. Run `npm audit` and `npx playwright test` (all three projects).
3. `npm run build`, then smoke the built app under `vite preview` — especially PNG/JSON export and the worker trace under the CSP.
4. Tag `v0.2.0-beta.1`, publish to Pages via the existing workflow.

## Where to look first

- `src/engine/trace/engine.ts` — the phase loop; every routing question is answered here.
- `src/engine/trace.test.ts` — executable specification of nginx matching semantics.
- `src/app/useWorkspace.ts` — the debounce/analysis/trace pipeline and the stale-request guard.
- `src/i18n/parity.test.ts` — the catalog drift tripwire.
