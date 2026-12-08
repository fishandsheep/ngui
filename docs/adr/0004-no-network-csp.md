---
status: accepted
---

# Enforce a no-network CSP in the built app

The production build will inject a strict Content-Security-Policy as a meta tag in `index.html`: `default-src 'none'`, `script-src 'self'`, `worker-src 'self'`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob:`, `font-src 'self'`, `connect-src 'none'`, and the `object/frame/base-uri/form-action` closures. The browser-local promise — configuration text never leaves the device — becomes mechanical: even a supply-chain compromise in a dependency cannot send the user's configuration anywhere, because the runtime has no way to make a request.

`style-src 'unsafe-inline'` is retained deliberately: React Flow and driver.js position elements through inline style attributes, and no harm flows from style injection while `connect-src 'none'` closes the exfiltration path. The policy is injected at build time (`apply: "build"` in the Vite config) so the dev server keeps hot reload and inline module scripts; the shipped artifact is what carries the guarantee. The policy is verified against `vite preview` with worker tracing, PNG and JSON export exercised under it, and an external fetch asserted to be refused.

## Consequences

- New runtime dependencies must work without network access; anything that fetches (fonts, icons, analytics) is out by policy.
- `connect-src 'none'` makes the CSP a hard design constraint, not documentation; regression testing the build against `vite preview` belongs in the release checklist.
- The dev server is not policed by this meta tag; the guarantee applies to what users run, which is the build.
