<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Dashboard rules

Read the root `AGENTS.md` and [`DESIGN.md`](./DESIGN.md) before changing a screen.

- **The API is ORPC.** Every read/write goes through `src/lib/orpc` and the
  `@deployer/*-contracts` packages. No `fetch`, `axios`, direct API URLs or
  hand-built query strings in a component. The one exception is the multipart
  archive upload: ORPC's JSON link cannot carry `FormData`, so it goes through the
  typed helper in `domains/source/upload/` (the `/uploads/archives` path is the
  contract's). Do not add a second raw fetch wrapper.
- **URL is state.** Filters, tabs and selection live in the URL through the
  existing nuqs/Zod helpers (`useQueryState`, `_models/` schemas); do not add a
  second React store for the same state.
- **Design is the contract.** Use the tokens and primitives in
  `@deployer/ui/dashboard`; status is a word plus a glyph, never colour alone.
  Orange means work in flight. Sentence case, no uppercase eyebrows, no second
  design system.
- **Capability gates.** Ask `useCan`/`useCapabilities` or the contract's access
  metadata; never compare role names in a component.
- **One domain, one folder.** Hooks in `domains/<domain>/`, route-only components
  under `app/<route>/_components/`, shared presentational components in
  `packages/ui`. A component never fetches.
- **Tests and gates.** Colocate `*.spec.ts` with pure logic; `bun run lint`,
  `bun run type-check`, `bun run test` and `bun run format:check` must stay green.
- **Browser tests.** `packages/e2e-dashboard` drives the built dashboard in Chromium
  with the BFF stubbed at `**/api/**` (sign-in → services → releases, drawer focus).
  Component tests use `vitest.component.mts` (jsdom + Testing Library); the node-only
  `vitest.config.mts` stays DOM-free. Both are opt-in in CI.
- **Performance.** Route JS budgets and web-vital ceilings live in `perf/budgets.json`;
  see `perf/README.md` before moving a number.
- **Accessibility.** jsx-a11y enforced rules fail lint; the backlog warns and may only
  shrink by moving a rule to the enforced list in `tooling/config-eslint-org/src/nextjs.ts`.
- **No `process.env` in business code** except build-time `NODE_ENV`; read the
  app config module. No `console.*`; use the logger.
