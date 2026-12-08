# Nginx UI Topology

> Paste an nginx configuration and a request, and see exactly how nginx would route it — step by step, in your browser, with nothing leaving your machine.

[中文文档](README.md)

[Live demo](https://fishandsheep.github.io/ngui/) · [GitHub Issues](https://github.com/fishandsheep/ngui/issues)

![React](https://img.shields.io/badge/React-18-61dafb?logo=react&logoColor=111)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=fff)
![Vite](https://img.shields.io/badge/Vite-8-646cff?logo=vite&logoColor=fff)
![Local First](https://img.shields.io/badge/Privacy-local--first-22c55e)
![License](https://img.shields.io/badge/License-Apache--2.0-blue)

Nginx UI Topology is a local-first web tool for understanding nginx routing behavior. Paste or upload `nginx -T` output, and it builds an interactive topology of entries, servers, routes, upstreams, variables, and backend targets. Paste any request — `https://example.com/api/users?id=7` or just `/health` — and it traces that request through the configuration phase by phase: which `server` matched and why, which `location` won, what the rewrites did, and exactly what the backend receives.

## Beta status

The current line is `v0.2.0-beta.1`. It targets current desktop Chrome, Firefox, and Safari. Output is explainable static inference over a documented nginx subset — semantics were verified against the nginx 1.27 source where behavior matters (server-name precedence, location matching, `proxy_pass` URI rules, `try_files`, error pages, `limit_except`) — but it is not an nginx runtime emulator.

## Screenshots

### Dark Mode

![Nginx UI dark mode: traced request through a reverse proxy configuration](src/image/black.png)

### Light Mode

![Nginx UI light mode: traced request through a reverse proxy configuration](src/image/white.png)

## What it does

- **Request tracing, not form-filling.** One input takes any request: full URL, `host:port/path`, or a bare path. The workspace prefills the first configured route and traces it live as you edit — no host/path/scheme form to fill.
- **Step-by-step traces with evidence.** Every step cites the configuration line it comes from, states _why_ the server or location matched, and shows the request as the backend receives it. Confidence is stated per trace (`high` / `medium` / `low`), with alternative outcomes for `if` blocks and filesystem assumptions, and explicit limitations instead of guesses.
- **A real matching engine.** Exact → longest-prefix (`^~` aware) → first-regex-per-level location precedence, server-name order (exact → leading wildcard → trailing wildcard → regex), prefix-vs-URI `proxy_pass` replacement rules, URI change caps, `error_page` interaction with `return` — the rules that decide where a request actually goes.
- **PCRE honesty.** Regexes are translated from PCRE to JavaScript where the translation is sound. A pattern the engine cannot evaluate is reported as _unknown_, never silently treated as "no match". Patterns with catastrophic backtracking potential are flagged.
- **~40 configuration checks.** Parse errors and semantic checks (empty upstreams, TLS gaps, duplicate listeners, unreachable locations, risky `proxy_pass` URI forms, embedded credentials…) appear in one list with severity filters. Clicking an issue jumps to its line, highlights the route on the canvas, and explains the trace connection.
- **A topology worth reading.** React Flow canvas with lanes, zoom, minimap, drag-to-rearrange, layout rotation, search with match highlighting, and automatic dimming of everything off the traced route.
- **Exports you control.** PNG of the canvas; JSON (`schemaVersion: 2`) where source directives and the current trace are opt-in. A credential scan warns before anything with an embedded secret is written out.
- **Guided tour and bilingual UI.** The tour auto-starts on a first visit and replays from the toolbar. The interface ships in English and Chinese.

## Keyboard

| Key       | Action                                 |
| --------- | -------------------------------------- |
| `/`       | Focus topology search                  |
| `r`       | Focus the request bar                  |
| `f`       | Fit the topology to the view           |
| `[` / `]` | Cycle through configuration issues     |
| `?`       | Show the shortcut list                 |
| `Esc`     | Clear the selection / dismiss the tour |

## Quick start

```bash
npm install
npm run dev
```

Then open the printed local address — usually <http://localhost:5173/>.

## Usage

1. Run `nginx -T` on a machine that runs nginx.
2. Upload the output or paste it into the left editor. Four built-in examples (reverse proxy, SPA + PHP, microservices, deliberately broken) show the tool working end to end.
3. Trace requests from the request bar above the canvas — live tracing follows your edits as you type.
4. Click issues to jump to the source line; click nodes, edges, or trace steps to see the evidence behind them.
5. Search for servers, upstreams, backends, or directives; drag nodes to rearrange; rotate the layout when it suits the graph.
6. Export a PNG or JSON when you need to share or file the result.

## Supported nginx concepts

The parser builds a lightweight AST from nginx-style blocks and directives, and the engine infers routing from the common primitives:

- `http`, `server`, `location`, `upstream`, `stream`, and `map`
- `listen`, `server_name`, and upstream `server` entries
- `proxy_pass`, `fastcgi_pass`, `grpc_pass`, `uwsgi_pass`, `scgi_pass`, and `memcached_pass`
- `rewrite`, `return`, and `try_files`
- dynamic targets such as `proxy_pass http://$backend`

Lua, njs, third-party modules, and deeply dynamic behavior are not emulated; where they make a conclusion unknowable, the trace says so rather than guessing.

## How it compares

- **`curl` + `grep`:** tells you what _one_ request did on _one_ running system. ngui shows the whole routing space offline, including the requests you have not sent yet, and cites its evidence line by line.
- **[Gixy](https://github.com/yzh2104/gixy):** excellent static misconfiguration analysis — ngui adds the request-phase trace, the topology, and the browser-local workflow. The two are complementary; ngui's check list intentionally covers overlapping ground.
- **[nginxconfig.io](https://www.nginxconfig.io/):** generates config from answers. ngui goes the other direction: it explains configuration you already run.

## Scripts

```bash
npm run dev      # Vite dev server
npm run build    # typecheck + production build (ships a no-network CSP)
npm test         # Vitest unit suite (engine, workspace, i18n parity)
npm run test:e2e # Playwright across Chromium, Firefox, WebKit
npm run check    # typecheck + lint + format check + unit tests
```

## Technical stack

React + TypeScript, Vite, React Flow, driver.js, html-to-image, Lucide icons, Vitest, Playwright, ESLint + Prettier.

## Privacy and security

All parsing, analysis, and rendering happen in the browser. There is no backend, no telemetry, and configuration text is never stored — only theme and language preferences touch browser storage. The production build ships a strict Content-Security-Policy (`default-src 'none'`, `connect-src 'none'`, scripts and workers `'self'`), so even a compromised dependency could not send your configuration anywhere. The request trace runs in a Web Worker with a hard timeout, so a pathological regex can delay one trace without freezing the interface.

JSON exports include `schemaVersion: 2` and may contain hostnames, paths, and backend addresses — and the source directives, only if you opt in. Review before sharing.

## Release and feedback

- [Changelog](CHANGELOG.md)
- [Security reporting](SECURITY.md)
- [Contributing](CONTRIBUTING.md)
- Please report issues through [GitHub Issues](https://github.com/fishandsheep/ngui/issues); do not attach unsanitized production configurations.

## License

Apache-2.0. See [LICENSE](LICENSE).
