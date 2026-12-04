# 32 — Import and migration

> **Status:** bounded first slice of FEAT-088
> **Answers:** which external exports `deployer import` can read, what each field
> becomes in `deployer.yaml`, what is reported instead of guessed, and where the
> CLI/dashboard wiring stands.

## 32.1 What this is

The importer reads an existing deployment definition and produces a validated
`deployer.yaml` document. It is a **one-way, pure translation**:

```text
docker-compose.yml ─┐
Coolify export.json ─┼─▶ @deployer/deployer-config/imports ─▶ DeployerConfig ─▶ YAML
Dokploy export.json ─┘              │
                                    ├─ warnings (unsupported fields, with TODO)
                                    └─ needs-value (credentials / unresolved vars)
```

There is no apply step on the import path. The generated file goes through the
same `parseDeployerConfig` and plan/apply pipeline as a hand-written
`deployer.yaml`; the dashboard import page only previews and downloads it.

The importer never reads the platform, never calls a BFF procedure, and never
writes a secret value to the generated file. It takes text and returns a value.

## 32.2 API

`packages/deployer-config/src/imports/` is exported from
`@deployer/deployer-config`:

```ts
import {
    importDeployerConfig,
    importedConfigPlan,
    renderImportReport,
    renderImportWarnings,
    renderNeedsValue,
    IMPORT_VALUE_PLACEHOLDER,
} from '@deployer/deployer-config'

const result = importDeployerConfig('compose', composeYaml, {
    projectName: 'Storefront', // optional
    groupName: 'shop', // optional
})

result.config // validated DeployerConfig
result.yaml // canonical YAML, round-tripped through parseDeployerConfig
result.warnings // { code, path, message }[] in source order
result.needsValue // { service, key, path, secret, reason }[]
importedConfigPlan(result) // create-only plan against an empty platform
```

`ConfigImportError` is thrown only when the input cannot be interpreted at all
(bad YAML/JSON, missing `services`, no applications/databases, wrong document
shape). A field that is valid input but has no `deployer.yaml` equivalent is a
**warning**, never a silent drop.

## 32.3 Supported sources

| Source    | Input | Envelope                                                                  |
| --------- | ----- | ------------------------------------------------------------------------- |
| `compose` | YAML  | Docker Compose / Compose Specification                                    |
| `coolify` | JSON  | `applications` and database lists; `projects[].applications` is flattened |
| `dokploy` | JSON  | `applications` and database lists; `projects[]` is flattened              |

Compose projects become **groups**. `deployer.yaml` needs a project above a
group, so the compose `name` (or `--project-name`/`projectName`) names the
project and the compose `name` (or `groupName`) names the group.

## 32.4 docker-compose mapping

### Mapped fields

| Compose                                          | `deployer.yaml`                                                              | Notes                                                                                              |
| ------------------------------------------------ | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `services.<name>.image`                          | `source: { type: image, image }`                                             | Image reference is copied verbatim                                                                 |
| `services.<name>.build` (git context)            | `source: { type: git, repository, dockerfilePath? }`, `builder: dockerfile?` | Only contexts that are already git URLs (`https://`, `ssh://`, `git@…`, `*.git`) are representable |
| `environment` (map or `KEY=value` list)          | `environmentVariables`                                                       | Values are copied; `${VAR}`/`$VAR` becomes a needs-value placeholder                               |
| `ports` long form                                | `port` (the first `target`)                                                  | Published/host ports and extra/protocol variants are warnings                                      |
| `ports` short form                               | `port` (the container segment)                                               | Ranges are warnings                                                                                |
| `expose` (fallback when no `ports`)              | `port`                                                                       | Warning explains that `expose` is container-only                                                   |
| `healthcheck.test`                               | `healthCheck.command`                                                        | `CMD`, `CMD-SHELL` and string tests are joined into a shell command                                |
| `healthcheck.interval`                           | `healthCheck.intervalSeconds`                                                | Compose durations (`30s`, `1m30s`) are converted to whole seconds                                  |
| `healthcheck.timeout`                            | `healthCheck.timeoutSeconds`                                                 | same                                                                                               |
| `healthcheck.retries`                            | `healthCheck.retries`                                                        | integer                                                                                            |
| `healthcheck.start_period`                       | `healthCheck.startPeriodSeconds`                                             | same                                                                                               |
| `deploy.replicas` / service `replicas` / `scale` | `replicas`                                                                   | `deploy.replicas` wins a conflict; conflicts are warnings                                          |
| `deploy.resources.limits/reservations`           | `resources`                                                                  | `cpus` → `cpu`, `memory` → `memory`; `256M` becomes `256m`                                         |
| `mem_limit`, `mem_reservation`, `cpus`           | `resources`                                                                  | Legacy compose resource fields, with the same normalization                                        |

`name` (or `--project-name`) becomes the project name; the compose name becomes
the group name. Service names are preserved. A service with neither an image nor
a representable git build is skipped with a warning.

### Reported, not dropped

Every one of these produces a warning with a source path and a `TODO:` line:

| Compose field                                                                                             | Why it cannot be represented                                                           |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `command`, `entrypoint`                                                                                   | `ConfigService` has no command/entrypoint field                                        |
| `restart`                                                                                                 | There is no restart-policy field; rollout `strategy` is a different concept            |
| `volumes`, `volumes_from`, `tmpfs`                                                                        | No volume fields in the bounded service schema                                         |
| `depends_on`                                                                                              | No dependency field in `ConfigService`                                                 |
| `env_file`                                                                                                | The file is not read; only inline `environment` is imported                            |
| `secrets`, `configs`                                                                                      | Secret files are not resolved; no plaintext value is imported                          |
| `networks`, `network_mode`                                                                                | Group placement, not compose network topology, is the target model                     |
| `labels`                                                                                                  | No label field                                                                         |
| `build` with a local context                                                                              | `source.type: git` requires a repository; publish an image or add a local build source |
| `build.args`, `target`, caches, secrets, platforms                                                        | Not in the git source fields                                                           |
| `deploy.mode: global`, `placement`, `update_config`, `rollback_config`, `restart_policy`, `endpoint_mode` | No matching service settings in this slice                                             |
| Top-level `volumes`, `networks`, `secrets`, `configs`, `include`                                          | No representation in the project/group/service file                                    |
| Unknown top-level/service/deploy keys                                                                     | Warning with the exact path                                                            |

`version` is ignored because Compose itself ignores it. `x-*` extension blocks
are reported as unsupported, not merged into the result.

### Example

```yaml
name: storefront
services:
    web:
        image: ghcr.io/acme/web:2026.12
        ports: ['8080:3000']
        environment:
            APP_URL: https://shop.example.com
            SESSION_SECRET: hunter2
            DATABASE_URL: ${DATABASE_URL}
        healthcheck:
            test: ['CMD', 'curl', '-f', 'http://localhost:3000/healthz']
            interval: 30s
```

becomes (warning table omitted):

```yaml
apiVersion: deployer/v1
kind: DeployerConfig
metadata:
    name: storefront
projects:
    - name: storefront
      groups:
          - name: storefront
            services:
                - name: web
                  kind: application
                  source:
                      type: image
                      image: ghcr.io/acme/web:2026.12
                  port: 3000
                  environmentVariables:
                      - key: APP_URL
                        value: https://shop.example.com
                        secret: false
                      - key: SESSION_SECRET
                        value: IMPORT_NEEDS_VALUE
                        secret: true
                      - key: DATABASE_URL
                        value: IMPORT_NEEDS_VALUE
                        secret: true
                  healthCheck:
                      command: curl -f http://localhost:3000/healthz
                      intervalSeconds: 30
```

The host port `8080`, and the fact that the database URL is an interpolation,
are reported as warnings/needs-value instead of being invented.

## 32.5 Coolify mapping

Read from a JSON object (a top-level array is treated as `applications`, with a
warning):

| Coolify field                                                                                                 | `deployer.yaml`                                                                                         |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `applications[].name`, `description`                                                                          | `name`, `description`                                                                                   |
| `docker_registry_image_name` + `docker_registry_image_tag`                                                    | `source: { type: image }`                                                                               |
| `git_repository`, `git_branch`, `dockerfile_location`                                                         | `source: { type: git, repository, branch, dockerfilePath }`                                             |
| `build_pack`                                                                                                  | `builder` (`nixpacks`, `dockerfile`, `static`, `compose`, `railpack`, `buildpack`; unknown values warn) |
| `ports_exposes` / `ports_mappings`                                                                            | `port` (first container port)                                                                           |
| `environment_variables`                                                                                       | `environmentVariables`; `is_secret: true` becomes a placeholder + needs-value                           |
| `is_buildtime`                                                                                                | Imported, with a warning that it becomes a runtime variable                                             |
| `is_preview: true`                                                                                            | **Skipped**, with a warning (no per-environment variable model)                                         |
| `limits_cpus`, `limits_memory`, `limits_memory_reservation`                                                   | `resources`                                                                                             |
| `health_check_path/port/method/scheme/return_code/interval/timeout/retries/start_period`                      | `healthCheck`                                                                                           |
| `databases`, `postgresqls`, `mysqls`, `mariadbs`, `mongodbs`, `redis`, `keydbs`, `clickhouses`, `dragonflies` | services with `kind: database` and `source: image`                                                      |

For databases, `public_port` is an externally published host port, not necessarily
the container port; it is reported and **not** used as `port`. Only
`ports_mappings` can supply a container port for a database.

Reported with paths: `fqdn`/domains, `restart_policy`, `start_command`,
`build_command`, build directories, previews, custom labels, unknown fields.
Database password fields (`postgres_password`, `root_password`, …) are never
imported; each produces a warning. Metadata such as `uuid`, `created_at`,
`status` and server/project ids is ignored because it does not describe the
deployment shape.

## 32.6 Dokploy mapping

| Dokploy field                                                    | `deployer.yaml`                                                                                                             |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `applications[].name`, `description`                             | `name`, `description`                                                                                                       |
| `sourceType: docker` + `dockerImage`                             | `source: { type: image }`                                                                                                   |
| `repository`, `branch`, `dockerfile`                             | `source: { type: git, … }`                                                                                                  |
| `buildType`                                                      | `builder` (`nixpacks`, `dockerfile`, `static`, `railpack`, `heroku_buildpacks`/`paketo` → `buildpack`; unknown values warn) |
| `env` (dotenv string or map)                                     | `environmentVariables`                                                                                                      |
| `ports[].targetPort`                                             | `port` (first target)                                                                                                       |
| `replicas`                                                       | `replicas`                                                                                                                  |
| `memoryLimit`, `cpuLimit`, `memoryReservation`, `cpuReservation` | `resources`                                                                                                                 |
| `healthCheckSwarm.Test/Interval/Timeout/Retries/StartPeriod`     | `healthCheck`; numbers are Docker Swarm nanoseconds                                                                         |
| `postgres`, `mysql`, `mariadb`, `mongo`, `redis`, `databases`    | services with `kind: database` and `source: image`                                                                          |

Reported with paths: published ports and non-ingress modes, volumes/mounts,
domains, `command`/`args`, `restartPolicySwarm`, `updateConfigSwarm`,
`placementSwarm`, build context paths/stages, preview settings, unknown fields.
Database `databasePassword`/`rootPassword`/`redisPassword` fields are never
imported. Dokploy `compose` stack entries are **not converted**: the importer
warns and asks for the stack's `docker-compose.yml` instead, because merging
stacks into a single group tree is outside this slice.

## 32.7 Secrets and needs-value

The import path has one rule: **a credential is never written to the generated
file**.

- Coolify `is_secret: true` is redacted.
- Compose and Dokploy values, and Coolify values that are not marked secret, are
  checked against a conservative key-name heuristic (`PASSWORD`, `SECRET`,
  `TOKEN`, `API_KEY`, `PRIVATE_KEY`, `ACCESS_KEY`, `CREDENTIAL`,
  `DATABASE_URL`, `CONNECTION_STRING`, `DSN`). A match becomes `secret: true`
  and produces a needs-value entry. This can over-redact a harmless value; that
  is the safe direction.
- Compose interpolation (`${DATABASE_URL}`, `$FOO`) is unresolved at import
  time. The variable keeps its key, gets `IMPORT_NEEDS_VALUE`, and is listed in
  `needsValue`. Plain `${FOO:-default}` is still reported as unresolved rather
  than resolving host state.
- A source value of `null`/absent (for example `KEY:` with no value in a
  compose environment map) needs a value.
- `IMPORT_VALUE_PLACEHOLDER` (`IMPORT_NEEDS_VALUE`) is a literal placeholder,
  not a secret reference. **Do not apply the generated file until every
  needs-value entry has been supplied**; applying a secret placeholder writes
  the placeholder as the secret, and applying a non-secret placeholder writes
  it as a normal value.
- Database password fields are not turned into guessed environment variable
  names. They are warnings only; the operator supplies credentials through the
  platform secret store after import.

`needsValue` entries carry `service`, `key`, source `path`, `secret` and a
reason. The warning table and needs-value list are separate because the former
is about shape loss and the latter is about missing values.

## 32.8 Warning codes and ordering

Codes are namespaced by source: `compose/*`, `coolify/*`, `dokploy/*`. Paths
use the same dotted/indexed notation as schema errors (`services.web.ports[0]`,
`applications[0].environment_variables[2].value`, `$` for the document).

Warnings are emitted in **source traversal order**: document-level fields first,
then applications/databases/services in the order the source lists them, then
each entity's fields in the order the importer reads them. They are not
alphabetically sorted, so the table tells the same story as the source file.
`sortImportWarnings` exists for callers that merge multiple documents.

`renderImportWarnings` returns an aligned plain-text table; the dashboard
renders the same rows as a table. `renderImportReport` combines summary,
warnings, needs-value and the create-only plan.

## 32.9 CLI wiring

The package API is complete and tested. The `deployer import` command is **not
wired** in this change because the CLI command tree is an in-progress,
uncommitted module refactor; editing its registration files would mix this
feature into that work. The exact gap:

1. Add `apps/cli/src/commands/client/import.command.ts` with an
   `ImportCommand extends CliCommand` and options:
   `--source compose|coolify|dokploy`, `-f/--file <path>` (default stdin or
   `docker-compose.yml`), `-o/--output <path>` (default `deployer.yaml`),
   `--project-name`, `--group-name`, `--json`.
2. Its service reads the file, calls
   `importDeployerConfig(source, text, { projectName, groupName })`, writes
   `result.yaml` unless `--dry-run`, prints `renderImportWarnings`,
   `renderNeedsValue`, `renderImportReport` and exits non-zero when
   `needsValue.length > 0` unless `--allow-placeholders` is explicit.
3. Register the command and its service in
   `apps/cli/src/commands/client/client-commands.module.ts` and
   `apps/cli/src/client/client-services.module.ts`. Both files are currently
   untracked WIP, so they were left untouched.

Expected help shape once wired:

```text
deployer import --source compose -f docker-compose.yml [-o deployer.yaml]
                [--project-name <name>] [--group-name <name>] [--json]
  Read a compose/Coolify/Dokploy export, print its warnings and generated plan,
  and write deployer.yaml. Never applies. Exits non-zero if a value must be
  supplied.
```

## 32.10 Dashboard

`/import` (`apps/dashboard/src/app/(app)/import/page.tsx`) is a client page with:

- a source selector (`docker-compose`, Coolify, Dokploy);
- a paste textarea and a file picker;
- a warning table with `PATH`, `CODE`, `MESSAGE`;
- a needs-value table;
- a YAML preview;
- a **Download deployer.yaml** button that creates a blob from `result.yaml`.

It has **no apply action**, calls no BFF mutation, and does not send the source
text anywhere. Parsing happens in the browser through the package above.

## 32.11 Non-goals in this slice

- No automatic apply, no remote state, no Git commit.
- No rich migration planning: imported entities are a create-only preview
  against empty state, not a diff.
- No domains/ingress, volumes, dependencies, commands, restart policies,
  build args or compose network topology in the generated file.
- No Coolify/Dokploy export decryption or credential recovery. Exports must
  already be JSON text the operator can read.
- No complete coverage of every Coolify/Dokploy version. Unknown fields are
  warnings; add a mapping only when the target schema can actually apply it.
- No conversion of Dokploy compose stacks in this slice; use the compose
  importer on the stack file.
- No plaintext credentials, ever.

## 32.12 Implementation and tests

```text
packages/deployer-config/src/imports/
  types.ts       result, warning, needs-value and import-error types
  warnings.ts    ImportContext, table/needs-value renderers, optional sort
  util.ts        names, paths, durations, memory/CPU, secret-key heuristic
  env.ts         variable mapping, placeholders, dotenv parser
  compose.ts     compose document + services
  coolify.ts     Coolify applications/databases
  dokploy.ts     Dokploy applications/databases + Swarm health
  render.ts      YAML render/validation, dispatch, summary + create-only plan
```

Fixtures cover compose image/build/ports/environment/volumes/healthcheck/
resources, unknown compose fields, Coolify applications/databases, Dokploy
applications/databases, unknown fields, invalid input and secrets. YAML output
is snapshot-tested; warning order, placeholder presence and round-trip
validation are asserted. Run:

```bash
cd packages/deployer-config && bun check --no-script && bun run lint && bun run test
```
