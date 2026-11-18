# AGENTS.md — apps/web (Next.js)

Follow the root `AGENTS.md` first. This file adds Web-specific guidance.

## Scope Rules

- **LLM mandatory rule**: before creating, moving, or editing files under `apps/web/src/**`, read `apps/web/ARCHITECTURE.md` and follow it as the canonical structure guide for this folder.
- Enforce feature-local structure for non-trivial route features: `_models` (Zod-first schemas + inferred types), `_hooks`, `_components`, and `_utils` (pure helpers). A `_data-table/` folder exists only where a feature genuinely needs one.
- List filters live in the URL grammar (`lib/query` + `components/dashboard/filters`), never in a local filter store; table columns belong to the route's `_components/`.
- Always use the declarative routing system; do not hardcode `href` or manual `fetch()` to API.
- After route structure changes, run `bun run web -- dr:build`.

## Console Contracts (read before editing a dashboard route)

The dashboard has one primitive per job. The full contract is
[`docs/architecture/17-console-contracts.md`](../../docs/architecture/17-console-contracts.md);
`UI-PRINCIPLES.md` is the review bar.

| Job | Import | Never |
|---|---|---|
| Page frame + header | `PageFrame` (`components/dashboard/PageFrame`) | a second `h1`, a root `max-w-*` on a view, header bones in a fallback |
| List URL state | `useListQuery` + `FilterBar` (`lib/query`, `components/dashboard/filters`) | a `useState` filter, localStorage filters, a second reader for the same keys |
| Table | `DataTableShell` (`components/data-table/DataTableShell`) | a raw shadcn `Table` for a list; a count from `rows.length` |
| Loading | `PageFrame` fallback, `DeferredLoading`, `PendingRegion` | a generic `PageSkeleton`, a spinner for a refetch, `role="status"` on chrome |
| Errors/empty | `PageError`, `EmptyState` / `FilteredEmptyState` | a page-sized alert, an inert empty, an error shown only when empty |
| Dialog | `DecisionDialog` (3 tiers), `FormSheet` for forms | a form in a modal, a confirm whose cancel says anything but Cancel |
| Access | `useCan` / `requireCapability` (`lib/access/permissions`) | `role === 'admin'`, a hidden control the owner cannot resolve |
| Second surface | `?pane=`/`?compare=` + `PaneGrid` (`lib/query/panes`) | pane state in `useState`; a compare route |

Fields use `FormField`; a section's save uses `FormSaveBar`. Times use `Time`
(relative row, absolute `title`); numbers use `lib/format`; status uses
`components/dashboard/status/Status` (deep import until the legacy
`status.tsx` is deleted).

## Quick Context via MCP

The `repo://` MCP resources are not available in this tree (no
`packages/mcp-repo-manager`). Read `apps/web/package.json`, `apps/web/ARCHITECTURE.md`
and the root `AGENTS.md` directly.

- Inspect this app (historical):
    - `repo://app/web/package.json`
    - `repo://app/web/dependencies`
    - `repo://graph/uses/web` and `repo://graph/used-by/web`

## Workflows

Development (Docker-first):

- Prefer MCP: `docker-up { mode: "dev", target: "web" }` — start the web app stack
- Legacy: `bun run dev:web` — also starts the web app
- Logs: `bun run dev:web:logs`

Routing:

- Routes defined by `src/app/**/route.info.ts`
- Generate routes: use MCP `run-script { targetType: "app", targetName: "web", script: "dr:build" }` or watch `dr:build:watch`

Testing and checks:

- Type-check: `bun run web -- type-check`
- Test: `bun run web -- test`
- **Build:** `bun run local:build` (root) or `bun run local:build` (this app) — a bare
  `bun run build` fails with `API_URL is not defined` by design; the variable comes
  from CI/compose or from the `local:build` mock wrapper, never from `.env`.
  See `.docs/guides/WEB-BUILD-FAILURES.md` before debugging a build failure.

## Boundaries

- Use shared UI from `@repo/ui` where possible.
- Client API access should use generated ORPC hooks.

## Browser Runtime — TanStack Redact (disabled in `apps/web`)

`next.config.ts` had the config wrapped with `withRedact` from
`@tanstack/redact/next`. Redact replaces **React's browser runtime** with a
smaller synchronous one; Next keeps React for SSR, Server Components, Flight and
actions. Application code stays unchanged: keep importing from `react`,
`react-dom` and Next, and **never** set `jsxImportSource` to Redact in a Next app
(the server still needs React's JSX runtime).

**It is currently disabled** (the import and the `withRedact(...)` call are
commented out in `next.config.ts`): the adapter rewrites React's browser entries
with browser-only Turbopack _loader_ rules, and Turbopack refuses loader output
for a module that lives in an `experimental.turbopackAdditionalRoots` root —
which is where bun's `globalStore` puts React, and that root is required for the
build to resolve the store at all:

```
Resource path "…/node_modules/react/index.js" needs to be on project filesystem "apps/web"
```

Aliases are not an alternative: Turbopack applies its built-in React aliases
_after_ user aliases, which is why Redact uses loaders. Verified with
`@tanstack/redact` 0.2.3 and 0.2.4 on Next 16.4.4. Re-enable both lines once
TanStack ships an integration that works across additional roots. `apps/doc`,
which does not cross an additional root, still runs `withRedact`.

Rules that break silently if ignored:

- `withRedact` must be the **innermost** wrapper — it spreads the config it is
  given (`turbopack.rules`, `webpack`) and appends its own rules, so wrapping it
  outside `withBundleAnalyzer` would drop them.
- The adapter supports stable **Next 15.5 and 16.0 through 16.4 only** and throws
  at config load outside that. The `next` catalog in the root `package.json` is
  therefore an **exact pin** (`16.4.4`), not a caret. Bump Next only to a version
  the adapter lists, and bump `@tanstack/redact` with it.
- Custom Turbopack/Webpack transforms of React's _own_ entry files conflict with
  the integration; its loader rules target the resolved `react`/`react-dom`
  entries.

## bun global store + Turbopack

`bunfig.toml` keeps `install.globalStore = true`, so packages are only reachable
through symlinks into `bun pm cache`, outside `turbopack.root`. `next.config.ts`
therefore declares `experimental.turbopackAdditionalRoots` (Next 16.4+), read
from `bun pm cache`. Two consequences:

- Loaders/rules do not run for modules inside that additional root (Redact, see
  above, and PostCSS — which is why `packages/ui/base` has no `postcss.config.js`
  and Turbopack handles Tailwind v4 natively).
- CSS `@import` of a package that only exports its stylesheet under the `style`
  condition (`tw-animate-css`) cannot resolve. Fixed at install time by the bun
  patch `patches/tw-animate-css@1.4.0.patch`, which adds a `default` condition to
  that package's `exports`; the `@import` in `@repo/ui` stays bare.

## Turbopack Filesystem Cache

`experimental.turbopackFileSystemCacheForDev` / `...ForBuild` are set explicitly in `next.config.ts` (pinned to `16.4.4`, where both are default-on — set explicitly so a re-pin cannot silently drop the build cache). The cache lives in `.next/dev/cache/turbopack` (dev) and `.next/cache/turbopack` (build).

Compose mounts a named volume (`web_next_cache_dev` / `web_next_cache_prod`) over the `cache/` directory only, so the dist-dir lock at `.next/dev/lock` stays on the container layer. See `.docs/guides/DOCKER-BUILD-STRATEGIES.md`.

## UI Information Presentation Rule (Top info cards are disallowed)

> **Added**: 2026-03-30  
> **Type**: Pattern  
> **Confidence**: Verified ✅  
> **Scope**: `apps/web`

### Summary

Do **not** use a top-of-screen KPI/info-card strip (4-up stat cards directly below the page title) as the default information pattern.

### Context

In dense dashboard screens, top metric card strips push actionable controls below the fold and duplicate information that is better understood in-context near the relevant section/table.

### Details / Implementation

Use this preferred structure instead:

1. **Context-first header**

- Title + one concise subtitle + current status sentence.
- Keep primary actions visible (top-right) and mirrored in sticky footer actions when forms are long.

2. **Section-first information placement**

- Put metrics next to the section they affect (services stats in services section, dependency stats in dependencies section).
- Prefer compact inline indicators (`Badge`, muted text rows, compact key/value lines) over decorative standalone cards.

3. **Action-oriented summary blocks (not decorative cards)**

- Use lightweight callouts/toolbars near interactive controls (bulk actions, filters, policy scope selectors).
- Keep summary text concise and decision-oriented.

4. **Responsive behavior**

- Prioritize controls and context in first viewport.
- Avoid large summary grids that consume vertical space before interaction areas.

### Anti-pattern (forbidden)

- A full-width top grid of metric cards immediately below the page title used as the main information display pattern.

### Affected Files / Locations

- `v3/apps/web/src/app/dashboard/projects/[projectId]/configuration/page.tsx` — should avoid relying on top summary card strip as primary information architecture.
- `v3/apps/web/src/app/dashboard/projects/[projectId]/configuration/environments/[environmentId]/page.tsx` — same rule applies for environment editor screens.

### Evidence

- `v3/apps/web/src/app/dashboard/projects/[projectId]/configuration/page.tsx#L518-L565`
- `v3/apps/web/src/app/dashboard/projects/[projectId]/configuration/environments/[environmentId]/page.tsx#L624-L672`

### Known Limitations / Caveats

- Small inline metric chips are allowed when they directly support nearby decisions.
- Temporary exception allowed only for true executive overview pages explicitly requested by product/user.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
