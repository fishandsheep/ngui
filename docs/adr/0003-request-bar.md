---
status: accepted
---

# Make the request bar the primary interaction

The workspace will treat a pasted request — not a host/path/scheme/port form — as the primary input for routing questions. One input accepts a full URL, `host:port/path`, or a bare path, normalizes it with merge semantics that keep the previous host or port when a field is omitted, and rejects nonsense inline with an accessible error. The workspace prefills the first configured route on load and enables live tracing by default, so the first meaningful answer (server matched, location won, backend receives) appears without any user action.

Issues and traces share the spotlight: the issue list shows every configuration issue with severity filters and a route/all scope toggle instead of a capped "top five", because the point of the tool is trust — a check that exists but is hidden from the default view erodes it.

## Consequences

- The request bar's accessible name, suggestions, and invalid state are part of the product contract, not decoration; they are covered by unit and e2e tests.
- Live tracing must remain cheap: analysis is debounced, tracing runs off the main thread, and a stale request window must never render a wrong-route flash.
- The simulator pill and its form are removed; any future field-level control belongs in the details panel, not the primary input.
