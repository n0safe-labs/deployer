# 07 — Environments ledger & editor, element level

## 1. Scope & method

Every control on the four declared environment routes plus the one service
sub-route that reads the same objects: `environments-view.tsx` (441),
`EnvironmentsTable.tsx` (205), `EnvironmentFormDialog.tsx` (209),
`CloneManifest.tsx` (47), `ServiceEnvironmentMatrix.tsx` (153),
`compare/compare-view.tsx` (368), `[environmentId]/environment-view.tsx` (312),
`PromoteEnvironmentDialog.tsx` (179), `VariableTemplatesCard.tsx` (381),
`services/[serviceId]/configuration/environment/environment-view.tsx` (815).

Counts: 4 routes, 1 of 4 route-info files with query params (`compare: a,b`), 5
tables, 5 dialog components in 9 modes, 5 ledger columns, 5 row actions, 6 identity
facts, 6 rule facts, 10 rule fields, 3 stacked cards. Wave-3 settled the shape;
this slice records what each element is and where the tree already contradicts it.

## 2. Current state, element by element

### 2.1 Ledger columns (`EnvironmentsTable.tsx:70-197`)

| Column | Value | Evidence | Note |
|---|---|---|---|
| Name | `env.name` + `paused` chip | `:86-101` | plain text, **not a link** |
| Kind | badge stable/preview/ephemeral | `:102-106` | the only real type |
| Type | `env.type ?? '—'` | `:107-111` | legacy `envName` enum |
| Status | `StatusBadge` + refresh icon | `:112-129` | 5 values incl. `inactive` |
| Actions | 5 icon buttons | `:130-197` | no menu |

Absent although loaded: coverage (links at `environments-view.tsx:79`), healthy
count (`healthyServicesCount`, `contracts/project/.../utils/shared.ts:28-34`,
rendered nowhere in `apps/web`), rules, last deploy. Header: Compare, Refresh, Add
(`environments-view.tsx:286-329`).

### 2.2 Row actions — permanent icons, no row menu

Refresh (`:115-127`, recompute plus an `updatedAt` bump), Pause/Resume (`:132-159`,
tooltip only), Edit (`:160-171`, a **dialog**, never the detail route), Clone
(`:172-183`), Delete (`:184-195`, no typed name). The detail route's only inbound
link is the service page's `Config` (`...environment-view.tsx:446-454`).

### 2.3 Create / edit / clone fields (`EnvironmentFormDialog.tsx:118-183`)

`Name` (required `min(1)`; clone prefills `"<name> (clone)"`), `Kind` (3 options plus
a hint, `:156-160`), `Description` (hidden in clone, `:164`); no copy-from, rules or
trigger. Create/edit send all three (`:166-183`), clone sends name/kind
(`:186-189`). `safeParse` failures become a toast (`:92-96`): no `aria-invalid`.

### 2.4 Clone manifest rows (`CloneManifest.tsx:22-43`)

✓ "Kind, deployment rules, traffic limits and replicas" (`project.service.ts:693-696`).
✓ "Trigger, description, domain and deployment config" — copied, but the last two
are always `null`. ✗ membership (correct), ✗ variables (right for the table, wrong
for the 4 project maps), ✗ pause state (correct).

### 2.5 Coverage matrix (`ServiceEnvironmentMatrix.tsx:66-152`)

Environment columns: name + kind chip + paused chip (`:72-93`). Service rows: name +
`sub-service` chip (`:97-110`). Cells: tri-state switches — no row, off, on
(`:111-146`). No counts, bulk enable, per-link overrides or health. Services are
fetched with `limit: 100` **globally** then filtered by project
(`environments-view.tsx:80-82`, `:114-118`): projects past row 100 lose cells.

### 2.6 Compare mode (`compare/compare-view.tsx:154-316`)

Pair selects + swap (`:158-201`), rules table of changed rows only (`:203-253`),
`Variables — Not available` card with no producer (`:255-268`), membership table as
the union of enabled rows with no difference mark (`:270-316`). `setPair` uses
`router.replace` (`:107-114`) with defaults kept out of the URL, so "the back button
walks the pairs" (`:57-60`) is false.

### 2.7 Detail route — what exists

Identity: name, kind, status (`:171-177`), then 6 facts — environment ID, project,
slug, **Legacy type**, **Active**, last updated (`:234-259`) — plus "Edit in
Environments" pointing at the list (`:190-196`) whose own Edit is a dialog. Rules: 6
facts covering 7 of 10 fields (`:271-295`); `allowCrossRegionFailover` and `profiles`
never appear. No variables, services, deployment or danger section.

### 2.8 Element truth table

| Element | Writable | Read by runtime | Source of truth | Verdict |
|---|---|---|---|---|
| `name` | create + dialog | yes (legacy mapping) | `environments.name` | keep, inline |
| `slug`, `description` | derived / dialog | no | `environments.*` | slug out, description in Identity |
| `kind` | create + dialog | yes | `environments.kind` | keep |
| `type` | never — defaults `'development'` | via legacy paths | `environments.type` | hide |
| `status` | derived | yes (cache) | recomputed column | show as health |
| `isActive` | list + detail | yes | `environments.isActive` | keep, own axis |
| `rules.autoDeployEnabled`, `.startupMode` | contract only | **no** | `environments.rules` | editor or delete |
| `rules.deploymentStrategy` | contract only | **no** | rules vs `project.settings.deploymentStrategy` | one source |
| `rules.healthGate` | contract only | **no** | `environments.rules` | editor |
| `rules.replicas.{min,max}`, `.trafficPolicy.*` | contract only | **no** | `environments.rules` | editor |
| `rules.profiles` | contract only | no | `environments.rules` | editor or delete |
| `trigger`, `domainConfig`, `deploymentConfig` | contract only | no (previews use `preview_environments`) | `environments.*` | delete |
| membership, link `overrides` | matrix / never | yes / no | `service_environments.*` | one writer, read-only badge |
| project env-variable maps | Settings | only `default…` | `project.settings.*` | 3 dead maps |
| `environment_variables` | never (no API) | no | unused table | build it |
| `requireApproval` | **nothing** | yes (`deployment.service.ts:879`) | wrong table | add to entity |

## 3. Target specification

**List** — one ledger, no stacked cards: `Name` (link to editor) · `Kind` (chip with
dot) · `Health` (`healthy · 6/7`) · `Coverage` (`3 of 7`) · `Last deploy` (`ada · 12m
· success` / `— (never)`); pause is a chip beside health, never a status value. Row
menu on hover/focus: Open, Edit identity…, Clone…, Copy configuration to…,
Pause/Resume, Delete. Header: `[Compare: staging ▾]` writing `?vs=`, `[+ Environment]`.

**`?vs=`** — a column mode on the same ledger: the right side becomes the chosen
environment, differing rule rows and membership cells take the one accent colour,
and the pair enters the URL on first paint so a copied link reproduces it.

**`?view=coverage`** — the matrix as a view: one row per service, one column per
environment, tri-state cells plus row selection and `Enable in <env>` with the
count it will place.

**Editor** — anchors, each section editing what it shows: `Identity`
name/slug/description; `Rules` eight controls with `canary|blue-green ⇒ replicas.max
≥ 2` and `0 ≤ error rate ≤ 100`; `Variables` one row per key with a `source` column;
`Services` membership plus per-link override; `Deployment` approval gate, pause
reason, deploy, last deploy; `Danger` delete naming what goes with it.

## 4. Defect ledger

1. **`ENV_NAMES` is the model on the service page.** Cards iterate the 4 fixed
   names (`services/.../environment-view.tsx:381`), the enabled set filters through
   them (`:170-181`), the save loop writes only those 4 (`:288-305`): a service in
   `qa` cannot be seen or enabled there and shows 0 environments on its own page.
2. **`env.type` is a duplicate column that lies.** Create never sends `type`
   (`project.service.ts:552-568`), so the repository defaults `'development'`
   (`project.repository.ts:777`): every custom environment reads "Type: development"
   beside a Kind chip saying `stable` (`EnvironmentsTable.tsx:107-111`).
3. **Rules are displayed as facts, editable nowhere.** `rules` is in the update
   contract (`contracts/project/.../update.ts:22`), 7 of 10 appear as `Fact` rows
   (`[environmentId]/environment-view.tsx:271-295`), Promote copies another
   environment's set wholesale (`:98-116`), and no runtime code reads
   `environments.rules` (`trafficPolicy`, `startupMode`, `maxErrorRatePercent` have
   zero non-UI readers). Compare shows 10 fields where the editor showed 7
   (`environment-diff.ts:18-29`).
4. **`requireApproval` is a phantom read.** `deployment.service.ts:879` reads
   `environment.requireApproval`; the mapper fills it from
   `environments.securitySettings` (`deployment.repository.ts:597,608`), a column on
   `environment_templates` (`nest/schema/.../environment.ts:103`), not on
   `environments` (`:122-200`). Always `undefined`: approval holds only for a legacy
   `production` name, and the entity has no field to edit
   (`contracts/entities/.../environments.schema.ts:67-118`).
5. **Pause hides healthy services.** `deriveEnvironmentStatus` returns `inactive`
   with `healthyServicesCount: 0` (`environment-status.service.ts:24-33`); the ledger
   then shows an `inactive` badge and a `paused` chip for one fact
   (`EnvironmentsTable.tsx:89-99`, `:114`).
6. **The template card says "project" while the list is global.** It marks rows
   project-owned (`VariableTemplatesCard.tsx:167-173`) while its delete text admits
   removal "for every project" (`:355`): one project's create changes another's set.
7. **Clone promises a domain it does not copy.** `CloneManifest.tsx:26-29` ticks
   "domain and deployment config"; clone passes both (`project.service.ts:698-699`)
   but no UI writes them, seeds leave them null (`project.repository.ts:49-54`), and
   routing reads Traefik's own `domain_configs` (`.../traefik/index.ts:25`).
8. **Custom names deploy as `staging`.** `toLegacyDeploymentEnvironment` maps a
   non-canonical stable name to `staging` (`deployment-request-resolution.ts:50-57`),
   so a deploy to `qa` is recorded and reported as staging.
9. **"Last updated" tracks the health poll.** `recomputeEnvironmentStatus` sets
   `updatedAt` (`project.repository.ts:748-759`) and runs on every ledger load
   (`environment-status.service.ts:120-136`): opening the list restamps the row.
10. **The editor route is unreachable from its own list.** Only the service page
    links to it (`services/.../environment-view.tsx:446-454`).
11. **Compare is not linkable and keeps no history.** `router.replace` plus defaults
    that never enter the URL (`compare-view.tsx:107-114`), contra its own comment.
12. **Delete has no typed name and hides the cascade.** `ConfirmDialog.tsx:47-58`;
    `environments-view.tsx:430` omits that links and variables cascade with the row.
13. **The chip's colour is a substring of the name.** `env-badge.tsx:39-49`:
    `preprod` reads as production, `qa` as unknown.
14. **Three of four project variable maps reach nobody.** Written and editable
    (`project.service.ts:950-1007`), read never; the resolver takes only `default…`
    (`configuration-resolver.service.ts:818`).

## 5. New features & actions

| # | Capability | Surface | Data need | Effort |
|---|---|---|---|---|
| 1 | Rules form with cross-field checks, sticky save | editor | none (`PATCH` exists) | S |
| 2 | Approval row read at deploy | editor → Deployment | `requireApproval` through entity, table, mapper, contract | M |
| 3 | Variables with a `source` column | editor → Variables | `environment_variables` API + pure resolver | M |
| 4 | Copy configuration: layer picker, dry-run diff | row menu | reuse `diffRules`; clone `include` flags | M |
| 5 | Coverage bulk enable with consequence count | `?view=coverage` | batch link upsert | S |
| 6 | Row menu replacing five icons, `Open editor` first | ledger | none | S |

## 6. Acceptance criteria + cross-slice notes

1. The ledger renders `Name · Kind · Health · Coverage · Last deploy` only.
2. Every row reaches its editor; no other surface is the only way in.
3. Every rule the editor shows has a control there, and no surface hides one.
4. A paused environment shows `healthy · 6/7 · paused`, not `inactive · 0`.
5. Approval on returns `requiresApproval: true`; a custom stable name never records
   as `staging`.
6. Clone lists exactly what it copies; no row is a field with no reader.
7. `?vs=` and `?view=coverage` survive reload, back/forward and copy-paste.

Cross-slice: 08 owns the membership row replacing the `ENV_NAMES` cards; 09 the
project maps declared dead here; 10 deploy target resolution and the legacy-name
mapping; 19 the typed-name confirmation found missing; 30 the status vocabulary.
