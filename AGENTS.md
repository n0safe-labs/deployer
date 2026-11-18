# AGENTS.md — Repository Operating Guide for AI Agents

This file defines how AI coding agents must operate in this repository. It exists alongside per-app and per-package AGENTS.md files that add local rules. Always read the root AGENTS.md first, then the closest AGENTS.md to where you will work.

> **The MCP repo manager is not in this tree.** `packages/mcp-repo-manager` does not
> exist (the `repo://…` resources and `list-apps`/`docker-up`/`api-db` tools below
> are described from an earlier layout). When a rule below says "use MCP", the
> equivalent is direct: read the `AGENTS.md` chain and the workspace
> `package.json`, inspect with `rg`/`git`, and run the root Bun scripts
> (`bun run lint`, `bun run type-check`, `bun run test`, `bun x turbo run …`).
> Nothing blocks on an unavailable resource — report it instead of retrying.

## Golden Rules (Must Follow)

0) Services are classes with `static live`, never `make*` factories (hard rule)
- **Never write a `make<X>(…)` function factory, `serviceOver(…)`, a `Ports` record, or `implOverPorts(…)`.** The
  project banned this pattern; it is not a stylistic preference. The operator's rule is normative in
  [`docs/architecture/service-implementation-rule.md`](docs/architecture/service-implementation-rule.md).
- Every service is a `Context.Service` tag whose `static readonly live` is the implementation class itself:
  ```ts
  export class FooService extends Context.Service<FooService, FooServiceShape>()('scope/FooService') {
      static readonly live = class FooServiceImpl implements FooServiceShape {
          method(): ReturnType<FooServiceShape['method']> {
              return Effect.gen({ self: this }, function* () {
                  const port = yield* SomePort // yielded HERE, in the method that needs it
                  return yield* port.something()
              })
          }
      }
  }
  ```
  Provide it with `useClass`, or with `useFactory: (…) => new FooService.live({ … })` when it owns state passed as a
  constructor argument with a default. A spec instantiates `new FooService.live(…)`.
- **Pure functions with no collaborators are allowed** (`planLaneDnsRecords`, `toMeshView`, …): they take values and return
  a value. The ban is on factories that build a service shape or hide a class behind a closure.
- Existing `make*` debt is not an excuse: code you add or rewrite must use the class form, and a file you touch that still
  has the pattern should be converted in the same change when it is the service you are editing.
- This applies to every agent and subagent working in this repository, including generated tasks.

1) Always load repo context first
- The historical MCP repo manager (`packages/mcp-repo-manager`, `repo://…`) is **not in this
  tree**. Load the equivalent directly and in this order:
  - `AGENTS.md` (this file) → the target workspace's `AGENTS.md`
  - the target's `package.json` (deps, scripts)
  - `rg`/`find` for the symbol, and `git log`/`git diff` for the change history
- If an MCP tool named below is unavailable, fall back to the file and Bun-script
  equivalent; do not retry a missing tool.

2) Read the nearest AGENTS.md
- For any change inside `apps/<name>/` or `packages/<name>/`, read that folder’s `AGENTS.md`.
- If conflicts exist, local AGENTS.md overrides root only for that scope.

3) Prefer the repo's own tooling over ad-hoc edits
- Where the MCP repo manager is installed, use it to list/create/update targets and dependencies:
  - Tools: `list-apps`, `list-packages`, `show-*-dependencies`, `add-dependency`, `remove-dependency`, `add-script`, `bump-version`, `run-script`, `delete-target` (danger), `list-internal-dependencies`.
- When creating apps/packages, use `create-app` / `create-package` if present; otherwise copy an existing workspace and update the root `package.json` workspaces.

4) Validate changes
- Full gate: `bun check` (runs the root `check` script → `turbo run compile lint test type-check`). Type-check alone: `bun check --no-script` (Bun's built-in checker; it ignores the `check` script). Lint alone: `bun lint`.
- **Never invoke `eslint` or `tsc` directly** (not `bunx eslint`, `npx tsc`, `bunx tsc --noEmit`). The scripts carry the right memory flags, build order (`build:types` first) and per-workspace config; raw CLIs skip those and give misleading or out-of-memory results.
- Scoped to one workspace: `cd apps/<name> && bun lint` / `bun run type-check`, or `bun run <app> -- lint`.
- For graph-impacting changes (dependencies, versions), also check reverse dependents via `repo://graph/used-by/{name}`.

4b) Run every lint / type-check / test / build through Turbo (cache)
- Never run these per-workspace with `bun run <script>` or `cd <ws> && …` when Turbo can run them: Turbo's cache only helps tasks it executes.
- Scope with `--filter`, never run the whole repo for a local change: `bun x turbo run lint type-check test --filter=@deployer/<name>`.
- Merge several tasks into ONE invocation (`turbo run lint type-check test --filter=…`) so Turbo schedules them in parallel and in dependency order; do not chain separate `turbo run` calls.
- Multiple targets: repeat `--filter` (`--filter=@deployer/api-fleet --filter=@deployer/api-shared`); add `...` to include dependents (`--filter=...@deployer/<name>`) or `--affected` for everything changed.
- **Never loop** (`for p in …; do turbo run … --filter=$p; done`, `xargs`, `&&` chains): one `turbo run` process per target defeats scheduling and re-pays Turbo's startup each time. Always ONE process with every target as a repeated `--filter`.
- **Do not pass `--concurrency`** by default. Turbo's default parallelism is right and `--concurrency=1` serialises everything, which is much slower. The test workers are already capped by the vitest config. Only lower it after an actual out-of-memory failure, and then to `2` before `1`.
- Pass test args after `--` (`turbo run test --filter=@deployer/<name> -- <file>`). Don't use `--force` or `--no-cache` unless diagnosing a cache problem.
- Package names come from each workspace's `package.json`; verify with `repo://packages` before guessing a filter.

5) Documentation is mandatory
- If you add new concepts, patterns, or workflows, update documentation in the same change: the nearest `AGENTS.md` and the page that answers the question (e.g. `docs/architecture/16-web-data.md` for loader/cache, `docs/architecture/17-console-contracts.md` for console primitives). A new concept without its doc is incomplete.
- The console's operating contracts (URL grammar, `DataTableShell`, page frame/fallback and PPR holes, dialog tiers, capability gates, node metric history, focus/panes) are in [`docs/architecture/17-console-contracts.md`](docs/architecture/17-console-contracts.md). Read it before building or changing a dashboard route; `apps/web/UI-PRINCIPLES.md` is the review bar.

6) Immediate error recovery for MCP actions
- When using the MCP Repo Manager tools/resources and an error occurs, you must immediately attempt to fix it and retry.
- Apply the smallest corrective action first (e.g., adjust parameters, create a missing script via `add-script`, add a missing dependency with `add-dependency`, run `docker-up` if a service is required) and retry up to 2 times.
- Use `repo://changes` and `repo://diff-summary/{path}` to understand pending changes; use `repo://commit/plan` and the `commit-plan` prompt to validate before committing.

## Development Workflows

- Default dev:
  - `bun --bun run dev` (docker-orchestrated full stack) or local equivalents as documented
  - For scripts within a target, prefer `run-script` MCP tool to execute `package.json` scripts.
- Build & test:
  - `bun --bun run build`
  - `bun --bun run test` or `bun --bun run test:coverage`
- Package declarations:
  - `bun --bun run build:types` — turbo task `build:types`; emits `dist/types/**` for workspace packages (dependency-ordered via `^build:types`)
  - `bun --bun run watch:types` — root script only: `turbo watch build:types` (not a turbo task)

## Commit Policy

- Use conventional commit style with scopes that reflect the feature area, for example:
  - `feat(mcpRepoManager): Add list-agents tool`
  - `fix(webRouting): Resolve route gen race`
- Keep commits focused and logically grouped.

### Git Hooks (`.husky/`, activated via `core.hooksPath`)

- `pre-commit` — `turbo run lint type-check test --filter='[HEAD]'` on packages touched by staged changes. Skipped during rebase/merge. Bypass with `git commit --no-verify` only for WIP commits that never get pushed.
- `pre-push` — `bun --bun run check -- --affected` (full compile → lint → test → type-check gate).
- Enable once per clone: `git config core.hooksPath .husky` (the tracked root `.gitconfig` already sets it for clones that include it).

## Safety and Boundaries

- Do not remove or rename workspace packages without an explicit instruction and confirmation flag when using tools like `delete-target`.
- Avoid direct edits to generated files—use the documented generators.
- Treat environment and deployment configs with extra caution; update docs when changing them.
- In `v3/`, do not keep temporary compatibility layers (legacy files, alias exports, shim wrappers, duplicate entrypoints).
- For structural or concept changes in `v3/`, update all affected imports/tests/docs in the same change set and remove old files immediately.

## Quickstart Checklists

Context bootstrap (always):
- [ ] Fetch `repo://summary`
- [ ] Fetch `repo://apps` and `repo://packages`
- [ ] Fetch `repo://agents` and open relevant AGENTS.md files

Change planning:
- [ ] Inspect target `package.json`
- [ ] Inspect deps via resource templates
- [ ] Check graph uses/used-by

Execution:
- [ ] Apply changes via MCP tools
- [ ] Type-check and test
- [ ] Update documentation as needed

This repository expects disciplined, tool-driven changes to maintain consistency and reliability.

## Lint and format entry points

Both run Bun's built-in tools; no workspace invokes the ESLint or Prettier CLI.

| Command | What it does | Mutates files |
|---|---|---|
| `bun run lint` | `bun lint --no-script --type-aware` in every workspace | no — CI and `check` use this |
| `bun run lint:fix` | `bun lint --no-script --fix --type-aware` in every workspace | yes |
| `bun run lint:fix+` | `bun lint --no-script --fix-suggestions --type-aware` in every workspace | yes |
| `bun run format` | `bun fmt` in every workspace | yes |
| `bun run format:check` | `bun fmt --check` in every workspace | no |

- **Per workspace**: `bun run lint`, `bun run lint:fix`, `bun run lint:fix+`,
  `bun run prettify`, `bun run format`, `bun run format:check`. Turbo tasks are
  `lint`, `lint:fix`, `lint:fix+`, `prettify`, `format:check`.
- **Lint policy** lives in each workspace's `eslint.config.ts`; the shared rules
  are in `tooling/eslint` (`@n0safe-labs/config-eslint`). `bunfig.toml` holds only
  repo-wide lint defaults (`allowUnsupported`, ignore patterns) — never a rule
  that duplicates a config file.
- **Format policy** lives in `tooling/prettier` plus each workspace's
  `.prettierrc.ts`; `bun fmt` reads that chain directly. Do not add a `[fmt]`
  section to `bunfig.toml` — it would override those files.
- **Never name a script `fmt`** (or `lint`), because `bun fmt` / `bun lint`
  delegate to a script with that name and would run it instead of the tool.
- `tooling/eslint` and `tooling/prettier` must be built (`build:types`) before
  lint or format: their configs are imported from `dist/`, which `turbo.json`
  encodes as `dependsOn`.

## Mandatory MCP Tools by Area

Repo-wide (always):
- Resources: `repo://summary`, `repo://apps`, `repo://packages`, `repo://agents`
- Readiness: `repo://commit/plan` or `commit-plan` prompt (lint → type-check → build)
- Docker orchestration: `docker-up { mode: dev|prod, target: api|web|all }` (do not use `docker compose down`)
- Utilities: `list-agents`, `list-internal-dependencies`, `run-script`, `add-script`, `add-dependency`, `remove-dependency`, `bump-version`

API tier (apps/api):
- `auth-generate` — regenerate auth schema/types after any auth configuration changes
- `api-db { action: generate|push|migrate|seed|reset|studio }` — database lifecycle

Web (apps/web):
- Use `run-script` to execute `dr:build` (and `dr:build:watch`) after route changes
- Start stack via `docker-up { target: web }` as needed

UI (packages/ui):
- `ui-add { components: [...] }` — add Shadcn components to the shared UI library

General packages:
- Prefer `run-script` for local scripts, `bump-version` for versioning, and `list-internal-dependencies` to assess impact before changes.

## Enhanced MCP Tools for LLM Access

### Database Access
- Tool: `db-execute-query` - Run SELECT queries on dev DB via Drizzle, return rows.
- Resource: `repo://db/schema` - List tables/columns from schema.

### Testing
- Tool: `run-tests` - Execute Vitest on targets with coverage.
- Resource: `repo://tests/results/latest` - Last test summary.

### Git & History
- Tool: `git-history` - Commit history for paths.
- Resource: `repo://git/blame/{file}:{line}` - Blame info.

### Docker & Runtime
- Tool: `docker-logs-tail` - Tail service logs.
- Tool: `docker-health-check` - Ping /health on services.

### Security & Analysis
- Tool: `scan-vulns` - Bun audit for deps.
- Resource: `repo://code/metrics` - LOC/files metrics.

### Previous Enhancements (API/ORPC/TanStack)
- `api-call-as-role`, `repo://api/keys`
- `repo://api/schema/*`, `api-schema-query`
- `repo://orpc/contracts/*`, `orpc-schema-get`
- `web-tanstack-state`, `repo://web/routes`, `repo://web/tanstack/queries`

Start dev stack with `docker-up { mode: 'dev' }` for runtime tools. See docs/MCP-ENHANCEMENTS-IDEA.md for details.

## Execution Context: Local vs Docker (Dev)

Some tools/scripts are designed to run locally, while others must run inside the development containers.

- Local (host machine):
  - `auth-generate` (apps/api) — generates files from `src/auth.ts`
  - `api-db { action: "generate" | "push" | "migrate" }` (apps/api) — uses local Drizzle CLI and project files
  - `ui-add` (packages/ui) — installs UI components and updates files
  - `run-script` for `type-check`, `lint`, and build commands that do not require running services

- Inside Docker (dev containers):
  - `api-db { action: "seed" }` — seeds the database; should run against the dev database container
  - Any command that relies on container networking (e.g., services on `api:3001`)

How to run inside Docker:
- Prefer starting the stack with `docker-up { mode: "dev", target: "api" }` and then interact via service scripts.
- For interactive commands, use the provided root scripts, e.g.:
  - `bun --bun run dev:api:run` — starts a shell inside the API dev container
  - Once inside, run `bun --bun run db:seed` or the equivalent script

Rule of thumb:
- If a command writes to the workspace (generates code/config), run it locally unless it needs container services.
- If a command depends on database/service availability (like seeding), run it inside the dev containers.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
