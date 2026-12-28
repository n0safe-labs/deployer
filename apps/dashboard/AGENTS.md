<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Dashboard rules

Read the root `AGENTS.md` and [`DESIGN.md`](./DESIGN.md) before changing a screen.

## File structure

- **Routes.** `src/app/<route>/` keeps the Next reserved files flat (`page.tsx`,
  `layout.tsx`, `error.tsx`, `loading.tsx`, `route.ts`, `route.info.ts`); route-only UI
  lives in `_components/`, one scope per subfolder.
- **Domains.** `src/domains/<domain>/` keeps the four root slots (`endpoints.ts`,
  `hooks.ts`, `invalidations.ts`, `model.ts`); every other file belongs in a named scope
  subfolder (`models/`, `network/`, `gates/`, `components/`, …).
- **lib.** `src/lib/<scope>/` — no flat files at the `lib` root (only `README.md`); one
  concern per folder.
- **Gates and builders.** `src/middlewares/gates/` holds the gates; `src/routes/` is
  generated builders (`index.ts`) plus hand-written helpers (`makeRoute.tsx`,
  `hooks.ts`) — never hand-edit a generated builder.
- **Pairs.** Once a folder holds ≥3 unrelated pairs, split into `<dir>/<name>/<name>.ts` +
  `<name>.spec.ts`; a spec always travels with its subject.
- Thresholds, barrels, pins and the move workflow:
  [`docs/architecture/19-file-structure.md`](../../docs/architecture/19-file-structure.md).

## Rules

- **The API is ORPC.** Every read/write goes through `src/lib/orpc` and the
  `@deployer/*-contracts` packages. No `fetch`, `axios`, direct API URLs or
  hand-built query strings in a component. The one exception is the multipart
  archive upload: ORPC's JSON link cannot carry `FormData`, so it goes through the
  typed helper in `domains/source/upload/` (the `/uploads/archives` path is the
  contract's). Do not add a second raw fetch wrapper.
- **URL is state, in two layers.** Route-bound search lives in the builder
  search schema in the route's `route.info.ts`, read/written through
  `@/routes/hooks` (`useSearchParams` — typed, coercing int/bool/array, throws
  on genuinely invalid values; `useSearchParamState`, `usePush`, `useParams`).
  Generic/component URL state uses the param DSL in
  `@/lib/url-state/search-params/search-params` with `useUrlState`/`useListQuery`
  from `@/lib/url-state/use-search-param`. Bare `@/lib/query` is the TanStack
  wrappers in `src/lib/query/tanstack.ts` (re-exported by
  `src/lib/query/index.ts`), so URL-state imports use those deep folder paths. Do
  not import `useQueryState` directly in app code, and there is no `_models/`
  pattern. Do not add a second React store for the same state.
- **Internal navigation is built, never typed.** Use the typed builders from
  `@/routes` for every internal navigation — no hardcoded internal
  `href="/..."` or template hrefs. A builder is callable as an href
  (`builder(...)`) or as `builder.Link`; imperatively use `usePush(builder)`
  or `router.push(builder(...))`. External, `mailto:`/`tel:`, hash-only and
  asset paths stay strings.
- **Mutations use the domain trio.** For new/changed mutations:
  `domains/<d>/endpoints.ts` + `invalidations.ts` (`defineInvalidations`) +
  `hooks.ts` (`enhanced.<op>.mutationOptions(...)` /
  `withInvalidationOnSuccess`). Do not add new `useMutationToast`
  `invalidate:` lists — the trio owns invalidation; documented error-path
  manual invalidations are the exception.
- **Design is the contract.** Use the tokens and primitives in
  `@deployer/ui/dashboard`; status is a word plus a glyph, never colour alone.
  Orange means work in flight. Sentence case, no uppercase eyebrows, no second
  design system.
- **Capability gates.** Ask `useCan` or the contract's access metadata; never
  compare role names in a component.
- **Proxy and middleware.** `src/proxy.ts` composes the stack in
  `src/middlewares/`; route protection and redirects have their home there.
- **One domain, one folder.** Hooks in `domains/<domain>/`, route-only components
  under `app/<route>/_components/`, shared presentational components in
  `packages/ui`. A component never fetches.
- **Tests and gates.** Colocate `*.spec.ts` with pure logic; `bun run lint`,
  `bun run type-check`, `bun run test`, `bun run test:component` and
  `bun run format:check` must stay green.
- **Browser tests.** `packages/e2e-dashboard` drives the built dashboard in Chromium
  with the BFF stubbed at `**/api/**` (sign-in → services → releases, drawer focus).
  Component tests use `vitest.component.mts` (jsdom + Testing Library); the node-only
  `vitest.config.mts` stays DOM-free. Both are opt-in in CI.
- **Performance.** Route JS budgets and web-vital ceilings live in `perf/budgets.json`;
  see `perf/README.md` before moving a number.
- **Accessibility.** jsx-a11y enforced rules fail lint; the backlog warns and may only
  shrink by moving a rule to the enforced list in `tooling/config-eslint-org/src/nextjs.ts`.
- **No `process.env` in business code** except build-time `NODE_ENV`; read the
  app config module. No `console.*` anywhere in `src/` (error boundaries
  included); use the logger facade in `src/lib/system/logger.ts`. Formatters live in
  `src/lib/format/*`.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
