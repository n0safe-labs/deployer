# 31 — Declarative configuration (`deployer.yaml`)

> **Status:** first production slice of FEAT-087 / FEAT-160 (bounded)
> **Answers:** what a `deployer.yaml` may declare, what `deployer plan` shows,
> what `deployer apply` writes, and what this slice deliberately does not do.

> **CLI wiring:** the command implementation in this tree depends on the in-progress CLI module refactor. The shared package and its tests are self-contained; wire the commands into the CLI before release.

## 31.1 What this is

`deployer.yaml` is a file that describes projects, their group tree and the
services inside those groups. The file is the source for the fields it declares;
the CLI reads it, diffs it against live BFF state, and applies only the create
and update operations a human approved.

```text
deployer.yaml ──▶ @deployer/deployer-config ──▶ plan (pure diff) ──▶ BFF
                         │                         │
                         │                         └─ projects → groups → services
                         └─ strict schema, YAML paths, normalization
```

The shared package is `packages/deployer-config` (`@deployer/deployer-config`).
It is framework-free: Zod for validation, the repository's `yaml` dependency for
parsing, and a pure `planConfig(desired, current)` diff. The CLI owns all I/O:
reading the file, reading the BFF, confirmation, and the apply backend adapter.

The API contract remains the only mutation surface. The CLI has no database
access and makes no request that a BFF procedure does not define.

## 31.2 File shape

```yaml
apiVersion: deployer/v1
kind: DeployerConfig
metadata:
    name: storefront
projects:
    - name: Storefront
      description: The customer-facing shop
      groups:
          - name: edge
            description: Public entry points
            services:
                - name: web
                  kind: application
                  source:
                      type: image
                      image: ghcr.io/acme/storefront:2026.12
                  port: 3000
                  replicas: 2
                  environmentVariables:
                      - key: API_URL
                        value: https://api.example.com
                      - key: SESSION_SECRET
                        value: replace-me
                        secret: true
                  resources:
                      memory: 512m
                      cpu: '0.5'
                  healthCheck:
                      path: /healthz
                      intervalSeconds: 30
                      timeoutSeconds: 5
                      retries: 3
                  strategy:
                      mode: rolling
                      maxUnavailable: 0
                  autoSleep:
                      enabled: false
                  securityScan:
                      enabled: true
                      severityThreshold: high
                      failOnScannerError: true

          - name: workers
            parent: null
            services:
                - name: mailer
                  kind: worker
                  source:
                      type: git
                      repository: https://github.com/acme/mailer
                      branch: main
                      providerAppId: github-app-id
                      dockerfilePath: Dockerfile
                  builder: dockerfile
```

### Identity and names

- A project is matched by `projects[].name`.
- A group is matched by name inside its project. `parent` names another group in
  the same file; absent or `null` means the project's implicit root group.
- A service is matched by name inside its project and nested under exactly one
  group. Moving the YAML block moves the service with `groups.moveService`.
- Renaming a project/group/service is a create of the new name plus a
  delete candidate for the old one. Apply never deletes the old entity.

All objects are strict. An unknown key (including a plausible future field) is a
validation error with its indexed path, never a silently ignored line:

```text
projects[0].groups[0].services[0].typo: Unrecognized key: "typo"
```

YAML syntax failures include the line and column. Schema failures include the
field path. `deployer plan --json` puts the structured issues in
`error.details.issues`; the human hint prints one line per issue.

## 31.3 Supported fields

| Entity  | Fields                                                                                                                                                                                            | BFF write                                                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Project | `name`, `description` (create only)                                                                                                                                                               | `projects.create`                                                                                                 |
| Group   | `name`, `parent`, `description`                                                                                                                                                                   | `groups.create`, `groups.update`                                                                                  |
| Service | `name`, `description`, `kind`, `source` (image or git), `builder`, `port`, `replicas`, `environmentVariables`, `resources`, `healthCheck`, `strategy`, `autoSleep`, `autoscaling`, `securityScan` | `services.create`, `services.update`, `groups.moveService`, `serviceRuntime.save`, service variable create/update |

`environmentVariables` targets the environment named by
`deployer plan/apply --environment <name>` (default `production`). A service's
variables are the rows whose `serviceId` is that service; inherited environment
values are not rewritten.

`source.type: image` uses `source.image`. `source.type: git` uses
`source.repository` plus optional `providerAppId`, `branch` and
`dockerfilePath`. The BFF's git create path currently stores the GitHub provider;
the file does not pretend to choose GitLab or Bitbucket.

`resources`, `healthCheck`, `strategy`, `autoSleep`, `autoscaling` and
`securityScan` are managed field by field: a field the file omits keeps the
value already stored. When an existing object is patched, resources are merged
with the current object so an omitted `storage` or reservation is not wiped.

## 31.4 Plan semantics

`deployer plan -f deployer.yaml` is read-only. It reads projects, the group
tree, service details and the selected environment's service variables through
the authenticated BFF client, then prints:

- `CREATE` entries and the fields they would set;
- `UPDATE` entries with field paths (`replicas`, `resources.memory`,
  `healthCheck.path`, `environmentVariables.KEY`, …);
- `NO-OP` entries;
- `DELETE-CANDIDATE` entries for current groups/services/variables that are
  inside a project named by the file but absent from it;
- `blocked` reasons on entries the API cannot execute.

Delete candidates are limited to projects the file names. A project that is not
in the file is neither reported nor touched, so a one-project file is not a
claim over the rest of the account.

### Secrets

A variable with `secret: true` is write-only in the BFF. The plan redacts both
sides of any secret diff as `(redacted)` and never serializes the literal value.
When both the stored variable and the file declare a secret, the platform cannot
compare values; an unchanged declaration is a no-op and a changed literal cannot
be detected through the read API. Changing the secret's literal still requires
re-applying it or editing it in the dashboard.

### Blocked entries

The plan reports, and apply refuses before its first write, when a desired
change has no BFF mutation:

| Blocked field                  | Why                                                                                                         |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| existing project `description` | `projects` has create/list/get but no update procedure on the BFF                                           |
| existing service `kind`        | `services.update` has no kind/type field                                                                    |
| existing service `source.*`    | `services.update` has no typed source switch; changing image/branch/repository is not applied by this slice |

## 31.5 Apply semantics

`deployer apply -f deployer.yaml` re-plans and then:

1. refuses if the plan has any blocked entry;
2. before any write, asks for confirmation unless `--yes` (non-interactive
   stdin without `--yes` is refused rather than hanging); a plan with nothing
   to create or update writes nothing and needs no prompt;
3. creates/updates projects, then groups parent-first, then services, then
   service variables;
4. stops at the first backend failure and names the exact indexed path and the
   failed action; nothing after that path is written;
5. reports delete candidates as skipped and never calls a delete procedure.

A new project has no tree group until the BFF group sync runs, so apply invokes
the existing idempotent `groups.sync` after creating projects. It does not use it
as a read side effect: `plan` never calls a mutation.

Ordering is visible in the plan entries: every project entry, then every group
entry (parent before child), then service entries, then variable entries, then
delete candidates.

## 31.6 Non-goals in this slice

- **No deletion.** No project/group/service/variable delete is called. Delete
  candidates are a review artifact only.
- **No remote state backend.** Live state is read from the BFF each run; there
  is no lock file, state bucket or last-applied snapshot.
- **No Git commit integration.** `deployer.yaml` is read from the local
  filesystem. FEAT-160's config repository, commit-based apply and rollback are
  not part of this change.
- **No drift view or `generate` from live state.** Those exist in the project
  service's older project-scoped manifest surface but are not wired into this
  top-level file format here.
- **No project update, group slug, or variable deletion.** They are omitted
  from the schema with the TODOs below rather than implemented as fake requests.
- **No `planHash` guard.** This slice re-plans immediately before apply and
  stops on failure; it does not yet hand the approved diff hash back to the API.

## 31.7 Honest TODOs

These fields exist on the platform or in the older project-scoped manifest but
are not in this schema because the BFF contract this CLI uses has no mutation
for them:

| Missing field                                                            | Needed write                                                   | TODO                                                                              |
| ------------------------------------------------------------------------ | -------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Project rename/base domain archive                                       | BFF project update contract/controller                         | add `projects.update` and then `description`, `slug`/`baseDomain`                 |
| Group `slug`                                                             | group create/update input has no slug                          | the owner derives it from the name; accept it only if the BFF starts accepting it |
| Service `kind`/source switch                                             | service update input has no kind or provider switch            | add typed update fields or require delete/recreate (not this slice)               |
| Environment variable removal                                             | BFF has removeVariable but apply is delete-free by requirement | add an explicit `prune` command with confirmation later                           |
| Start command, volumes, sidecars, processes, port mappings, dependencies | existing create/update fields but outside this bounded schema  | extend after the first slice is validated                                         |
| Project-scoped `deployer.yaml` (kind `Project`)                          | older `@deployer/project-contracts/manifest` surface           | decide whether the top-level file replaces it or delegates to it                  |

## 31.8 CLI help

```text
deployer plan -f deployer.yaml [--environment production] [--json]
  Read deployer.yaml, diff it against the platform and print creates, updates,
  no-ops and delete candidates. Read-only.

deployer apply -f deployer.yaml [--environment production] [--yes]
  Apply deployer.yaml in dependency order (projects, groups, services); never
  deletes. Asks for confirmation unless --yes.
```

`-f/--file` defaults to `./deployer.yaml`. `--environment` selects the
environment whose service variables are planned/applied and defaults to
`production`.

## 31.9 Implementation map

```text
packages/deployer-config/src/
  schema.ts      strict Zod schema, duplicate/cycle checks, slug helper
  parse.ts       YAML parse + path/line issues
  normalize.ts   parent-first group order
  plan.ts        pure planConfig(desired, current) and field-level diffs
  apply.ts       ordered apply, fakeable backend, no delete method
  render.ts      human plan/apply output
apps/cli/src/commands/client/deploy-config/
  deploy-config.command.ts  plan/apply commands, confirmation
  deploy-config.service.ts  file read, BFF current-state adapter, backend adapter
```

Tests cover schema and unknown-field rejection, YAML syntax paths, create /
update / no-op plans, parent-before-child ordering, delete candidates without a
delete call, blocked plans, secret redaction, and apply with a fake BFF.

> Importing an existing docker-compose, Coolify or Dokploy deployment? See
> [32 — Import and migration](./32-import-migration.md). The importer produces a
> `deployer.yaml`; it never applies and never writes plaintext secrets.
