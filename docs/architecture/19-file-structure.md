# 19 — File structure convention

> **Status:** canonical — every new file and folder follows this page; area `AGENTS.md` files carry the local digest.
> **Answers:** where a new file goes, when a folder becomes a scope folder, what a move costs, and which paths are pinned.

This page owns placement only; console behavior is [17](./17-console-contracts.md), service anatomy [05](./05-service-anatomy.md), the service split [04](./04-services-and-bff.md).

## 1. The hierarchy principle

**One folder = one scope.** A scope is a concept with an owner: `domains/tree`, `modules/fleet`, `lib/format`. Every file in it serves that concept, and the folder name answers "who owns this?".
Two unrelated concepts sharing a directory is a defect, not a style preference: the next reader cannot tell which import path is the owner, and a test spec ends up beside the wrong subject.

Two cures, nothing else:

| Cure | Shape | Use when |
|---|---|---|
| Scope folder | `<parent>/<scope>/` | the files share a concept and will be imported together |
| Pair folder | `<dir>/<name>/<name>.ts` | siblings are unrelated and each file has its own spec |

Flat is correct below the thresholds in §7. A folder with four cohesive files does not need a subfolder.

## 2. Dashboard (`apps/dashboard`)

### 2.1 A route folder is Next's, not ours

`src/app/<route>/` keeps Next's file conventions flat and nothing else:

| File | Role |
|---|---|
| `page.tsx` | the route |
| `layout.tsx` | segment shell |
| `error.tsx` / `loading.tsx` | boundary pair |
| `route.ts` | route handler (`app/api/[...path]/route.ts`, `app/health/route.ts`) |
| `route.info.ts` | the typed-builder input, read by `src/routes/index.ts` |

UI for the route goes in `_components/<scope>/` — local by default; a component a second route imports moves to `components/` or `packages/ui`. A route with three clusters splits: `app/(app)/builds/_components/{artifacts,builds,registry}/`. A route with four files stays flat: `app/(app)/fleet/_components/*.tsx`. Renaming a reserved file does not move a component; it removes the route. A component placed beside `page.tsx` is also a defect: the route folder becomes a second component library with no owner.

### 2.2 `src/domains/<domain>/`

A domain root keeps only its entry modules — `endpoints.ts`, `hooks.ts`, `invalidations.ts`, `model.ts` / `models.ts` where the domain has one; any other file is a defect. Everything else is a named folder. The slot list is the default, not a mandate to unfold an existing folder: a domain with several hook modules keeps `hooks/` instead (`domains/tree/hooks/`).

| Real shape | What it proves |
|---|---|
| `domains/tree/{core,hooks,network,schema,mutations,components}/` | one domain, each concern in its own folder |
| `domains/releases/{endpoints.ts,hooks.ts,invalidations.ts,models.ts}` plus `{core,hooks,models,components}/` | entry files stay at the root; their parts live below |
| `domains/email/{endpoints.ts,hooks.ts,invalidations.ts}` | below threshold: three entry files, no folder |
| `domains/fleet/models/` (nine models, each with its spec) | homogeneous: all models, one concept, may stay flat |

A second hook module or a second formatter at the domain root is the failure: two files claim the same role and callers pick arbitrarily.

### 2.3 `src/lib/<scope>/`

Zero flat files at the `lib` root; only `README.md`. Each concern is a folder: `api`, `auth`, `errors`, `format`, `nav`, `offline`, `orpc`, `query`, `state`, `system`, `url-state`.

Inside a scope the same ladder applies. `lib/api/` stays flat where it can: two loose files (`api-url.ts`, `site-url.ts`) beside two flat subject/spec pairs (`api-outage.ts`, `api-proxy.ts`). `lib/format/` grew subfolders (`bytes-number/`, `text-humanize/`, `time/`) because the concerns are independent.
`lib/utils.ts` is the anti-pattern this rule exists to prevent: every unrelated helper acquires one import path and one test file.

URL state lives in `lib/url-state/` (`search-params/`, `use-search-param.ts`, `NuqsProvider.tsx`). `lib/query/` is the TanStack wrapper surface and nothing else.

### 2.4 `src/routes/` and `src/middlewares/`

| File | Owner | Rule |
|---|---|---|
| `routes/index.ts` | declarative-routing | generated; never hand-edit; regenerate instead |
| `routes/makeRoute.tsx` | hand | typed route factory |
| `routes/hooks.ts` | hand | `useSearchParams`, `useSearchParamState`, `usePush` |
| `routes/coerce-search.ts` | hand | search coercion |
| `routes/openapi.ts`, `openapi.template.ts` | hand | OpenAPI emit |

Editing `routes/index.ts` is lost on the next generation and silently drops the route typed elsewhere.

`middlewares/gates/` holds one module per gate (`WithAuth.ts`, `WithEnv.ts`, `WithHeaders.ts`, `WithHealthCheck.ts`, `WithLegacyRedirects.ts`, each with its `.spec.ts` beside it). `middlewares/utils/` applies the pair-folder rule from §5 to the dashboard's own helpers: `utils/stackMiddlewares/stackMiddlewares.ts`, `utils/matcher/matcher.ts`, `utils/redirects/redirects.ts`, each with its `.spec.ts`. `src/proxy.ts` composes the order. A gate added inline in `proxy.ts` is untestable and invisible to the stack tests.

## 3. API (`apps/api`)

### 3.1 The module dir is the scope

`tier/<svc>/src/modules/<module>/` is the whole scope. Its root keeps the module file and the module's own wiring; everything else is grouped by role.

```
modules/<module>/
  <module>.module.ts
  <module>.ports.ts | <module>.failures.ts | <module>.errors.ts
  controllers/
  services/
  repositories/
  rules/
  ports/
```

Real examples: `tier/fleet/src/modules/fleet/{fleet.module.ts,controllers,repositories,services}/`; `tier/project/src/modules/project/{project.module.ts,project.failures.ts,controllers,repositories,services,domain}/`; `tier/node-agent/src/modules/mesh/rules/`; `tier/runtime/src/modules/deployment/ports/`. `models/` joins the role list when the module owns read shapes distinct from its contract DTOs.

**Never `module/module/`.** A folder repeating the parent's name owns nothing — its files belong one level up. The doubled path hides the real scope and gives the same concept two import paths.

Pair-fold a cluttered module dir once it holds ≥3 unrelated pairs; below that threshold a **new** file sits beside its subject, so a `services/` folder created for one file is still noise. The tree is mid-migration toward pair folders: `tier/project/src/modules/project/services/` already keeps `env-resolver/`, `project/` and `webhook/` for single pairs beside flat logic files, and that mix is expected. The threshold only decides where new files go — an existing pair folder is never unfolded during a cleanup.

### 3.2 Shared concepts live once

`apps/api/shared/src/core/<scope>/` — `authz`, `modules`, `observability`, `orpc`, `utils`, `readiness`, `middlewares` — is the only home for a concept two tiers need. A per-tier copy is a defect: both copies pass their own tests while their behavior drifts.

Outside `core/`, the `shared/src` root keeps only package entries: `auth.ts` (`exports "./auth"`, knip entry), `server/` (`exports "./server"`), `config/`, `e2e-harness/`. A new concept at that root needs an `exports` entry and a knip entry; a new concept in `core/` needs neither.

Decision:

| The concept is… | Home |
|---|---|
| used by two or more tiers | `shared/src/core/<scope>/` |
| used by one tier, several modules | `<tier>/src/core/` |
| one module's rule | `modules/<module>/rules/` |
| one module's persistence | `modules/<module>/repositories/` |

### 3.3 Composition root is pinned

`main.ts` and `app.module.ts` stay at `<svc>/src/`; the BFF uses `bff.module.ts` for the same role (`tier/bff/src/bff.module.ts`). They are wired by `package.json` (`"main": "src/main.ts"`, `"start": "bun --bun src/main.ts"`), by `infra/docker/builder/api/Dockerfile.api.prod`, and by knip's `src/main.ts` entry. Renaming them produces a container that cannot start (`bun src/main.ts` missing) and a knip report that treats the whole app as dead code.

## 4. Packages (`packages/<pkg>`)

Most packages keep `src/` with `src/index.ts` as the root entry. The `modules/<feature>` contracts packages differ; their source root is the package root.

| Package | Layout |
|---|---|
| `@deployer/bff-contracts`, `@deployer/fleet-contracts`, `@deployer/identity-contracts` | root `index.ts` + `modules/<feature>/`, one folder per feature |
| `@deployer/contracts-common` | `src/` with flat homogeneous schema files |
| `@deployer/contracts-entities` | `src/index.ts` + `contracts/`, `entities/`, `types/` |
| `@deployer/runtime-sdk` | `src/index.ts` + `src/transport/` |

In `@deployer/fleet-contracts` each `modules/<feature>/index.ts` is the public surface the package `index.ts` re-exports; `@deployer/bff-contracts` names one file per feature instead (`modules/access/access.ts`), and the package `index.ts` imports that file. The invariant is the path, not the filename: whatever path the package `index.ts` and the `exports` map name is the public surface, and that path is never renamed.

The `exports` map is closed. It is either explicit (`@deployer/bff-contracts` lists `./modules/access`, … and the wildcard `./modules/setup/*`) or wildcard (`@deployer/fleet-contracts` `"./*"` maps to `./*.ts`). Explicitly named entries never move: `@deployer/auth` `"./server"` maps to `src/server/index.ts`; `@deployer/schema` `"./service/*"` maps to `src/service/*/index.ts`.

Wildcard subpaths pin the suffix. `@deployer/schema/global/project/deployment` is `packages/schema/src/global/project/deployment.ts`; renaming the file breaks every caller at runtime, not at compile time, because the specifier is just a string. `bun run check:package-subpath-imports` is the gate that finds those.

## 5. Pair folders and test co-location

When a directory holds unrelated siblings, fold each subject with its spec: `<dir>/<name>/` holds `<name>.ts` and `<name>.spec.ts`. Keep the full dotted stem: `foo.bar.ts` to `foo.bar/foo.bar.ts`, never `foo/foo.bar.ts`.

Real pair folders: `apps/api/shared/src/core/utils/deployer-version/deployer-version.ts` (+ `.spec.ts`), `apps/api/shared/src/core/authz/role-catalog/role-catalog.ts`, `packages/mesh/service/src/peer-contract/peer-contract.ts`.

Specs always travel with their subject. A spec left behind still runs against the old path — or stops testing the subject without failing CI.

| Tree | Spec convention |
|---|---|
| dashboard logic | `*.spec.ts` beside subject; `vitest.config.mts` includes `src/**/*.spec.ts` |
| dashboard components | `test/components/**/*.spec.tsx`; no `.spec.tsx` under `src` |
| api / shared | `*.spec.ts` or `*.test.ts` beside subject; only `apps/api/shared/vitest.config.mts` declares the include for both — the eight `apps/api/tier/*/vitest.config.mts` defer to `createServiceTestConfig({ service })` |
| `packages/ui` | `*.spec.tsx` beside the component — the one place `.spec.tsx` lives under `src` |

`__tests__/` is grandfathered, not a pattern. The real ones:

- API: `shared/src/server/__tests__/`, `shared/src/server/health/__tests__/`, `shared/src/server/preflight/__tests__/`, `shared/src/core/modules/notifications/channels/__tests__/`, `shared/src/core/modules/platform-ingress/services/__tests__/`, `shared/src/core/modules/setup/services/__tests__/`, `shared/src/core/modules/traefik/config-builder/{builders,variables}/__tests__/`, `tier/orchestrator/src/modules/setup-cluster/services/__tests__/`.
- Packages: `packages/config/env/src/__tests__/`, `packages/release/src/__tests__/`, `packages/schema/src/__tests__/`.

No new `__tests__`. (`packages/ui`'s AGENTS still says `__tests__`; follow its tree — `*.spec.tsx` beside the component.)

## 6. Scope folder naming

- **kebab-case** for every folder: `build-servers/`, `url-state/`, `platform-ingress/`.
- **Plural for collections**: `models/`, `services/`, `controllers/`, `repositories/`, `rules/`, `gates/`, `hooks/`, `components/`.
- **Singular for one concept**: `lib/format/`, `lib/auth/`, `domains/tree/network/`.
- **Homogeneous folders may stay flat**: all models, all gates, all formatters — one concept, one owner.
- **Files follow what the tree pins**: Next names verbatim (`page.tsx`), Nest `<entity>.<role>.ts`, dashboard gates `With<Gate>.ts`, generated `routes/index.ts`.

A case-only rename (for example `Tree` to `tree`) passes on macOS and breaks Linux CI: the import path is case-sensitive there, the filesystem here is not.

## 7. Thresholds

Count *direct* files, not nested ones. A homogeneous folder is one concern and is exempt from the moderate/severe row.

| Tree | Moderate | Severe | Action |
|---|---|---|---|
| `apps/dashboard` | ≥10 direct files | ≥15 direct files | new `_components/<scope>/` or a scope subfolder |
| `apps/api` module dir | — | ≥3 unrelated pairs | pair-fold by prefix |
| `packages` | >4 TS files | — | pair-fold (`<name>/<name>.ts` + spec) |

Only the API pair threshold is executable: `scripts/migrate-api-reorg.ts generate` implements it (and skips `controllers/`, `__tests__/`, `e2e/`, `testing/`, and hard-excludes `main.ts`, `app.module.ts`, `bff.module.ts`). It plans a move; it does not gate one.

Dashboard and package thresholds are **convention, reviewed by hand — no gate yet**. `check:package-subpath-imports`, `check:quality-ratchet` and `check:test-ratchet` check imports and debt, not file counts.

> **ponytail:** the numbers are review aids, not policy. Nothing fails CI when a directory crosses 15 files; the next reviewer is the enforcement. Add a gate only if directories keep crossing the line after review.

## 8. Barrels

Deep imports are the default: import the file that exports the symbol. A barrel is allowed only where it is already load-bearing.

| Barrel | Why it survives |
|---|---|
| `src/routes/index.ts` | generated builder surface; the only valid import point for routes |
| `lib/orpc/index.ts` | oRPC client + TanStack utils; one contract client per app |
| `lib/auth/index.ts` | session-aware auth client surface |
| `lib/query/index.ts` | TanStack wrapper surface only (`export * from './tanstack'`) |
| `lib/format/index.ts` | one formatter surface across the console |

Outside the dashboard, a barrel is an `exports` entry: `apps/api/shared/src/server/index.ts`, `packages/auth/src/server/index.ts`, `packages/contracts/fleet/modules/<feature>/index.ts`. (`lib/url-state/index.ts` is the URL-state surface documented in `lib/README.md`; it is not a precedent for new barrels.)

## 9. Boundaries and pins

Never move:

- Next reserved files (`page.tsx`, `layout.tsx`, `error.tsx`, `loading.tsx`, `route.ts`) and `route.info.ts`.
- Generated `src/routes/index.ts`.
- Any path named in a package `exports` map — `src/index.ts`, `src/server/index.ts`, `modules/<feature>/index.ts`.
- `main.ts`, `app.module.ts`, `bff.module.ts`.
- Files a Dockerfile pins: the API image runs `bun run start`, whose script is `bun --bun src/main.ts`.
- Depth-anchored filesystem reads: `apps/dashboard/next.config.ts` uses `path.join(__dirname, '../..')`; `packages/e2e-hosted/src/hosted-setup.spec.ts` uses `../../../apps/setup/ui/dist`.

When a move is unavoidable, update every anchor in the same change:

| Anchor | What breaks if missed |
|---|---|
| package `exports` map | runtime `Cannot find module`; the compiler sees only a string |
| `tsconfig` paths (`@/*`, `#/*`) | every import through the alias |
| vitest `include` globs | tests silently stop being collected |
| `knip.config.ts` entries | the moved app reads as dead code |
| `apps/api/shared/nest-roles.ledger.json` | the roles gate reports phantom drift |
| `.abort-signal-baseline.json` | ratchet hashes point at a missing file |
| `.quality-baseline.json`, `.test-baseline.json` | baseline counts shift on an unrelated change |
| Dockerfile `CMD` / `main` field | the container starts with no entry |

## 10. Codemod workflow for any move

Do not hand-move a folder and fix imports with search-and-replace. Use the reference implementation, `scripts/migrate-api-reorg.ts`:

1. **Generate a manifest.** `bun --bun scripts/migrate-api-reorg.ts generate --workspace apps/api/tier/<svc> --out scripts/reorg/<slug>-plan.json` writes `moves: [{from,to,prefix,dir,reason}]` — old path to new path, no edits yet.
2. **Resolve before emitting.** `apply` resolves each specifier against the pre-move tree, then emits the new one in the old style kind: relative stays relative, alias stays alias, type-only stays type-only.
3. **Rewrite every literal kind.** Import/export declarations, `import()`, `import('x')` types, `vi.mock` / `vi.doMock` first arguments, and import-equals `require()`. Non-literal dynamic imports are reported, never guessed.
4. **Gate the result.** `cd apps/api/tier/<svc> && bun check --no-script`; scoped tests `bun x turbo run test --filter=@deployer/<name> -- <file>`; then `bun run check:package-subpath-imports` from the root.
5. **One commit per cluster.** A folder move plus its import rewrite is one reviewable change; a second cluster lands separately.

Outside the API the same discipline applies: a JSON manifest, a resolve-then-emit pass, then the same gates. A regex rewrite hits comments and strings, and a missed dynamic import fails only at runtime, inside whichever container imports it first.

## 11. Future additions: where does this file go?

1. Is it a Next reserved file or `route.info.ts`? It goes in the route folder, flat.
2. Does an existing scope folder own the concept? Put it there, even if the folder is large.
3. Does the owning scope already have a homogeneous folder for this role (`models/`, `gates/`, `hooks/`, `rules/`)? Put it there.
4. Is it a test or a helper for one file? Pair it with that file.
5. Are there ≥3 cohesive files with no owner? Create one scope folder under the current parent; one or two files stay flat beside their subject.
6. Is it a second concept in a route? `_components/<scope>/`.
7. Is it a new top-level area (`apps/<x>`, `packages/<x>`)? Stop and ask. A new top-level folder needs a reason the existing scopes cannot carry.

## 12. Anti-patterns

- `a/a/` — a folder repeating its parent owns nothing.
- `src/utils.ts` or `lib/utils.ts` — a dumping ground with one import path.
- Cross-tier duplicate helpers — fix one copy, the other drifts.
- New `__tests__/` — the grandfathered list in §5 is closed.
- Flat scatter at `src` root — `main.ts`, `app.module.ts`, `src/index.ts` and package entries only.
- Moving a pinned entry to "tidy" a folder — the consumer breaks at runtime.
- A per-tier copy of a shared concept — import from `@deployer/shared/core/<scope>`.
- A barrel added only to shorten a deep import.

## See also

- [04 — Services & BFF](./04-services-and-bff.md), [05 — Service anatomy](./05-service-anatomy.md)
- [17 — Console contracts](./17-console-contracts.md): what a dashboard route must do, once it exists.
- `apps/api/AGENTS.md`, `apps/dashboard/AGENTS.md`, `apps/api/shared/AGENTS.md`, `packages/AGENTS.md`: the local digests of this page.
