# Config-File-in-Repo System — `deployer.yaml`, as built

> **Date:** 2026-11-18 (supersedes the 2026-08-06 proposal)
> **Status:** Implemented. `deployer.yaml` is the **source** for the fields it declares; the UI is read-only for those
> fields. The 2026-08-06 version of this file called the file a "proposal" and the DB the SSOT — that is the opposite of
> what shipped (`DEC-FEAT-4`).
> **Scope:** manifest schema, repository layout, org→project→service inheritance, plan/apply/generate/drift,
> commit-keyed revisions, rollback, trust, and the UI write lock.

Two surfaces exist because they answer different questions:

| Surface | Question | Where |
|---|---|---|
| **Manifest** (`deployer.yaml`) | "What should THIS project be?" — one file, one project, plan/apply against live state | `packages/contracts/project/modules/manifest/` |
| **Config repository** | "What should the PLATFORM be?" — a git repo of org/project/service/environment documents, applied per commit | `packages/contracts/project/modules/config-repo/index.ts` |

Both write through the same store (`ConfigRepoStore.applyProjects`), so the file path and the API path cannot disagree
about what "applied" means (`manifest.service.ts:211-236`).

## 1. The manifest is the source; the UI is the lock

`managedBy: 'file'` is the only value in v1. It means: the repo file is the source and UI writes to the fields it owns
are refused (`packages/contracts/project/modules/manifest/schemas.ts:52-60`). A project that does not want the lock
should not be applied from a file at all.

That refusal is enforced in the services, not in the router:

- **Projects** — a dashboard write (`origin: 'ui'`) to a project whose `metadata.manifest` lock exists returns
  `ProjectConflict` (`project.service.ts:188-215`). The manifest apply path does not go through this method at all: it
  writes through `ConfigRepoStore.applyProjects`. The `origin: 'manifest'` parameter exists but no caller passes it and
  no controller exposes it, so a UI request cannot obtain it (`service.service.ts:160-166`).
- **Services** — same rule for file-managed services (`metadata.customData.manifest.managed === true`),
  `service.service.ts:169-180`; removal is refused for a file-managed service whoever asks
  (`service.service.ts:184-195`).
- **Dependency edges** — add/update/remove check the same service lock (`service.service.ts:1310`, `:1390`, `:1531`);
  network and DNS writes check it too (`service-network.service.ts:315`, `:465`).
- **Which fields are owned** — `configRepo.managed` answers one row per resource (`organization`, `project`,
  `environment`, `service`) with the field names the applied files own; the web page renders that list as a lock
  (`packages/contracts/project/modules/config-repo/index.ts:306-316`, `apps/web/src/app/dashboard/projects/[projectId]/configuration/source/_components/managed-field-lock.tsx`).

The lock is a JSONB marker, not a migration: the manifest is stored at `projects.metadata.manifest` and the service
marker at `services.metadata.customData.manifest` (`apps/api/tier/project/src/modules/project/domain/managed.ts:23-46`).

## 2. Manifest schema (v1)

`apiVersion: deployer/v1`, `kind: Project`. A v2 shape is a new literal in a new module, never a silent widening —
the schema is public surface (`schemas.ts:7-31`).

```yaml
apiVersion: deployer/v1
kind: Project                # default
project:
    name: shop
    baseDomain: shop.example.com   # optional, nullable
environments:                    # optional; default []
    - { name: production, kind: stable }
config:
    managedBy: file              # the only value in v1
    organization: { LOG_LEVEL: info }
    project: { REGION: eu-west }
    services:
        web: { PORT: 3000 }      # keyed by service NAME, so a rename is an explicit diff
preview:                         # optional
    strategy: per-pr             # per-pr | per-branch | disabled
    dependencyMode: create       # reuse | create
    ttlHours: 72
services:
    - name: web
      type: application          # default
      provider: { id: github, config: {} }
      builder: { id: orchestrator, config: {} }
      port: 3000
      env:
          PUBLIC_URL: https://shop.example.com          # literal
          DATABASE_URL: { ref: service, key: DATABASE_URL, service: db }
          STRIPE_KEY: { sync: false }                   # declared, value never read or written
      dependsOn: [api]                                  # shorthand, default policy shared
      dependencies:                                     # rich edges (PROJ-164); wins over the shorthand
          - service: db
            mode: isolated                              # shared | staging | isolated | ephemeral | external
            link: { DATABASE_URL: "${{db.url}}" }       # refs only, never plaintext
            seed: latest-backup                         # none | schema | latest-backup
            lifecycle: destroy                          # destroy | keep
      preview:                                          # per-service preview template (optional)
          backendResolution: { mode: isolated, database: { mode: seeded, seed: { kind: backup } } }
          linkedServices: []
      domains: [shop.example.com]
      volumes: [{ source: data, target: /data, readOnly: false }]
      health: { path: /health, interval: 30, timeout: 5, retries: 3 }
      resourceLimits: { memory: 512m, cpu: "1" }
      preview: { ... }              # the per-service PreviewSourceTemplate, see §3
```

Rules the schema itself enforces (`schemas.ts:300-397`, `:400-597`):

- a service may not depend on itself, and `dependencies` may not name the same service twice;
- a non-`external` dependency must name a service that exists in the same manifest;
- `mode: staging` requires the environment it reuses;
- `mode: external` cannot own teardown (`lifecycle` must be `keep`);
- link values must match `${{…}}` — a plaintext URL/credential is a validation error;
- `ref: 'service'` must name the source service.

`repository` is metadata only (`repo`, `path`, `commit`); the manifest does not own the git-backed store
(`schemas.ts:347-360`).

## 3. Preview dependency strategies

The manifest's per-edge `mode`/`seed`/`lifecycle` and the per-service `preview` template are two views of the same
policy. The execution vocabulary is five modes plus legacy aliases, mapped in
`apps/api/shared/src/core/modules/deployment/preview/dependency-plan.ts:197-217`:

| Mode | Plan action | Owned / torn down | Data |
|---|---|---|---|
| `shared` | `reuse` | never | reuse a long-lived instance (`targetServiceId`, `targetEnvironment`); a resource owned by another run is refused |
| `staging` | `reuse` | never | the dependency's `staging` instance (or the environment named) |
| `isolated` | `create` | run owns it, torn down with the preview | database strategy applies |
| `ephemeral` | `create` | run owns it, torn down with the run | database strategy applies |
| `external` | `link` | never | link an external URL + credential ref; nothing created |
| `linked-preview` (legacy) | → `isolated` | | |
| `fixed` / `derive` (legacy) | → `staging` | | a fixed environment, or one derived from `pullRequestNumber`/`branch` |
| `mock` (legacy) | → `shared` | | a mock service is an already-running instance |

Database strategies (`staging` / `empty` / `seeded`, the last with `seed.kind = schema | backup`) map to four branch
strategies, each with a quota cost (`db-branching.ts:53-60`). This is the **decision library's** model; the wired
executor reads `mode` and `seed` only and has no quota accounting (§ below):

| Strategy | Source | Quota units |
|---|---|---|
| `reuse-staging` | the staging database | 0 |
| `create-empty` | an empty database this run owns | 1 |
| `create-seeded` | a schema/init-script ref | 2 |
| `restore-latest-backup` | newest **succeeded** backup with a stored artifact | 3 |
| `external` | outside the platform | 0 |

The created database name is deterministic — `pv_<slug>_<sha256(runId:dependencyId)>` — so the same run and dependency
reattach instead of creating another (`db-branching.ts:141-153`). A NEW run gets a new name: re-deploying a PR creates a
new database rather than reusing the previous run's. Only engines with a database name (postgres/mysql/mariadb/mongodb)
get one; redis uses a numeric index (`db-branching.ts:130-136`, `:219-220`).

**Link injection.** A plan carries `EnvLink` refs, never values: `{ envVar, from, field }`
(`db-branching.ts:29-40`). The env var defaults to `DATABASE_URL` for a database and `REDIS_URL` for a cache, otherwise
`<SERVICE>_URL`; two dependencies injecting the same name fail unless one declares an explicit `envVar`
(`dependency-plan.ts:480-488`). The env resolver turns the ref into a value at deployment time, so the link layer is
beaten by an explicit value and never emits a plaintext secret (`env-resolver.ts:17-28`, `:392`).

**Two planners, one of them wired.** Do not confuse the decision libraries with the executor:

- `resolveDependencyPlan` is the pure PROJ-164 decision library: five modes, database branching, quota units,
  `claimsFor`/`planTeardown` (`dependency-plan.ts:315`, `:625`, `:637`). It refuses missing targets, cycles, duplicate
  dependencies/links, `production` and out-of-allow-list environments, cross-project and runtime-filtered targets, a
  reused resource owned by another run, and quota overflow (`dependency-plan.ts:141-165`, `:590-607`). **It is not wired
  to execution** — no service calls it to provision anything.
- `buildPreviewRunPlan` is what the GitHub webhook actually runs
  (`apps/api/tier/fleet/src/modules/previews/preview-run-plan.ts:51`). It assembles a run plan from the stored
  `service_dependencies.target_config` of the PR's service: the root is always `isolated`, every other hop keeps the
  mode its edge stores. It refuses a graph it cannot express instead of producing a partial plan — cross-project
  dependencies, an `external` hop (target_config has no `externalUrl` to link), a target that is one mode for one
  consumer and another for a second, and a link that points at two different values
  (`preview-run-plan.ts:62-133`). A service with no dependency edges yields no plan at all ("has no dependency
  topology"), so preview runs exist only for services that declare at least one dependency (`:72-76`).

**The executor.** `deployment.deployPreviewRun` (runtime) consumes that plan (`deployment.service.ts:1578-1640`).
Then, per dependency, in waves:

- creates a run row and a resource ledger **before** the first wave, so teardown and a restart know what the run owns
  (`deployment.service.ts:1646-1665`);
- provisions a database only for an **owned** dependency, where `kind === 'database'` or `seed !== 'none'` — so a
  seeded edge turns even a service-kind dependency into a managed database (`preview-database.ts:122-130`,
  `preview-run.database.ts:93-120`). It creates `pv_<slug>_<hash>`, then either copies the source schema
  (`pg_dump --schema-only`) or restores the newest completed backup; a failure drops only the database that call created
  (`preview-run.database.ts:1-30`);
- claims each resource and refuses one already owned by another live run (`deployment.service.ts:1712-1723`);
- queues only the first wave, and advances a wave only when every owned member succeeded; a failed **required** member
  blocks the rest of the run loudly, an optional one does not (`deployment.service.ts:1946-2035`);
- on a failure, drops the databases this call created (`deployment.service.ts:1827`).

**Links are not resolved by the executor.** `plan.links` is injected into each deployment's runtime environment as-is,
with one exception: a value containing `${{…}}` is replaced by the dependency's `externalUrl` when it has one, and
otherwise **refused** — "the runtime will not inject a reference, and will not fall back to the release value"
(`deployment.service.ts:1842-1872`). So a manifest edge written `link: { DATABASE_URL: "${{db.url}}" }` deploys only
after the value is materialised upstream, and today it fails the run. The env resolver's `${{dep.url}}` expansion is the
deployment-env path, not this one (`env-resolver.ts:392`).

**What is still missing.** `teardownPreviewRun` releases the ledger rows and cancels the run's deployments, but it does
not drop a database the run created; `PreviewDatabaseService.release` is called only on the deploy failure path
(`deployment.service.ts:1827`, `:2057-2135`, `deployment-run.repository.ts:175-193`). The PROJ-164 quota model
(`maxCreated`, `maxQuotaUnits`) exists only in the unwired library.

**A dry-run read-model exists for the same modes.** `POST /services/:id/preview-topology` resolves the graph without
deploying anything, so the UI can show which hops would be created, reused or linked
(`preview-topology.resolver.ts:1-30`, `packages/contracts/project/modules/service/preview-topology/resolve.ts:1-40`).
It does not execute and holds no second policy: it reads the same `backendResolution` and `targetConfig` shapes.

## 4. Repository layout and the one merge rule

```
org/<org>.yaml                    # the organization config level
projects/<p>/project.yaml         # a whole deployerManifestSchema
services/<s>/service.yaml         # a manifestServiceSchema, attached to a project
environments/<e>.yaml             # an environment definition library
```

The patterns are exact (`config-repo/index.ts:130-141`), and a file whose `kind` disagrees with its path is refused
(`config-repo-documents.ts:79-98`). Composition is pure and collects every file error before apply sees anything: a
repository is applied as a unit or not at all (`config-repo-documents.ts:15-19`).

**Inheritance has exactly one rule** — the manifest's `mergeConfigLevels`: organization → project → service, key by
key, a later level wins, `null` removes the key (`manifest-diff.ts:153-164`). The repository does not invent a second
precedence model; the org document is simply the lowest level and a project's own `config.organization` map overrides it
(`config-repo-documents.ts:200-208`, `config-repo/index.ts:42-47`). Service files are appended to the project's
`services` list, and a duplicate name is an error rather than a silent precedence rule
(`config-repo-documents.ts:212-224`). An environment file is a definition library: a project that declares no
environments starts with none (`config-repo-documents.ts:226-234`).

## 5. plan / apply / generate / drift / rollback

| Operation | Surface | Effect |
|---|---|---|
| `plan` | manifest (`POST /projects/:id/manifest/plan`) and config repo (`POST /config-repo/plan`) | **no platform writes**; diff in, diff out plus a `planHash` |
| `apply` | both | writes the diff as one transaction, refuses a stale `expectedPlanHash` |
| `generate` | manifest only | adopt live state into a manifest; secrets as placeholders by default |
| `drift` | both | field **names** only, no side effects |
| `rollback` | config repo only | re-applies a **prior commit**; never rewrites git history |
| `history` / `managed` | config repo only | the revision ledger; the UI write lock |

- **Plan hash is the approval token.** The caller shows the diff, then passes the hash back so the plan it approved is
  the plan that runs (`packages/contracts/project/modules/manifest/plan.ts:30-46`). Apply recomputes and refuses a
  different hash (`manifest.service.ts:201-211`).
- **Apply is one transaction.** Project → environments → services → dependency edges → lock, through
  `ConfigRepoStore.applyProjects` (`config-revision.repository.ts:312-620`).
- **Removal never deletes a resource.** A project/environment/service the file stopped declaring is reported as
  `skipped` with "removal never deletes; remove it here and archive it from the dashboard"
  (`config-revision.repository.ts:607-613`, `manifest-diff.ts:662`, `:1075`). Dependency **edges** are the exception:
  an edge the file no longer declares is deleted, because an edge is not a resource (`config-revision.repository.ts:596-604`).
- **Rollback replays a commit's plan.** The target must be an **ancestor of HEAD** — "a rollback replays history, it
  never rewrites it" (`config-repo.service.ts:430-440`) — and it records a new revision naming the commit re-applied.
- **Apply is idempotent per (commit, planHash).** Re-applying the same commit with the same plan returns
  `applied: false` and the existing revision (`config-repo.service.ts:388-401`; unique index
  `config-revision.ts:64-68`).
- **A dirty tree is refused.** Plan and apply fail with "Commit the change in git first; a plan or apply against a dirty
  tree cannot be attributed to a commit" (`config-repo.service.ts:68-70`, `:320-326`), as does `sync`.
- **`sync` only fast-forwards.** It fetches the remote; apply never writes to git (`config-repo.service.ts:687-710`,
  `config-repo-git.ts:36-39`).
- **Access:** manifest plan/apply/generate need project `write`, drift needs `read`
  (`manifest.controller.ts:14-20`); config-repo reads need a session, and apply/rollback/sync require a platform
  operator (`config-repo.controller.ts:18-34`).

## 6. Commit trust

A commit is trusted only when, in order: it has a **good** signature whose signer is in `CONFIG_REPO_TRUSTED_SIGNERS`;
otherwise its author email is in `CONFIG_REPO_TRUSTED_AUTHORS`; otherwise `CONFIG_REPO_ALLOW_UNTRUSTED` is explicitly
enabled (`config-repo-trust.ts:14-35`). A bad or unknown signature never passes rule 1. "No policy configured" therefore
means "nothing is trusted" — the only safe default for a repository that can rewrite every project.

## 7. The revision ledger

`config_revisions` is append-only, one row per applied commit: sha, parents, author, the trust decision taken *at apply
time*, the operation (`apply` | `rollback`), `rollback_of`, and **both** hashes — `expected_plan_hash` (what the caller
approved) and `actual_plan_hash` (what apply recomputed) (`packages/nest/schema/src/global/project/config-revision.ts:1-80`).
The commit lives in git, not Postgres, so there is deliberately no foreign key to a commit table: a row whose commit was
garbage-collected is still a true record of what the platform did.

## 8. What is not built

Stated so the absence is not read as a bug:

- **No write-back to git.** There is no PR creation and no bidirectional sync; the glossary's "bidirectionally syncs …
  via PRs" was never implemented. The loop is commit → plan → apply, plus a fast-forward `sync`.
- **No image pinning or tag→digest promotion.** The 2026-08-06 proposal's `imagePin`/promotion section was not part of
  this slice; the manifest carries no such field.
- **No per-environment overlay files** (`environments/production/deployer.yaml` merged over a base). Environments are
  declared by name/kind in the project manifest and defined in the environment library (§4).
- **No deployment-rule generation** from the manifest (`github_deployment_rules` is still not generated here).
- **Secrets stay refs.** `{ sync: false }` means the key is declared and its value is never read or written; there is no
  secret value in a manifest (`schemas.ts:206-220`).

## 9. Open questions

1. Does the per-service `preview` template beat the per-edge `dependencies[].mode`? For the dry-run read-model, a
   manifest `preview` block wins when present, and mixed per-edge modes are reported rather than resolved
   (`manifest-diff.ts:207-257`). For an executed PR run, the per-edge `target_config` is what counts (§3).
2. Who resolves a tag to a digest, and does that write go to the repo or the DB?
3. Should `drift` also report runtime (Swarm/Traefik) divergence, or stay config-only? Today it is config-only:
   it re-runs the same diff the plan computes (`manifest.service.ts:261-323`).
