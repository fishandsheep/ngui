---
status: accepted
---

# Trace requests with a request-phase engine

Nginx UI Topology will answer "how would nginx route this request?" with a deterministic, phase-by-phase inference engine rather than the previous heuristic route-candidate simulation. The engine is pure and DOM-free (`src/engine/`): a tokenizer/parser that preserves `nginx -T` file framing, a model builder, and a trace interpreter that walks server selection, location matching, rewrites, content handlers, and upstream selection, emitting steps that each cite source lines, a stated confidence, alternative outcomes for `if` and filesystem assumptions, and explicit limitations when a conclusion is unknowable.

The engine's semantics follow the nginx 1.27 source for the rules that decide real routing outcomes: server-name order (exact, longest leading wildcard, longest trailing wildcard, first regex), location precedence (exact, longest prefix with `^~`, first regex per nesting level), prefix-vs-URI `proxy_pass` replacement, URI change caps, `try_files` internals, `error_page` interaction with `return`, `limit_except`, and the 8 KiB request-line rejection. PCRE patterns are translated to JavaScript where the translation is sound; a pattern the engine cannot evaluate is reported as unknown and never treated as a non-match.

The whole engine runs in a Web Worker with a hard timeout from the UI, so a pathological regex can delay one trace without freezing the interface; hosts without Web Workers fall back to synchronous tracing. The engine is also the substrate for the ~40 configuration checks, which run over the same model instead of a separate analyzer.

## Consequences

- Trace output must stay explainable: every step carries its evidence, and unknowns are surfaced, not smoothed over.
- Engine behavior is pinned by unit tests encoding nginx semantics, so regressions in matching rules are caught before release.
- Static inference remains static: runtime-only facts (filesystem, DNS, upstream health) stay assumptions with alternatives, never silently resolved.
- The worker boundary is a safety boundary, not a parallelism feature; the UI must keep a synchronous fallback.
