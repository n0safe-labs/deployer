# 20f — Settings audit against the perfect bar

Scope: every declared setting (the new registry), every group setting (the other registry), and every
settings-like column or jsonb field that `20a-settings-inventory.md` found but no registry key names.

Base: working tree at 2026-11-29 (HEAD `805ed37a5`, plus the uncommitted settings slice). Every claim
below names the file and symbol that proves it. Where a document, a comment or a parity table
contradicts the code, the code wins and the contradiction is recorded in Appendix B.

---

## 1. The bar

"Perfect settings" is not "the form renders". It is this, and each line has a test a reviewer can run.

| # | Criterion | Passes when |
|---|---|---|
| C1 | **Consumer** | Every key is read on a real path (deploy, plan, or a named server projection). A key with no reader is `consumer: 'none'` **and** refused on write, never silently stored. |
| C2 | **Consumer completeness** | Every value a deploy actually reads is a key. A consumed column that no key names is a setting the operator cannot see. |
| C3 | **Editor completeness** | The editor exposes the whole sub-configuration, not a mode with the rest hidden in a default. A `select` that chooses a strategy must also expose the strategy's parameters. |
| C4 | **Conditions** | `appliesWhen` / `requires` / `supports` are evaluated from **resolved** values on the server, and the dashboard shows the same answer. A condition the server does not evaluate is documentation. |
| C5 | **Inheritance** | project → group → service → environment resolves server-side, records provenance, and enforces locks. An environment overlay applies only to `scope: 'environment'` keys. |
| C6 | **Impact** | Every write has a report, produced from the same compiler the deploy uses, with a severity that matches what the runner will do. A write with no report is opaque. |
| C7 | **Durability** | The value survives reload, reaches a deploy, and appears in history/audit with who changed what. |
| C8 | **Tests** | Registry invariants, resolver, validation, impact, and one browser scenario exist and fail when the behaviour regresses. Synthetic-fixture tests do not count as coverage for a real key. |

A key can pass C1 and fail C7. The scorecard below keeps them separate on purpose.

---

## 2. Scorecard

| Measure | Count | Evidence |
|---|---|---|
| Registry keys (`SETTING_SPECS`) | 32 | `packages/contracts/entities/src/entities/settings/specs.ts:14` |
| Keys mapped by the compiler | 29 (one is one-way: `health.enabled`) | `settings-to-service-config.ts:19-283` |
| Keys explicitly `consumer: 'none'` | 3 | `specs.ts:26,55,75` |
| Keys whose preview severity is wrong | 5 | `settings-impact.ts:108-214` (no restart/network/grace artifact) |
| Keys whose consumer/impact behaviour is asserted | 19 | Appendix A |
| Keys with history/audit | 0 | no writer for `config_revisions` |
| Environment-scoped keys | 3 | `specs.ts:101,119,187` |
| Group-registry keys (`SETTINGS_SCHEMA`) | 42 | `apps/api/tier/project/src/modules/group/settings-schema.data.ts:58-327` |
| Overlap between the two registries | **0** | `comm` of the two key lists is empty |
| Group keys with a server consumer | 0 | `service-config-parity.ts:61-312` maps only `runtime.*`/`build.*` |
| Settings-like legacy fields with no key | ~170 | §5 |
| Browser scenarios for settings | 0 | `qa/cases/` has no settings case |
| Writes that verify an impact hash | 0 | no `expectedImpactHash` in any contract or writer |

Headline: the service registry is a real, working slice for **replicas, resources, command, restart,
probe, network mode and rolling update**. It is not yet a settings system: it does not own the group
surface, it accepts environment overlays it never reads, it previews five keys as `noop` when they
change the workload, and it keeps no history.

---

## 3. Registry keys — full matrix

Codes used below.

- **Consumer**: `compiler` = `applySettingsToSavedService` (`apps/api/tier/runtime/src/modules/deployment/services/settings-to-service-config.ts`) writes the legacy field that `resolveDeploymentRequest` reads. `none` = refused, stored nowhere useful.
- **Editor**: T text, N number, Q quantity, B boolean, S select, R rows.
- **Cond**: the `appliesWhen` / `supports` predicate as declared.
- **Inh**: `O/S` override + service scope; `O/E` override + environment scope; `M/S` merge + service scope. Every key resolves default → project → group → service → environment (`resolve.ts:137`).
- **Impact**: the severity `planSettingsImpact` actually produces for a change to this key (`settings-impact.ts`), not the severity the design intends.
- **Tests**: `R` registry spec, `Cc` compiler spec, `Ss` service spec, `Is` impact spec, `Vm` validation spec (synthetic), `Dm` dashboard model spec.

| Key | Consumer | Editor | Cond | Inh | Impact | Tests | Verdict |
|---|---|---|---|---|---|---|---|
| `source.rootPath` | none | T | — | O/S | — | R | **PARTIAL.** Correctly refused, but the parity table calls the underlying `providerConfig.rootPath` a plan input (`service-config-parity.ts:158`) while the builder clones the repo root and ignores it (`builder-detection.ts:25`). The key is not settable and the column is a lie. |
| `build.dockerfilePath` | compiler → `providerConfig.dockerfilePath` (`:84-92`) | T | builder=dockerfile | O/S | `noop` | Cc, Is | **PASS** on C1/C5. Fails C6 only in wording: a build-input change should say "a new image will be built", not "nothing changes". |
| `build.composeFile` | none | T | builder=compose | O/S | — | R | **MISSING.** No reader anywhere: `builderConfig.composeFile` is `pending` and the compose runner auto-detects (`service-config-parity.ts:261-264`). Remove. |
| `build.args` | none | R | — | M/S | — | R | **MISSING.** The stated reason is false: `builderConfig.args` is `plan('effectiveConfig.args')` (`service-config-parity.ts:180`). The real gap is that no runner executes argv — a different key (`build.args` vs `build.buildArgs`) and a different fix. Remove until the runner executes it. |
| `runtime.replicas` | compiler → `replicas` (`:58-60`) | N | runner∈{swarm,docker} | O/S | `scale` | R, Ss, Cc, Is, Dm | **PASS.** Best-covered key in the slice. |
| `runtime.cpuCores` | compiler → `resourceLimits.cpu` (`:62-68`) | Q | — | O/E | `rollout`/`recreate` | Ss, Cc, Is, Vm | **PASS.** Note: limit is a string in the column and a number in the key; the conversion is one-way and only tested at the boundary. |
| `runtime.memoryMiB` | compiler → `resourceLimits.memory` (`:69-75`) | Q | — | O/E | `rollout`/`recreate` | Cc, Is | **PARTIAL.** No positive-value check (unlike CPU): `0` is accepted and becomes `"0MiB"`. |
| `runtime.startCommand` | compiler → `builderConfig.startCommand` (`:77-82`) | T | — | O/S | `rollout`/`recreate` | Cc, Is, Dm | **PASS.** Shell string, not argv — matches the runner. |
| `runtime.restartPolicy` | compiler → `restartPolicy.condition` (`:94-125`) | S | — | O/S | **`noop`** | Cc, Is | **PARTIAL.** Consumer real; preview wrong. `WorkloadArtifacts` has no restart field (`artifacts.ts:15-61`), so a restart-policy change previews as "nothing about the running workload changes". |
| `runtime.restartMaxAttempts` | compiler → `restartPolicy.maxAttempts` | N | policy=on-failure + cross-check | O/S | **`noop`** | Cc | **PARTIAL.** Same missing artifact. The cross-key check is real and tested. |
| `runtime.stopGracePeriodSeconds` | compiler → `builderConfig.gracefulShutdownSeconds` (`:201-209`) → `stopGraceSeconds` (`deployment-request-resolution.ts:706-708`) → swarm (`swarm-runtime-runner.service.ts:799`) | Q | — | O/E | **`noop`** | none | **PARTIAL.** Consumer exists and the parity table is stale (`service-config-parity.ts:195-198` still says pending). No compiler test, no impact test, severity wrong. |
| `runtime.health.path` | compiler → `healthCheckPath` | T | health enabled | O/S | `rollout` | Is | **PARTIAL.** Registry has no default, so the form shows "not set" while the column defaults to `/health` (`deployment.ts:211`). Provenance is wrong for a fresh service. |
| `runtime.health.enabled` | one-way: `false` clears every probe column (`:211-229`) | B | — | O/S | `rollout` | none | **PARTIAL.** Setting `true` writes no column (there is no enabled flag); it only preserves whatever is there. It is a delete button wearing a switch. No test of the clear branch. |
| `runtime.health.intervalSeconds` | compiler → `healthCheckInterval` | Q | — | O/S | `rollout` (only when a path exists) | Ss (invalid pair) | **PARTIAL.** `artifactsOf` returns `health: null` when the path is empty (`settings-impact.ts:140-145`), so a probe-timing change on a path-less service previews `noop`. |
| `runtime.health.timeoutSeconds` | compiler → `healthCheckTimeout` | Q | check `timeout < interval` | O/S | `rollout` | Ss, Vm (synthetic) | **PASS.** The one cross-key rule that is enforced server-side and tested end to end. |
| `runtime.restartDelaySeconds` | compiler → `restartPolicy.delaySeconds` | Q | policy∈{on-failure,any} | O/S | **`noop`** | Cc | **PARTIAL.** Swarm-only field, no artifact, no impact test. |
| `runtime.networkMode` | compiler → `builderConfig.networkMode` (`:191-199`) → `options.networkMode` | S | runner∈{swarm,docker} | O/S | **`noop`** | Cc | **PARTIAL.** Changes the container's network namespace, previews as nothing. |
| `runtime.health.retries` | compiler → `healthCheckRetries`, also `healthCheckMaxRetries` (`deployment-request-resolution.ts:483-485`) | N | health enabled | O/S | `rollout` | none | **PARTIAL.** One value drives two concepts (probe retries and execution retries); inventory §4 records the same collision. No test, no default (column default 3). |
| `runtime.health.method` | compiler → `healthCheckMethod` | S | health enabled | O/S | `rollout` | Cc, Is | **PASS.** |
| `runtime.health.scheme` | compiler → `healthCheckScheme` | S | health enabled | O/S | `rollout` | none | **PARTIAL.** Untested; default exists in both registry and column, so low risk. |
| `runtime.health.host` | compiler → `healthCheckHost` | T | health enabled | O/S | `rollout` | none | **PARTIAL.** Column default `127.0.0.1` (`deployment.ts:219`) is not the registry default; form shows unset. |
| `runtime.health.port` | compiler → `healthCheckPort` | N | health enabled | O/S | `rollout` | Cc | **PASS.** |
| `runtime.health.startPeriodSeconds` | compiler → `healthCheckStartPeriod` | Q | health enabled | O/S | `rollout` | none | **PARTIAL.** Untested. |
| `runtime.health.expectedStatus` | compiler → `healthCheckExpectedStatus` | N | health enabled | O/S | `rollout` | Cc, Is | **PASS.** Single code only; the legacy UI accepted a range and silently dropped it (inventory §4). The registry correctly narrows. |
| `runtime.health.expectedText` | compiler → `healthCheckExpectedText` | T | health enabled | O/S | `rollout` | none | **PARTIAL.** Untested, and nothing validates that a body check pairs with an HTTP path. |
| `runtime.health.command` | compiler → `healthCheckCommand` | T | health enabled | O/S | `rollout` | none | **PARTIAL.** Untested; a command probe can coexist with `path`/`port`/`expectedStatus`, and nothing says which wins. Inventory §4 flags the same ambiguity. |
| `runtime.update.parallelism` | compiler → `builderConfig.updateConfig.parallelism` (`:127-189`) → `updateParallelism` | N | runner=swarm | O/S | `release` | Cc, Is | **PASS.** Correct severity: changes the next rollout, not the running tasks. |
| `runtime.update.delaySeconds` | compiler → `updateConfig.delayMs` | Q | runner=swarm | O/S | `release` | Cc | **PASS.** |
| `runtime.update.order` | compiler → `updateConfig.order` | S | runner=swarm | O/S | `release` | Cc | **PASS.** |
| `runtime.update.failureAction` | compiler → `updateConfig.failureAction` | S | runner=swarm | O/S | `release` | Cc | **PASS.** |
| `runtime.update.monitorSeconds` | compiler → `updateConfig.monitorMs` | Q | runner=swarm | O/S | `release` | Cc | **PASS.** |
| `runtime.update.maxFailureRatio` | compiler → `updateConfig.maxFailureRatio` | N | runner=swarm | O/S | `release` | Cc | **PASS.** |

### 3.1 What the matrix says

- **C1 is mostly met, but not by the mechanism the type promises.** `binding.target` is never read by
  anything except `validateRegistry` (`registry.ts:26`) and tests. The real binding is the hard-coded
  `if` ladder in `applySettingsToSavedService`. A new key with a plausible `target` will validate,
  render, save and do nothing. That is the single largest structural risk in the slice.
- **C3 is met for the runtime, unmet for the group schema.** The runtime keys are granular (a policy
  plus its retry limit; six separate update fields). The group schema's `runner.engine`,
  `releases.rollout` and `previews.dependencies` are bare modes with no parameters (§6).
- **C6 is met for 24 of 29 consumed keys.** Restart policy (3 keys), network mode and stop grace are
  invisible to the impact engine, which is the exact class of change that replaces a task.
- **C7 fails globally.** No `config_revisions` writer exists; the table and contracts do
  (`packages/nest/schema/src/global/project/config-revision.ts:41`,
  `packages/contracts/project/modules/config-repo/index.ts:292`), and nothing calls them.
- **C8 is concentrated.** 19 consumed keys have a consumer or impact assertion. Ten consumed keys have
  none; two of those (the health interval and timeout) have a validation test only, and the other eight
  have no test at all. No test asserts that every key the registry calls `plan` is mapped by the
  compiler.

---

## 4. Missing keys with a real consumer (C2)

The inverse defect. These columns are read by a deploy or a named server projection and have **no
registry key**, so the operator cannot change them from Settings and the impact engine cannot report
them.

| Consumed value | Reader | Why it matters |
|---|---|---|
| `services.port` | `effectiveConfig.port` (`deployment-request-resolution.ts:538`) | The service's port is the route target and the default probe port. No key. |
| `builderConfig.ports` | `effectiveConfig.ports`, first is the fallback port | No key; the UI's port screen is an aggregate. |
| `services.portMappings` | `runtimeRunnerOptions.portMappings` | No key; publishing a port is not a settings change. |
| `builderConfig.volumeMounts` | `effectiveConfig.volumes` → mounts | No key. The impact engine's only `destructive` severity (`artifacts.ts:173-181`) is therefore unreachable from the settings form. |
| `builderConfig.secretRefs` | `effectiveConfig.secretRefs` → swarm secret mounts | No key. |
| `resourceLimits.reservations.{cpu,memory}` | `cpuReservationShares`, `memoryReservationBytes` | No key; half of the resource model is invisible. |
| `builderConfig.buildArgs`, `.buildSecrets` | `resolveBuildInputs` | No key; build arguments cannot be set from Settings. |
| `providerConfig.sourceUrl`, `.branch`, `.image` | `resolveSource` | No keys; the most consequential inputs are outside the registry. |
| `builderConfig.preDeployCommand`, `.postDeployCommand`, `.lifecycleCommandTimeoutSeconds` | `lifecycleCommands` → executor | No keys; release-phase commands have no Settings surface. |
| `services.deploymentRetention.*` | retention + image GC | No keys. |
| `services.network.*` (dns, zone, tls, visibility, records) | DNS/edge projection | No keys; the whole network aggregate is outside the registry. |
| `services.customDomains` | `effective.routing.domains` | No key, and it is not even the route source (`platform-routes-source`) — see Appendix B. |
| `services.isActive` | deploy gate | No key. |
| `services.environmentVariables`, `secretEnvironmentVariables` | env resolution | No keys in this slice (separate variables surface). |
| `environments.rules.{replicas,autoDeployEnabled,deploymentStrategy}` | trigger/accessor | No keys, and `rules.replicas` is displayed but not enforced. |
| `projects.settings.{autoCleanupDays,maxPreviewEnvironments,allowForkPrPreviews,...}` | preview policy | No keys. |

This is why "the registry is the settings model" is still false: the registry owns **29 of roughly 60
consumed values**, and it owns the least dangerous half.

---

## 5. Settings-like legacy fields not yet keys

Every row from `20a-settings-inventory.md` §1–§9 that is not one of the 32 keys. Consumer codes:
`C` = read on a deploy/plan path, `D` = dashboard-only (browser), `N` = no reader at all.

Two columns are stated once instead of repeated: **impact** is `—` for every row, because a field with
no registry key has no spec, no resolver entry and no preview; and **tests** are absent for every row
except where 20a records a spec, because a legacy column with no key has no behaviour test that names
it. Both absences are the finding, not a formatting shortcut. The Verdict column folds them in.

### 5.1 Source

| Field | Stored at | Consumer | Editor | Cond / inh | Verdict |
|---|---|---|---|---|---|
| `source.providerId` | `services.provider_id` | C (`resolveSource`) | none (wizard) | — / O/S | MISSING key |
| `source.providerAppId` | `providerConfig.providerAppId` | C elsewhere (GitHub app lookup) | none | git / O/S | MISSING key; parity calls it project |
| `source.repositoryUrl` | `providerConfig.sourceUrl` | C | none (wizard) | — / O/S | MISSING key |
| `source.branch` | `providerConfig.branch` | C | none | git / O/S | MISSING key; also the deploy ref |
| `source.buildContext` | `providerConfig.buildContext` | N (recorded only) | none | — / O/S | REMOVE `providerConfig.buildContext` or mark none |
| `source.image` | `providerConfig.image` | C | none | registry / O/S | MISSING key; an image silently short-circuits a build |
| `source.autoSyncEnabled` | `providerConfig.autoSyncEnabled` | C (trigger) | partial (Build tab) | git / O/S | MISSING key; duplicates env rule |
| `source.webhookEnabled` | `providerConfig.webhookEnabled` | C (trigger) | none | git / O/S | MISSING key |
| `source.authSecretRef` | `providerConfig.authSecretRef` | N (refused beyond default/none) | none | — / O/S | REMOVE (no resolver) |
| `source.watchPaths` | `providerConfig.watchPaths` | C | Build tab | git / O/S | MISSING key |
| `source.previewBranches` | `providerConfig.previewBranches` | C (GitHub push only) | none | github / O/S | MISSING key; partial consumer, do not delete |
| `source.dockerfilePath` | `providerConfig.dockerfilePath` | C | Build tab | — / O/S | duplicate of `build.dockerfilePath`; one key must win |
| `source.trigger`, `source.builder` | group `group_settings` | D | group form | — / G | REMOVE from group schema or give a server consumer |

### 5.2 Build

| Field | Consumer | Editor | Verdict |
|---|---|---|---|
| `build.builder` (`builderId`) | C | Wizard only | MISSING key; two vocabularies (dashboard builder vs runner id) |
| `build.buildArgs` | C (`resolveBuildInputs`) | Build tab rows | MISSING key; the `secret` flag is dropped on save |
| `build.buildSecrets` | C | none | MISSING key |
| `build.strategy` | N | Runner form | REMOVE; parity pending DEPLOY-065 |
| `build.composeProjectName` | N | Runner form | REMOVE; two column names for one concept |
| `build.profiles` | N | Runner form | REMOVE; compose profiles never reach the plan |
| `build.composeEnvironment` | N | none | REMOVE; plaintext env map beside the encrypted env chain |
| `build.declaredServices`, `build.subServices` | N | none (read model) | REMOVE from settings; children are real service rows |
| `build.autoDeploySubtree`, `build.previewScope` | N | Runner form | REMOVE |
| `build.installCommand`, `build.buildCommand`, `build.outputDirectory`, `build.cache`, `build.timeoutMinutes`, `build.cpu`, `build.memoryMiB` | N (browser `buildPlan` only) | Build tab | REMOVE or persist behind a real builder; today they are a browser toy |
| `build.outputDir`, `build.indexFile`, `build.errorPage` | N (static runner unavailable) | Runner form | REMOVE with the runner |
| `build.namespace`, `build.deploymentName`, `build.serviceAccountName` (kubernetes) | N | Runner form | REMOVE; unavailable runner fields must not be settable |
| `build.queueName`, `build.concurrency`, `build.maxRetries` (worker) | N | Runner form | REMOVE; `maxRetries` also collides with restart attempts |
| `build.jobName`, `build.datacenter`, `build.nomadNamespace` | N | Runner form | REMOVE |
| `build.mock.*` (`implements`, `engine`, `source`, `behavior`, `previewOnly`) | N | none | REMOVE; mock is a preview mode |
| `build.watchPaths`, `build.autoDeploy`, `build.rootDirectory` | C (saved as providerConfig) | Build tab | duplicates of `source.*`; keep one spelling |

### 5.3 Runtime

| Field | Consumer | Editor | Verdict |
|---|---|---|---|
| `runtime.resources.cpu/memory` | C | Runtime tab | registered under new names — migration must map, not duplicate |
| `runtime.resources.reservations.cpu/memory` | C | Runtime tab | MISSING keys |
| `runtime.resources.storage` | N (refused) | none | REMOVE the field; the screen still shows it |
| `runtime.port` | C | Runtime sheet | MISSING key (highest operational value) |
| `runtime.ports` | C | Runner form | MISSING key |
| `runtime.processes[]`, `[].replicas`, `[].resourceLimits`, `[].command` | C | none | MISSING key; multi-process services are uneditable |
| `runtime.portMappings[]` | C | ports page | MISSING key; affects `recreate`/`rollout` |
| `runtime.volumes[]` (typed) | partial (teardown only) | none | MISSING key; plan still reads legacy `volumeMounts` |
| `runtime.volumeMounts[]` | C | Runner form | MISSING key; the only `destructive` trigger |
| `runtime.secretRefs[]` | C | Runner form | MISSING key |
| `runtime.autoscale.enabled`, `.min/max/targetCpu/scaleDownDelayMin` | N (browser only) | Runtime tab | REMOVE until an autoscaler exists |
| `runtime.update.strategy`, `.maxSurge`, `.maxUnavailable`, `.rollbackOnFailedHealth` | N (browser only) | Runtime tab | REMOVE; the swarm update fields in the registry replace them |
| `runtime.constraints[]` | N | Placement panel | REMOVE |
| `runtime.environmentStrategies` | N (DTO only, no column) | none | REMOVE from the DTO |
| `runtime.gracefulShutdownSeconds` | C | Runtime tab | registered as `runtime.stopGracePeriodSeconds`; parity is stale |
| `runtime.restart.condition/maxAttempts/delaySeconds` | C | Runtime tab | registered as `runtime.restart*`; migration only |

### 5.4 Health and env rules

| Field | Consumer | Editor | Verdict |
|---|---|---|---|
| `health.type` (dashboard) | N | segmented control | REMOVE; it only chooses which columns to write |
| `health.headers` (dashboard) | N | text area | REMOVE |
| `deploy.envRules.healthGate` | C (state machine) | env form | MISSING key; no description of what strict/lenient/off do |
| `deploy.envRules.trafficPolicy.*` | N (validation only) | env form | REMOVE or wire into rollback |

### 5.5 Networking and group security

| Field | Consumer | Editor | Verdict |
|---|---|---|---|
| `network.networkMode` | C | Runner form | registered as `runtime.networkMode` |
| `network.service.dnsProviderId`, `.zoneId`, `.zoneName`, `.recordType`, `.recordContent`, `.proxied`, `.autoProvision`, `.visibility`, `.tls.enabled`, `.tls.httpRedirect`, `.dnsRecords` | C (DNS/edge) | DNS panel | MISSING keys; the whole aggregate is outside the registry |
| `network.customDomains` | C elsewhere (not routes) | domains page | MISSING key; not authoritative for routes (Appendix B) |
| `network.traefikConfig` | N (refused) | none | REMOVE the column |
| `network.boundary`, `.stance`, `.mutualTls`, `.range`, `.dnsSuffix`, `.egress` | D | group form | server consumer is the missing piece (S7) |
| `network.routing.middlewares` | D | group form | server consumer missing; unrelated to the middleware kind registry |
| `network.providers.allow.*` (5 keys) | D (legacy narrowing) | none | REMOVE as settings; keep only as `allow` rows if narrowing survives |

### 5.6 Deploy and release

| Field | Consumer | Editor | Verdict |
|---|---|---|---|
| `release.retention.maxSuccessfulDeployments`, `.maxImages`, `.keepArtifacts`, `.autoCleanup` | C (retention/GC) | none | MISSING keys |
| `release.retention.cleanupSchedule` | N | none | REMOVE; the sweep is time-driven |
| `release.preDeployCommand`, `.postDeployCommand`, `.lifecycleCommandTimeoutSeconds` | C (executor) | Runner form | MISSING keys |
| `release.strategy` | N | Runner form | REMOVE; five strategy vocabularies (inventory §9b) |
| `deploy.strategy.environment` | C (state machine) | env form | MISSING key; collides with `release.strategy` |
| `deploy.autoDeploy` | C (trigger) | env form | MISSING key; three spellings |
| `deploy.envRules.startupMode`, `.replicas`, `.profiles` | N | env form | REMOVE or enforce; `replicas` is displayed but the accessor reads `projects.settings` |
| `deploy.environment.deploymentConfig.*` (6 keys) | 1 of 6 (fallback) | legacy form | REMOVE 5 of 6; identical keys elsewhere |
| `deploy.environment.resourceLimits` | N | legacy form | REMOVE |
| `deploy.environment.requireApproval` | N (displayed as a gate) | approval panel | REMOVE; the real gate is the project key |
| `deploy.link.enabled`, `.disabled` | C (trigger) | matrix | MISSING keys; two ways to disable |
| `deploy.link.replicas`, `.strategy` | recorded into `effectiveConfig` only | matrix | REMOVE as overrides; they never reach the runner |
| `deploy.link.providerRefOverride`, `.runnerRefOverride`, `.dependencyLinkPolicy` | N | none | REMOVE |
| `deploy.enabled` | C | service menu | MISSING key |
| `deploy.hook.tokenHash`, `.tokenPrefix`, `.rotatedAt` | C (hook auth) | mock panel | MISSING key/panel; real server feature, fake UI |
| `deploy.serviceType` | N (UI hint) | wizard | Keep out of settings; label only |
| `deploy.blueprint.*` (6) | N on create | launcher | MISSING consumer; the blueprint is never read when creating a service |
| `deploy.group.environments.*` | C (declaration) | group form | two environment models; needs a migration, not a key |
| `deploy.group.releases.rollout`, `.approvals`, `source.trigger`, `source.builder`, `runner.engine`, `runner.restart`, `runner.nonRoot`, `runner.readOnlyRoot`, `placement.regions` | D | group form | server consumer missing; security flags (`nonRoot`, `readOnlyRoot`) are the highest-value ones |

### 5.7 Preview

| Field | Consumer | Editor | Verdict |
|---|---|---|---|
| `preview.branches` | C (GitHub push) | none | MISSING key; keep |
| `preview.backend.mode/targetService/targetEnvironment/database/url/credentialRef/mockRef/derive` | C (preview dry-run + run plan) | none | MISSING keys; 9 modes, 3 aliases |
| `preview.linkedServices[]` | C (dry-run) | none | MISSING key; duplicates dependency target config |
| `preview.subdomainTemplate` | N | none | REMOVE |
| `preview.group.enabled/baseline/ttl/urlPattern/maxConcurrent/protection/approval/dependencies/secrets` | D (panel) | Previews tab | no server consumer; duplicate the project policy |
| `preview.template.urlPattern/namingStrategy` | C (naming) | template editor | MISSING key; `{{token}}` syntax differs from the group `{token}` |
| `preview.template.ttlHours/autoDeleteOnMerge/OnClose/envOverlayStrategy` | N (caller hardcodes) | template editor | REMOVE or wire |
| `preview.manifest.strategy/dependencyMode/ttlHours/quota` | partial (`disabled` only) | manifest editor | REMOVE 3 of 4 |
| `preview.policy.autoCleanupDays/maxPreviewEnvironments/allowForkPrPreviews` | C | project form | MISSING keys; `autoCleanupDays` doubles as log retention |
| `preview.environment.trigger.*`, `preview.environment.settings.*` | C / N | env wizard | split: trigger is consumed, settings is not |
| `preview.contract` | C (dry-run) | none | MISSING key; parity calls it project |

### 5.8 Observability

| Field | Consumer | Editor | Verdict |
|---|---|---|---|
| `observe.group.backups` | N | group form | REMOVE |
| `observe.group.alertChannel` | D (readiness) | group form | server consumer missing |
| `observe.group.owner`, `.tier` | D (readiness) | group form | server consumer missing |
| `observe.group.access.roles` | N as settings | none | REMOVE; real grants are `project_collaborators` |
| `observe.group.variables` | N server-side | Variables tab | REMOVE from settings; the env chain is elsewhere |
| `observe.service.tags/category/icon/color` | D | service header | keep out of settings |
| `observe.service.storage` | C (docker/swarm) | none | MISSING key; two accepted locations inside `metadata` |
| `observe.project.notifications.*` | C (alert rules) | project form | MISSING keys |
| `observe.project.email.*` | N (no transport) | project form | REMOVE |

### 5.9 The group registry (`SETTINGS_SCHEMA`, 42 keys)

This is a second, authoritative registry served by `svc-project`
(`settings-schema.service.ts`) and mirrored in the dashboard as `BUNDLED_SCHEMA`
(`schema/default-schema.ts:36`). No key appears in `SETTING_SPECS`. Test coverage for all 42 is the
schema/catalog consistency pair (`schema.spec.ts:35`, `settings-schema.data.spec.ts:17-58`) plus the
dashboard's availability specs; there is no consumer test for any of them.

| Key | Consumer | Editor | Cond | Inh | Impact | Verdict |
|---|---|---|---|---|---|---|
| `domains.domain`, `domains.dnsProvider`, `domains.issuer` | D | T / provider-select / S | domain set; issuer rule | group layer only | none | MISSING server consumer |
| `providers.allow.dns/registry/git/secrets/notification` | D (legacy narrowing) | X | — | group | none | MISSING; no editor on a page |
| `providers.gitHost`, `providers.registry`, `providers.secretManager` | D | S | — | group | none | MISSING server consumer |
| `source.trigger`, `source.builder` | D | S | — | group | none | MISSING; vocabulary differs from `builderId` |
| `runner.engine`, `runner.restart` | D | S | — | group | none | MISSING; bare modes |
| `runner.nonRoot`, `runner.readOnlyRoot` | D | B | — | group | none | MISSING; security flags with no runner reader |
| `network.boundary`, `.stance`, `.mutualTls`, `.range`, `.dnsSuffix`, `.egress` | D | B/S/T | `isBoundary` | group | none | MISSING; S7 |
| `routing.middlewares` | D | X (6 fixed) | — | merge | none | MISSING; a second middleware vocabulary |
| `variables.vars` | D | M | — | merge | none | MISSING; never becomes workload env |
| `placement.regions` | D (option source) | X | — | merge | none | MISSING |
| `releases.rollout`, `releases.approvals` | D | S/B | — | group | none | MISSING; bare modes |
| `previews.enabled/baseline/ttl/urlPattern/maxConcurrent/protection/approval/dependencies/secrets` | D (panel) | B/S/T/N | `previewsOn` + option rules | group | none | MISSING; on no settings page |
| `access.roles` | N | none | — | merge, `appliesTo: []` | none | REMOVE |
| `operations.backups` | N | S | — | group | none | REMOVE |
| `operations.alertChannel` | D | provider-select | — | group | none | MISSING server consumer |
| `ownership.owner`, `ownership.tier` | D (readiness) | S | — | group | none | MISSING server consumer |

The 42 group keys are the **only** surface an operator sees on a group, and none of them is evaluated
by the server registry, previewed, enforced by a lock the server reads, or applied to a deploy. That is
systemic defect D1.

---

## 6. Top 20 gaps by operator value

Ranked by "how much damage does the lie do". Each fix is the smallest change that removes the lie.

| # | Gap | Evidence | Smallest fix |
|---|---|---|---|
| 1 | A restart/network/grace change previews as `noop` while the deploy replaces the task | `settings-impact.ts:108-214` has no restart, network or grace artifact | Add `restart`, `networkMode`, `stopGraceSeconds` to `WorkloadArtifacts` and compare them; severity `rollout` (swarm) / `recreate` (docker). ~20 lines + one test per field. |
| 2 | A per-environment value saves, shows in the form, and never reaches a deploy | `service-settings.service.ts:186-193` resolves it; `deployment.repository.ts:822-833,865` reads `env_kind IS NULL` only | Pass the target environment kind into `getRuntimeConfigurationSeed`, apply env rows after service rows, and honour `scope` when writing. |
| 3 | A service-scoped key can be written into an environment overlay; the read then reports `wrong-scope` and ignores it | `patch()` never checks `spec.scope`; `resolve.ts:180-196` skips it | Refuse in `patch` when `environmentKind !== null && spec.scope !== 'environment'` (4xx naming the key). One guard, one test. |
| 4 | Any group setting makes every descendant service's Settings page warn "Some inherited values conflict" | `layersOf` puts group rows into the resolver; the group keys are undeclared in `SETTING_SPECS`; `resolve.ts:147-155` reports `unknown-key`; the form renders `view.issues` | Union the registries or filter group keys before resolution. Until then, suppress `unknown-key` for keys the group schema declares. |
| 5 | Group settings silently revert on a refused save | `store.ts:221-237` catches and refetches with no message; `group.repository.ts:516-570` validates only enforced containment | Surface the error toast with the server reason; add per-key `setSetting` writes. |
| 6 | Two tabs editing group settings lose each other's changes | `group.repository.ts:600-639` deletes and re-inserts every row; no revision guard | Add a tree revision (or `updatedAt` precondition) to `groups.save` and return 409. |
| 7 | `runtime.health.enabled = false` erases every probe field, with no way to restore it | `settings-to-service-config.ts:211-229` clears 11 columns | Store an explicit `enabled` (or keep the fields and gate emission); at minimum preview the loss as `destructive`. |
| 8 | The preview can be stale and still accepted | no `expectedImpactHash` in the contract or writer (`service/settings.ts:141-157`, `projects-write.service.ts:74-99`) | Add the field and compare it inside the write transaction (D4). |
| 9 | Settings changes leave no history | `service-settings.repository.ts:236-303` writes rows only | Call `recordConfigRevision` (exists in schema/contracts, no writer) with the before/after patch. |
| 10 | `build.args`/`source.rootPath` are described as unconsumed for the wrong reason, so the triage is wrong | `specs.ts:26-28,74-77` vs `service-config-parity.ts:158,180` | Fix the reasons: the columns are read; the *keys* are unmapped. Then wire the two one-line mappings or remove the keys. |
| 11 | `runtime.stopGracePeriodSeconds` has zero tests and a stale parity entry | `service-config-parity.ts:195-198` says pending; `deployment-request-resolution.ts:706-708` reads it | One compiler test + one impact test; correct the parity row. |
| 12 | `supports` never refuses anything because the facts are defaults | `service-settings.service.ts:126-142` hardcodes runner `swarm`, builder `dockerfile`, primitive `api`, env kind `production` | Read the last deployment's runner (or refuse when unknown). Until then, remove `supports` from the slice rather than pretend. |
| 13 | Hidden keys are writable through the API | `validate.ts:196-219`: `visible: false` skips the capability branch but not the type/check path | Add `if (!availability.visible) refuse` in the write path (not the read). |
| 14 | There is no guard that a `plan` key is actually mapped | `registry.ts:26` checks only that a target string exists | One test: for every `consumer:'plan'` key, `settings-to-service-config.ts` contains the key literal. Fails today for 0 keys and catches drift tomorrow. |
| 15 | A consumed column cannot be set from Settings (port, volumes, build args, release commands) | §4 | Add keys in the order of operator value: `runtime.port`, `runtime.volumeMounts`, `build.buildArgs`, `release.preDeployCommand`. |
| 16 | The impact engine can never report `destructive` or `route` from a settable key | `artifacts.ts:173-204` implements both; the registry has no volume, port or route key | Same as #15; `route` needs the domain-mapping key. |
| 17 | Group writes accept any key and any JSON value | contract `key: z.string().trim().min(1)`, `value` union (`group/index.ts:227-233`); the repository validates nothing else | Validate `key` against the served schema and `value` against its control before insert. |
| 18 | A group requirement is browser-only | `availability.ts:95-98` evaluates `requires`; `group.repository.ts:345-399` never does | Evaluate the same condition server-side on `setSetting`/`apply`. |
| 19 | Defaults live in two places, so provenance is wrong | registry defaults (`specs.ts`) vs column defaults (`deployment.ts:211,214,219`); `health.path`, `health.retries`, `health.host` show "not set" but deploy with a value | Make the registry the single default source, or mirror the column defaults into the specs and test equality. |
| 20 | No browser scenario exists for the Settings page | `qa/cases/` has no settings case; S6's exit requires `qa/cases/settings.mjs` | Write the one scenario: save a replica change, reload, assert the value, open preview, assert `scale`. |

Two gaps were deliberately left out of the 20 because they are structural, not operator-visible:
"no impact report for any group write" and "no `expectedImpactHash`" (the latter is #8).

---

## 7. Keys that should be removed

### 7.1 From `SETTING_SPECS`

| Key | Why |
|---|---|
| `build.composeFile` | No reader at any layer. `builderConfig.composeFile` is pending and the compose runner auto-detects the file (`service-config-parity.ts:261-264`). The registry reason ("compose deploys still read the legacy provider config") is also wrong: they read `providerConfig.dockerfilePath`, not a compose field. |
| `build.args` | Duplicate and misleading. It collides with `build.buildArgs` (the consumed one) and its stated reason contradicts `service-config-parity.ts:180`. The underlying `builderConfig.args` is recorded but no runner executes argv, so a key here promises an execution that does not happen. |
| `source.rootPath` | No executor: the builder clones the repo root and only `effectiveConfig.rootPath` records the value (`builder-detection.ts:25`). Keeping it on the form, even read-only, is the exact "promised a change that did nothing" the file header says it avoids. |

`runtime.health.enabled` is **not** removed, but it must stop being a switch: either it stores a real
flag or it becomes "Remove the health check" with a destructive preview.

### 7.2 From the `SettingSpec` type (declared, never honoured)

| Member | Evidence | Action |
|---|---|---|
| `binding.consumer: 'display'` | No spec uses it; `isSettable` treats it as settable (`spec.ts:210-212`) | Delete the variant, or implement a read-only binding. |
| `enforceable?: boolean` | Never read anywhere; the group editor locks any key | Delete until the group lock honours it. |
| `defaultFrom?: string` | Validated by `registry.ts:52-59`; the resolver only reads `spec.default` (`service-settings.service.ts:154-157`) | Implement it or delete it. A validated lie is worse than an absent feature. |
| `SETTING_SECTIONS` entries `networking`, `deploy`, `preview`, `observability` | No key uses them (`specs.ts:502-510`) | Trim to sections that exist, or add the keys in §4/§5. |

### 7.3 From the group registry

`access.roles` (no consumer, no editor, not grants), `operations.backups` (no consumer, no editor),
`providers.allow.*` (no editor; survives only as legacy narrowing), `previews.*` (no server consumer;
duplicated by the project preview policy), `source.trigger`/`runner.engine`/`releases.rollout` (bare
modes with no parameters — either expand or drop).

### 7.4 Legacy columns to delete at S12

`services.traefikConfig`, `resourceLimits.storage`, `deploymentRetention.cleanupSchedule`,
`metadata.customData/tags/category/icon/color` (as settings), `preview.subdomainTemplate`,
`environments.preview_settings`, `environments.resourceLimits`,
`environments.deploymentConfig.{healthCheckEnabled,rollbackEnabled,maxInstances,deployTimeoutMinutes}`,
template `ttlHours/autoDeleteOnMerge/OnClose/envOverlayStrategy`, manifest
`preview.{dependencyMode,ttlHours,quota}`, and every unavailable-runner `builderConfig.*` field.

---

## 8. The three systemic defects

### D1 — Two registries, one write path, zero validation

**What is true.** There are two disjoint key namespaces; the group schema itself exists twice, with its
labels in a third place.

| Home | Keys | Served by | Evaluated by a server |
|---|---|---|---|
| `packages/contracts/entities/.../specs.ts` | 32 (`runtime.*`, `build.*`, `source.rootPath`) | `registry.ts` → project settings read/patch | yes (resolve/validate/impact) |
| `apps/api/tier/project/.../group/settings-schema.data.ts` | 42 (`domains.*`, `network.*`, …) | `GET /groups/schema` | no (data only) |
| `apps/dashboard/src/domains/tree/schema/default-schema.ts` (BUNDLED_SCHEMA) | same 42 | fallback when the server is silent | no |
| `apps/dashboard/src/domains/tree/catalog.ts` (key defs) | same 42 | labels/modes | no |

The intersection of the two key sets is empty. Consequence chain, all file-grounded:

1. A group writes `domains.domain` through the group Settings screen.
2. `ServiceSettingsRepository.read` walks the group lineage and loads that row
   (`service-settings.repository.ts:143-172`).
3. `layersOf` puts it in the project/group layer (`service-settings.service.ts:159-181`).
4. `resolveSettings` reports `unknown-key` for it (`resolve.ts:146-155`).
5. `viewOf` returns those issues; the form renders "Some inherited values conflict"
   (`settings-form.tsx:334-338`).

So the two surfaces do not compose: using the group screen pollutes every service screen below it.

**The write path is unvalidated.** `groups.setSetting` and `groups.apply` accept
`key: z.string().trim().min(1)` and a five-shape JSON value (`contracts/project/modules/group/index.ts:227-233`).
The repository checks exactly one thing: an enforced ancestor's value must still be contained
(`group.repository.ts:357-370,558-570`). It does not check that the key exists, that the value matches
its control, that an `appliesWhen`/`requires` holds, that the key belongs to the node's `appliesTo`, or
that an environment-scoped key may be stored for that environment kind. A typo is stored forever and
never read.

**And it rewrites the world.** The dashboard saves group settings by sending the entire tree
(`store.ts:221-237`), and the server deletes every setting row for the tenant's groups and re-inserts
(`group.repository.ts:621-639`). Two consequences: any concurrent edit is lost, and a failed save is
swallowed by `.catch(() => invalidate)` with no operator-visible reason (`store.ts:232-234`).

**Blast radius.** S2/S6 cannot be "done" while the group surface writes into a table the service
resolver does not understand, and the service surface cannot be trusted while an unrelated group write
can add warnings to it.

### D2 — Environment overlays are write-only

**What is true.** Three keys are `scope: 'environment'` (`specs.ts:101,119,187`). The write path
stores any key with an `env_kind`, because `patch` never consults `spec.scope`
(`service-settings.service.ts:527-631`). The read model resolves them (`service-settings.service.ts:186-193`)
and reports `wrong-scope` for the rest (`resolve.ts:180-196`). Neither deploy nor preview reads them:

- Deploy seed: `and(eq(serviceId), isNull(serviceSettings.envKind))` (`deployment.repository.ts:828-833`);
  group rows: `isNull(groupSettings.envKind)` (`:863-866`).
- Preview: `getRuntimeConfigurationSeed` is the only input (`settings-impact.ts:44-60`), and the runtime
  contract has no `environmentKind` (`deployment-settings-impact.service.ts:13-25`); the BFF accepts one
  and drops it when calling runtime (`projects-write.service.ts:129-151`).

**Reproduction.** Open a service's Settings, choose "Production", change Replicas, Save. The value
persists with `env_kind = 'production'`, the read model shows it, and a production deploy uses the
service-scope value. Nothing tells the operator.

**Second-order bug.** Group rows for the same key at the same depth, one null and one
`production`, are merged by sorting only on `depth` (`service-settings.service.ts:172-176`) with no
`ORDER BY` in the query (`service-settings.repository.ts:143-157`). Which one wins is database order.
That is non-deterministic provenance for exactly the inheritance the resolver claims to guarantee.

**Blast radius.** The environment dimension of the model is decorative. D5 (`overrides.settings`) is
unimplemented, and `serviceSettingsOverlaySchema` (`envelope.ts:24-30`) is dead code.

### D3 — Conditions and locks are advisory; the preview understates

**Facts are guesses.** `factsOf` fills `runner: blueprint?.runnerKind ?? 'swarm'`,
`builder: service?.builderId ?? 'dockerfile'`, `primitive: 'api'`, `environmentKind: 'production'`,
`tls: true`, `nodeCount: 1` (`service-settings.service.ts:126-142`). The `supports` selector therefore
evaluates against defaults, not reality, and no key in the slice can fail it. A compose service is
treated as a swarm service; a kubernetes service is treated as a dockerfile builder.

**Hidden is not enforced.** `validateSettings` skips the capability refusal when a field is invisible but
still type-checks and check-tests a supplied value (`validate.ts:196-237`). A patch can set
`build.dockerfilePath` on a nixpacks service or `runtime.health.command` with health "disabled"; the
server accepts it. `requires-key` is validation-only by construction (`evaluate.ts:158-164`), and the
group side's `requires`/`optionRules` are evaluated only in the browser (`availability.ts:50-99,204-269`).

**The preview cannot see five keys.** `WorkloadArtifacts` has no restart, network-mode or grace field
(`artifacts.ts:15-61`), and `artifactsOf` builds only command, replicas, resources, env, mounts, ports,
health, placement, routes (`settings-impact.ts:108-214`). So `runtime.restartPolicy`,
`runtime.restartMaxAttempts`, `runtime.restartDelaySeconds`, `runtime.networkMode` and
`runtime.stopGracePeriodSeconds` all preview as `noop`. The existing spec tests replicas, CPU, health
path, health method, expected status, update shape and the wrong-type case — not one of the five
(`settings-impact.spec.ts:40-96`). That is the test suite agreeing with the bug.

**And the report is optional.** The form only computes it when "Preview impact" is pressed
(`settings-form.tsx:271-278`); Save is disabled only by a clean patch (`:286-302`); `notices`,
`confirmations`, `truncated` and `readyToSave` are never rendered (`:306-338`). A blocked preview does
not block the button. The server refuses the write, so the data is safe, but the operator learns nothing
until the toast.

**Locks are half-real.** The group lock is enforced on write by `containsSettingValue` in both tiers
(`group.repository.ts:357-370`, `service-settings.service.ts:443-460`), but `enforceable` is ignored,
`etagOf` counts only service rows and their versions (`service-settings.service.ts:123-124`), and no
`tree_revision` exists. A group can start enforcing a key between a service read and its write without
invalidating the service etag.

---

## 9. Definition of done — a reviewer's checklist

Run from `products/internal/deployer`. "Fails today" is the expected result before the fix; the point
is that each check is mechanical.

### 9.1 Registry and compiler

- [ ] `bun x vitest run packages/contracts/entities` passes, and `validateRegistry` is called by both
      the spec and the schema endpoint (it is: `registry.ts:12-78`, `settings-registry.spec.ts:6-9`).
- [ ] **New** `registry-consumer.spec.ts`: for every spec with `consumer: 'plan'`, the key literal
      appears in `settings-to-service-config.ts`. **Fails today?** No (all 29 appear), but it fails the
      moment a key is added without a mapping. This is the guard that does not exist.
- [ ] For every `consumer: 'none'` key, a write of that key returns a 4xx whose message is
      `binding.reason`. `validate.ts:198-208` does this; assert it over the real registry, not a
      synthetic spec.
- [ ] No key is settable while `availabilityOf(...).visible === false`. **Fails today** (D3).

### 9.2 Inheritance and scope

- [ ] Set `runtime.replicas` with `environmentKind: 'production'` → 4xx naming `scope`. **Fails today.**
- [ ] Set `runtime.cpuCores` with `environmentKind: 'production'`, deploy to production, assert the
      resolved plan carries the override. **Fails today** (D2).
- [ ] Group enforces a key, service writes a lower value → 4xx; service unsets → 4xx. Covered by
      `service-settings.service.spec.ts:163-216` and `group.repository.ts:357-370`.
- [ ] A group value and a group environment value at the same depth resolve deterministically; add an
      `ORDER BY` or an explicit layer per env kind. **Fails today** (non-deterministic sort).
- [ ] `explain(key)` returns the same value the deploy used. For `runtime.health.path` on a fresh
      service, it currently says `ABSENT` while the column is `/health`. **Fails today.**

### 9.3 Impact

- [ ] For each of the 29 consumed keys, one test asserts the preview severity:
      replicas → `scale`; cpu/memory/command/health.* → `rollout` (swarm) / `recreate` (docker);
      restart*/networkMode/stopGrace → `rollout`/`recreate`; update.* → `release`;
      dockerfilePath → `noop` **with a notice** ("a new image will be built").
      **Fails for 5 keys today.**
- [ ] A removed volume previews `destructive` with a typed confirmation. Unreachable today because
      there is no volume key.
- [ ] Save requires a preview whose `impactHash` matches the patch (`409 ImpactStale`). No such
      contract field exists. **Fails today.**
- [ ] The form disables Save while `readyToSave === false` and renders `notices`/`confirmations`.
      **Fails today.**

### 9.4 Durability and audit

- [ ] Save → reload shows the value with its source. Covered by the read model + `model.spec.ts`.
- [ ] Save → deploy → the sealed plan contains the value. True for service-scope plan keys; false for
      env-scope values and all group keys.
- [ ] Save → `config_revisions` has a row with actor, before/after, and the history screen lists it.
      **Fails today** (no writer).

### 9.5 Group surface

- [ ] A group write of an unknown key is refused with the key name. **Fails today.**
- [ ] A group write of a value that fails its control (e.g. `network.range = "nope"`) is refused
      server-side. **Fails today.**
- [ ] A refused group save shows the reason; the draft is not silently discarded. **Fails today.**
- [ ] Two saves from the same stale tree: the second returns 409. **Fails today.**
- [ ] A service below a group with settings shows zero `unknown-key` issues. **Fails today.**

### 9.6 Browser scenario

- [ ] `qa/cases/settings.mjs` exists and: opens a service Settings page, changes Replicas, asserts the
      preview says `scale`, saves, reloads, asserts the value, opens a health field, asserts a
      condition-hidden field is absent, and asserts a consumer-none key has no control. **Missing.**

A reviewer can run 9.1–9.3 without a browser; 9.4–9.6 need the stack. If only one check is added, make
it the `registry-consumer` guard: it is the cheapest protection against the "key that validates and does
nothing" class, which the type system currently permits.

---

## 10. Order to fix, mapped onto S0–S12

The dependency order is the program's, not a preference. Each row names the stage and the exit test.

| Stage | Fix | Depends on | Exit |
|---|---|---|---|
| **S0** (add rows 0.11–0.13) | 0.11 `registry-consumer` guard; 0.12 group write refuses unknown key + bad value and returns a typed 4xx; 0.13 impact-severity regression tests for restart/networkMode/stopGrace (written failing first) | — | The three tests fail before the fix and pass after; no schema change. |
| **S0** | 0.7/0.9 completion: all settings writes (group and service) answer a typed 4xx instead of reverting silently; add a tree revision precondition to `groups.save` | 0.12 | A refused group save names the reason; two stale saves → 409. |
| **S1** | No change; the DSL already has `compare` and the evaluator is shared | — | `evaluate.spec.ts` unchanged. |
| **S2** | One registry: group keys become declared specs with a `consumer` of `project`, `display` or `none`; delete `enforceable`, `defaultFrom` and the `display` variant (or implement them); merge the two key sets; per-key `setSetting`; remove the three dead keys | 0.11–0.13 | `comm` of the two key lists is no longer applicable (one list); group settings produce no `unknown-key`; the read model and the group screen share one schema. |
| **S2** | Environment overlays: write-side scope guard, deploy-side `env_kind` application, deterministic layer order | S2 registry | A production override appears in a production plan; a service-scope key in an env overlay is refused. |
| **S3** | Extract `buildSwarmSpecInput`/`buildContainerCreateInput`; add restart, networkMode, stopGrace to the artifact model | — | Goldens byte-identical; the three new artifacts compare correctly. |
| **S4** | `compileServiceSettings` becomes the body of `resolveDeploymentRequest`, reading only settings; bindings replace the `if` ladder and the parity table; facts from the last deployment or a refusal | S3 | Every `consumer:'plan'` binding is exercised by the compiler test; a missing/wrong-typed key fails naming it; `supports` refuses a compose service. |
| **S4** | Add the missing consumed keys in operator-value order: `runtime.port`, `runtime.volumeMounts`, `build.buildArgs`, `release.preDeployCommand`/`postDeployCommand` | S4 compiler | A port change is a `recreate`/`rollout`; a removed mount is `destructive`. |
| **S5** | Impact engine consumes the compiled artifacts only (delete the project-tier `artifactsOf`); add `release` for update, `noop`+notice for build inputs; hash round-trip | S4 | 29/29 severities match the runner; `impactHash` round-trips; `409 ImpactStale`. |
| **S6** | Write path and diff sheet: server-side visibility/scope enforcement, Save disabled on blocked, `expectedImpactHash` in the transaction, history via `recordConfigRevision`, `qa/cases/settings.mjs` | S5, S2 | 9.2–9.6 pass; one browser scenario green. |
| **S7** | `network.*` group keys gain a server consumer through the ingress model; `routing.middlewares` becomes the kind registry, not a six-value list | S2 | A boundary/stance change reaches the published document or is refused. |
| **S8** | Route deltas into the report; route keys added | S7 | A domain-mapping change is a `route` item, not a silent edit. |
| **S9** | `setting-field` contributions: runner purposes (`nonRoot`, `readOnlyRoot`), placement, preview policy | S4 | A contributed field validates and reaches a plan or is refused by name. |
| **S10** | No settings work | — | — |
| **S11** | Prediction vs actual: the release manifest carries the impact; a drifted deploy shows a badge | S5 | A drift is visible, not a log line. |
| **S12** | Delete: `SERVICE_CONFIG_PARITY`, `BUNDLED_SCHEMA`, the 42-key duplicate, the legacy columns in §7.4, the browser-only build/runtime toys | all | Repo-wide grep for each deleted symbol is empty; `bun check` per tier. |

The critical path is **S0.11–0.13 → S2 → S3/S4 → S5 → S6**. D1 blocks S6; D2 blocks C5; D3 blocks
C4/C6. Nothing in S7–S11 should start before S4, because every later slice reads the compiler's output.

---

## Appendix A — evidence index

| Area | File:lines |
|---|---|
| Registry | `packages/contracts/entities/src/entities/settings/specs.ts:14-495`; sections `:502-510`; duplicate/index maps `:497-500` |
| Registry rules | `.../settings/registry.ts:12-78` |
| Registry test | `.../__tests__/settings-registry.spec.ts:6-49` |
| Envelope / overlay schema (unused) | `.../settings/envelope.ts:15-33` |
| Spec type | `packages/capabilities/src/spec.ts:18-23` (binding), `:109-133` (spec), `:119` (`defaultFrom`), `:123` (`enforceable`), `:185-207` (availability), `:210-212` (`isSettable`) |
| Conditions | `.../condition.ts:17-87`; `.../evaluate.ts:84-187` |
| Resolver | `.../resolve.ts:137-333`; env scope `:180-196`; locks `:201-244`; allows `:289-304`; resolve test `resolve.spec.ts:32-181` |
| Validation | `.../validate.ts:156-240`; test `validate.spec.ts:44-95` |
| Impact vocabulary | `.../impact.ts:8-16,57-93` |
| Artifact diff | `.../artifacts.ts:15-61,84-215`; destructive `:173-188`; routes `:198-204`; test `artifacts.spec.ts:41-103` |
| Service settings service | `apps/api/tier/project/src/modules/service/services/service-settings.service.ts:123-142` (etag/facts), `:150-207` (layers), `:209-270` (view), `:293-344` (toy artifacts), `:373-484` (preview), `:527-633` (patch) |
| Service settings repository | `.../repositories/service-settings.repository.ts:81-84` (env filter), `:143-172` (group rows), `:186-204` (values), `:236-303` (apply) |
| Service settings table | `packages/nest/schema/src/global/project/service-settings.ts:1-49` |
| Service settings test | `.../service-settings.service.spec.ts:139-358` |
| Compiler | `apps/api/tier/runtime/src/modules/deployment/services/settings-to-service-config.ts:19-283`; grace `:201-209`; health clear `:211-229` |
| Compiler test | `.../settings-to-service-config.spec.ts:37-138` |
| Resolver seed | `.../deployment-request-resolution.ts:434-527` (runner options), `:706-708` (grace); `.../deployment.repository.ts:727-891` (seed), `:822-833,863-866` (env filter), `:876-886` (effective merge) |
| Impact from real plan | `.../settings-impact.ts:33-88` (update special case), `:108-214` (artifacts); service `deployment-settings-impact.service.ts:13-63`; test `settings-impact.spec.ts:40-96` |
| Parity table | `.../service-config-parity.ts:61-312`; rootPath `:158`; builderConfig.args `:180`; grace `:195-198`; composeFile `:261-264` |
| Group schema | `apps/api/tier/project/src/modules/group/settings-schema.data.ts:45-53` (pages), `:58-327` (42 specs); service `settings-schema.service.ts:1-7`; test `settings-schema.data.spec.ts:17-58` |
| Group writes | `.../repositories/group.repository.ts:345-399` (`setSetting`), `:516-664` (`apply`, delete+insert `:621-639`) |
| Group contract | `packages/contracts/project/modules/group/index.ts:38-53` (value), `:227-233` (input key), `:380` (`save`) |
| Group editor | `apps/dashboard/src/domains/tree/components/settings/use-setting-editor.tsx:62-249` |
| Group availability | `apps/dashboard/src/domains/tree/schema/availability.ts:50-99,204-269` |
| Group persistence | `apps/dashboard/src/domains/tree/store.ts:221-237` (save), `:247-274` (apply), `:232-234` (swallowed error) |
| Bundled duplicate | `apps/dashboard/src/domains/tree/schema/default-schema.ts:1-194`; `catalog.ts:70` |
| Service settings form | `apps/dashboard/src/domains/service-settings/components/settings-form.tsx:41-57` (env list), `:286-302` (save), `:306-338` (impact/issues) |
| Dashboard model | `.../service-settings/model.ts:47-66` (patch), `:92-121` (rows) |
| Dashboard test | `.../service-settings/model.spec.ts:32-92` |
| BFF composition | `apps/api/tier/bff/src/modules/projects/services/projects-write.service.ts:74-165` |
| Contracts | `packages/contracts/project/modules/service/settings.ts:129-195`; `packages/contracts/bff/modules/services.ts:184-232` |
| History (no writer) | `packages/nest/schema/src/global/project/config-revision.ts:41`; `packages/contracts/project/modules/config-repo/index.ts:292` |
| Column defaults | `packages/nest/schema/src/global/project/deployment.ts:196,211-219` |
| Program | `docs/architecture/24-extensibility-program.md:100-250,286-405` |

## Appendix B — claims checked and refuted

| Claim | Where | Reality |
|---|---|---|
| "`build.args`: nothing applies `builderConfig.args` to a build yet" | `specs.ts:74-77` | `builderConfig.args` is `plan('effectiveConfig.args')` (`service-config-parity.ts:180`) and is recorded. The missing piece is argv execution, not the mapping. The reason is wrong; the triage may still be right. |
| "`source.rootPath`: no builder or runner reads it yet" | `specs.ts:26-28` | The column is declared `plan` (`service-config-parity.ts:158`) and recorded into `effectiveConfig.rootPath`; the builder ignores it (`builder-detection.ts:25`). The key has no consumer because nothing maps it, not because nothing reads the column. |
| "`build.composeFile`: compose deploys still read the legacy provider config" | `specs.ts:55-57` | The compose runner auto-detects the file; `builderConfig.composeFile` is pending (`service-config-parity.ts:261-264`). Compose deploys read `providerConfig.dockerfilePath`, so the sentence describes a different key. |
| "`builderConfig.gracefulShutdownSeconds` is pending; the swarm runner hardcodes 30s" | `service-config-parity.ts:195-198` | `resolveDeploymentRequest` reads it (`:706-708`) and the swarm runner uses it with a 30s fallback (`swarm-runtime-runner.service.ts:799`). The parity row is stale. |
| "Group settings are part of the effective configuration: a group value applies to every service below it" | `deployment.repository.ts:835-836` | It is merged into the seed map, then only registry keys are mapped onto the saved service (`settings-to-service-config.ts:19-283`). Every group key is dropped. |
| "The impact hash is verified by the writer" (D4) | `24-extensibility-program.md:341` | No `expectedImpactHash` in either contract and no comparison in either writer. |
| "`etag` = row version + ancestor `tree_revision`" (D4) | `24-extensibility-program.md:341` | `etagOf` uses only service rows and their versions (`service-settings.service.ts:123-124`); no `tree_revision` exists. A group change does not invalidate a service read. |
| "`recordConfigRevision` on every settings write" (D8/0.10) | `24-extensibility-program.md:345,388` | No writer exists; the table and contracts are unused. |
| "Conditions are evaluated from resolved values on server and dashboard" | design bar | Service keys: server only (the dashboard trusts `visible`). Group keys: browser only (`availability.ts`). No key is evaluated on both. |
| "`supports` filters fields to the runner" | design bar | Facts default to swarm/dockerfile/api/production (`service-settings.service.ts:126-142`); no key in the slice can fail. |
| "`health.path` is unset until configured" | form behaviour | The column defaults to `/health` (`deployment.ts:211`); the registry has no default, so provenance says `ABSENT` while the deploy uses it. Same for `health.retries` (3) and `health.host` (127.0.0.1). |
| "`customDomains` is a deploy-other route input" | `service-config-parity.ts:126` | The ingress route source reads verified domain mappings, not this column (inventory §5). |
| "The dashboard's bundled schema is a fallback" | `pages.ts:4-8` | It is a full second copy (`default-schema.ts:36-194`) that can drift from the served schema; the only guard is `schema.spec.ts:35`, which checks the catalog, not the server payload. |
| "`consumer: 'display'` is a valid binding" | `spec.ts:19` | Unused, and `isSettable` returns true for it (`spec.ts:210-212`), so it would be writable. |
| "`enforceable` controls whether a group may lock a key" | `spec.ts:122-123` | Never read; the group editor locks any key (`use-setting-editor.tsx:147-172`). |
| "`defaultFrom` is supported" | `spec.ts:118-119`, `registry.ts:52-59` | Validated but never resolved; the layer builder reads only `spec.default`. |
