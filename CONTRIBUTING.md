# Contributing

Thanks for helping improve Nginx UI Topology.

## Development

```bash
npm ci
npm run dev
```

Use Node 20.19 or later. `.nvmrc` selects the version CI runs on.

## Before opening a pull request

Run:

```bash
npm run check
npm run test:e2e
npm audit --audit-level=high
```

`npm run check` runs the typecheck, ESLint, the Prettier format check, and the unit tests. Run `npm run format` to fix formatting automatically.

Install Playwright browsers locally when needed:

```bash
npx playwright install chromium firefox webkit
```

## Dependencies

`package.json` points `eslint-plugin-jsx-a11y`'s `eslint` peer dependency at the project's ESLint through an `overrides` entry, because the plugin's declared range stops at ESLint 9. Remove the override once the plugin declares ESLint 10 support.

## Configuration data

Never commit real production `nginx -T` output. Use sanitized fixtures with fake hostnames, addresses, credentials, certificates, tokens, and paths.

## Pull requests

- Explain the user-facing behavior and the supported Nginx semantics involved.
- Add or update parser, routing, fixture, or browser tests for behavior changes.
- Keep static inference explainable; do not present uncertain runtime behavior as a guaranteed result.
- Update the bilingual README or changelog when release-facing behavior changes.
