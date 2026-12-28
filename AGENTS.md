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
- Full gate: `bun check` (runs the root `check` script → `turbo run compile lint test type-check`). Type-check alone: `bun check --no-script` (Bun 1.5's built-in checker; it ignores the `check` script and does not compile, lint or test). Lint alone: `bun lint`.
- **Never invoke `eslint` or `tsc` directly** (not `bunx eslint`, `npx tsc`, `bunx tsc --noEmit`). The scripts carry the right memory flags, build order (`build:types` first) and per-workspace config; raw CLIs skip those and give misleading or out-of-memory results.
- Scoped to one workspace: `cd apps/<name> && bun lint` / `bun run type-check`, or `bun run <app> -- lint`.
- For graph-impacting changes (dependencies, versions), also check reverse dependents via `repo://graph/used-by/{name}`.

4b) Run every lint / type-check / test / build through Turbo (cache)
- Turbo is the default **when you are the only writer**. In a multi-agent / constrained-memory session, use rule 4c instead: one workspace, `bun check --no-script` (type-check only), no fan-out.
- Never run these per-workspace with `bun run <script>` or `cd <ws> && …` when Turbo can run them: Turbo's cache only helps tasks it executes.
- Scope with `--filter`, never run the whole repo for a local change: `bun x turbo run lint type-check test --filter=@deployer/<name>`.
- Merge several tasks into ONE invocation (`turbo run lint type-check test --filter=…`) so Turbo schedules them in parallel and in dependency order; do not chain separate `turbo run` calls.
- Multiple targets: repeat `--filter` (`--filter=@deployer/api-fleet --filter=@deployer/api-shared`); add `...` to include dependents (`--filter=...@deployer/<name>`) or `--affected` for everything changed.
- **Never loop** (`for p in …; do turbo run … --filter=$p; done`, `xargs`, `&&` chains): one `turbo run` process per target defeats scheduling and re-pays Turbo's startup each time. Always ONE process with every target as a repeated `--filter`.
- **Do not pass `--concurrency`** by default. Turbo's default parallelism is right and `--concurrency=1` serialises everything, which is much slower. The test workers are already capped by the vitest config. Only lower it after an actual out-of-memory failure, and then to `2` before `1`.
- Pass test args after `--` (`turbo run test --filter=@deployer/<name> -- <file>`). Don't use `--force` or `--no-cache` unless diagnosing a cache problem.
- Package names come from each workspace's `package.json`; verify with `repo://packages` before guessing a filter.

4c) Memory budget — one workspace, one command (hard rule for agents/subagents)
- This host OOM-restarts when several agents run builds/tests at once. **Run exactly ONE validation command at the end of your change, in the workspace you touched:**
  `cd apps/api/tier/<svc> && bun check --no-script` (or `cd packages/<x> && bun check --no-script`).
  `bun check --no-script` is Bun 1.5's built-in type checker; it does not compile, lint or test. The full gate is the root `bun check` script (`turbo run compile lint test type-check`).
- Never invoke `tsc`, `eslint`, `bunx tsc`, `npx tsc`, or `eslint` directly. Use `bun check --no-script` for type-check and `bun lint` (not `bun lint --no-script` plus eslint) for lint alone.
- Do **not** use `turbo run` with more than two `--filter`s, `--continue`, `--affected`, or a repo-wide filter while other agents are working. Do not run a second build/test until the first finishes.
- If a command is killed by the OOM killer or the host restarts, report it; do not retry it repeatedly or start more parallel validations. Prefer running the single affected workspace, then leave the cross-package gate to integration.
- Subagents: one agent = one workspace. If your change spans packages, validate the owner workspace once and report the dependents you could not check.

5) Documentation is mandatory
- If you add new concepts, patterns, or workflows, update documentation in the same change: the nearest `AGENTS.md` and the page that answers the question (e.g. `docs/architecture/17-console-contracts.md` for console primitives, `docs/architecture/19-file-structure.md` for placement). A new concept without its doc is incomplete.
- Placement questions ("where does this file go?") are answered by [`docs/architecture/19-file-structure.md`](docs/architecture/19-file-structure.md); do not invent a new folder to avoid deciding.
- The console's operating contracts (URL grammar, page frame/fallback, dialog tiers, capability gates, node metric history, focus/panes) are in [`docs/architecture/17-console-contracts.md`](docs/architecture/17-console-contracts.md). Read it before building or changing a dashboard route; [`apps/dashboard/DESIGN.md`](apps/dashboard/DESIGN.md) is the review bar.

6) Immediate error recovery for MCP actions
- When using the MCP Repo Manager tools/resources and an error occurs, you must immediately attempt to fix it and retry.
- Apply the smallest corrective action first (e.g., adjust parameters, create a missing script via `add-script`, add a missing dependency with `add-dependency`, run `docker-up` if a service is required) and retry up to 2 times.
- Use `repo://changes` and `repo://diff-summary/{path}` to understand pending changes; use `repo://commit/plan` and the `commit-plan` prompt to validate before committing.

### File structure

Placement rules, with the per-tree exceptions, live in [`docs/architecture/19-file-structure.md`](docs/architecture/19-file-structure.md). Invariants:

- **One folder = one scope.** A folder holds the files of a single concept, and a test spec stays beside its subject (the pair moves together). A second concept gets a sibling folder, not a loose file.
- **Scope folder before new top-level dir.** A new concern belongs under the scope folder that already owns it; a new top-level folder needs a reason the existing scopes cannot carry.
- **Never `a/a/`.** A folder repeating its parent's name has no scope of its own — the files belong one level up.
- **Deep imports, barrels only where load-bearing.** Import the file that exports the symbol; keep an `index.ts` when something pins it (`package.json` `exports`, a public surface), never just to shorten a path.
- **Pinned entries never move.** `src/index.ts`, `main.ts`, `app.module.ts` and every path named in an `exports` map are entry points: renaming them breaks consumers and CI.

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

- `pre-commit` — resolves staged packages from the nearest `package.json`, then runs one Turbo `type-check` for those packages and their dependencies, one Turbo `test` for the staged packages, Bun 1.5 staged format check (`bun fmt --check --staged`), and staged lint via an explicit JS/TS file list (`bun lint --no-script --type-aware`; root-level `bun lint --staged` is avoided). Skipped during rebase/merge. Bypass with `git commit --no-verify` only for WIP commits that never get pushed.
- There is no `pre-push` hook; run the full repo gate (`bun check`) before pushing.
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

Bun 1.5 provides the toolchain: `bun lint`, `bun fmt` and `bun check` are built-in commands, and no workspace script calls the ESLint or Prettier CLI. Full adoption notes: [`docs/bun-1.5.md`](docs/bun-1.5.md).

Every workspace manifest under `apps/**`, `packages/**`, `tooling/**` and `samples/**` defines the same primary lint, format and type-check scripts (additional task-specific scripts may remain):

| Script | Command | Mutates files |
|---|---|---|
| `lint` | `bun lint --no-script --type-aware` | no — CI and `check` use this |
| `lint:fix` | `bun lint --no-script --fix --type-aware` | yes |
| `lint:fix+` | `bun lint --no-script --fix-suggestions --type-aware` | yes |
| `format` | `bun fmt .` | yes |
| `format:check` | `bun fmt --check .` | no |
| `type-check` | `bun check --no-script` | no |

- **Per workspace**: `bun run lint`, `bun run lint:fix`, `bun run lint:fix+`,
  `bun run format`, `bun run format:check`, `bun run type-check`. Two special
  cases prepare generated inputs first: `apps/dashboard` runs the
  declarative-routing build before `bun check --no-script`, and `apps/doc` runs
  `next typegen` first.
- **Root scripts**: `bun run lint`, `bun run lint:fix`, `bun run lint:fix+`,
  `bun run format`, `bun run format:check` and `bun run type-check` delegate to
  the Turbo tasks `lint`, `lint:fix`, `lint:fix+`, `format`, `format:check` and
  `type-check`.
- **Staged root scripts**: `bun run lint:staged`, `bun run format:staged` and
  `bun run format:check:staged` operate on staged files. `lint:staged` passes
  explicit staged JS/TS files to `bun lint --no-script --type-aware` because
  root-level `bun lint --staged` loads every workspace config and is unreliable
  here. The `pre-commit` hook runs the same staged format check and explicit-file
  lint, plus Turbo type-check/test for staged packages.
- **Bun 1.5 check and tests**: `bun check --no-script` is the built-in type
  checker (use `bun check -i` for incremental; incremental/composite projects
  write `tsconfig.bun-check.tsbuildinfo`, ignored by `*.tsbuildinfo`). `--staged`
  and `--changed` select changed files for lint/format; `--no-follow-imports` is
  available for lint/check runs that should stop following imports. Root scripts
  `test:bun-1-5` (`bun test scripts/__tests__/bun-1-5-vitest.test.ts`) and
  `check:bun-1-5` (`bun --bun scripts/check-bun-1-5.ts`) are wired into CI.
- **Lint policy** lives in each workspace's `eslint.config.ts`; the shared rules
  are in `tooling/config-eslint` (`@deployer/config-eslint`, wrapping
  `@n0safe-labs/config-eslint` from `vendor/tooling/eslint`). `bunfig.toml` holds only
  repo-wide lint defaults (`allowUnsupported`, ignore patterns) — never a rule
  that duplicates a config file.
- **Format policy**: the root `prettier.config.ts` is the source of truth; do not
  add a `[fmt]` section to `bunfig.toml` — it would override that file. Do not add
  new workspace Prettier config overrides.
- **Never name a script `fmt`** (or `lint`), because `bun fmt` / `bun lint`
  delegate to a script with that name and would run it instead of the tool.
- `tooling/config-eslint` must be built (`build:types`) before lint: its configs
  are imported from `dist/`, which `turbo.json` encodes as `dependsOn`.

## Mandatory MCP Tools by Area

Repo-wide (always):
- Resources: `repo://summary`, `repo://apps`, `repo://packages`, `repo://agents`
- Readiness: `repo://commit/plan` or `commit-plan` prompt (lint → type-check → build)
- Docker orchestration: `docker-up { mode: dev|prod, target: api|web|all }` (do not use `docker compose down`)
- Utilities: `list-agents`, `list-internal-dependencies`, `run-script`, `add-script`, `add-dependency`, `remove-dependency`, `bump-version`

Schema / database (packages/schema):
- `bun --cwd packages/schema run db:global:generate` — generate a global migration into `migrations/global` (the runtime migrator reads that directory; there is no journal)
- `bun --cwd packages/schema run db:local:generate` — generate the local SQLite migration
- `db:push` / `db:studio` exist there too. `auth:generate` is gone on purpose: the Better Auth tables are hand-maintained in `packages/schema/src/global/identity/auth.ts`.

Web (apps/dashboard):
- `bun --cwd apps/dashboard run dev` (or the `@deployer/dashboard` workspace script) for the console alone
- The browser calls `/api/*`; `next.config.ts` rewrites it to `API_URL`, so start the API/compose stack when a screen needs data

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

Start dev stack with `docker-up { mode: 'dev' }` for runtime tools.

## Execution Context: Local vs Docker (Dev)

Some tools/scripts are designed to run locally, while others must run inside the development containers.

- Local (host machine):
  - `bun --cwd packages/schema run db:global:generate | db:local:generate` — the Drizzle toolchain moved into the schema package; there is no `apps/api` config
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

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **deployer** (64480 symbols, 167685 relationships, 892 execution flows).

> Index stale? Run `node .gitnexus/run.cjs analyze --index-only` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? Bootstrap with `npx`, `bunx`, or `pnpm dlx` — e.g. `bunx gitnexus@latest analyze` (npm 11 npx crash; #1939).

## Always Do

- **MUST run impact before editing.** Use `impact({target: "symbolName", direction: "upstream"})` or `node .gitnexus/run.cjs impact "symbolName" --direction upstream --repo .`; report callers, processes, and risk. Never substitute grep for graph analysis.
- **MUST analyze graph changes before committing.** Use `detect_changes({scope: "all"})` (MCP) or `node .gitnexus/run.cjs detect-changes --scope all --repo .` (CLI fallback). `partial: true` or `truncated: true` is not a clean check — a zero means unseen, not unaffected; re-run it. For regression review: `detect_changes({scope: "compare", base_ref: "rewrite-v3"})` or `node .gitnexus/run.cjs detect-changes --scope compare --base-ref "rewrite-v3" --repo .`.
- MUST warn on HIGH/CRITICAL `risk` pre-edit; never use `riskSharedAxes` to waive a HIGH/CRITICAL `risk` warning. Compare File/symbol: MCP File omits axes; Graph-RAG expands File.
- **MUST treat `risk: UNKNOWN` as unresolved, not as low.** An empty caller set is not evidence the symbol is unused — it can also mean the callers are not resolvable by the index (plain-object property access, dynamic dispatch, cross-language calls). `impact` pairs `UNKNOWN` with a `riskNote` saying so. Confirm with a text search before treating the symbol as safe to change or delete; do not proceed on the strength of a zero.
- **MUST use `query({search_query: "concept"})` for concepts/flows, `context({name: "symbolName"})` for a named symbol, or `impact` for blast radius, on read-only callers, dependencies, imports, or execution flow.** Graph first; text search only for empty/`UNKNOWN`/literals.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method before MCP/CLI impact analysis.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis, and never read `UNKNOWN` as an all-clear — it means the walk could not answer, which is the one verdict that requires confirming by other means.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit before MCP/CLI graph change analysis.

## Resources

| Resource | Use for |
| --- | --- |
| `gitnexus://repo/deployer/context` | Codebase overview, check index freshness |
| `gitnexus://repo/deployer/clusters` | All functional areas |
| `gitnexus://repo/deployer/processes` | All execution flows |
| `gitnexus://repo/deployer/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
| --- | --- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->
