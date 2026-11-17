# 39 — Project configuration redesign

## Verdict

Project configuration is not one surface: five routes, two navigation models,
and three competing definitions of "environment".

- **Five routes** for one settings job: `/configuration` (six stacked cards),
  `/environments` (list + matrix + templates), `/configuration/environments/:id`
  (read-only detail), `/dependencies` (read-only graph), plus the project tabs
  that also carry Team, Domains and Secrets (`_components/project-section-nav.tsx:54-63`).
- **Two navigation models**: the environment *list* lives at `/environments`
  while its *detail* is a child of Settings
  (`configuration/environments/[environmentId]/route.info.ts:8-11`), and that
  page's only job is to say "edit this elsewhere"
  (`configuration/environments/[environmentId]/environment-view.tsx:43`, `:113-123`).
- **Three environment models**: free-form `project_environments` rows
  (`packages/contracts/entities/src/entities/project/environments.schema.ts:67-118`),
  a by-name legacy map requiring `production` (`.../project/settings.schema.ts:27-33`),
  and the fixed `ENV_NAMES` enum still imported by the service Variables and
  Previews pages (`services/[serviceId]/configuration/environment/environment-view.tsx:18`,
  `:176-187`, `configuration/preview/preview-view.tsx:7`, `:68`).

The result: an operator creates `qa`, toggles a service into it on the matrix,
then opens that service's Variables page and finds `qa` absent, because the page
filters membership through `ENV_NAMES` before saving
(`environment-view.tsx:181-186`, `:197-213`). The environment exists, the service
is in it, and the UI cannot show or write that fact.

The area's job: **declare how this project deploys, once, per environment, and
see what that means for each service** — a ledger, not six forms guessing at the
same defaults.

## Target design

**Job:** one environment primitive owns name, kind, rules and variables; one
Settings page owns project defaults; the dependency graph owns deploy order.
Everything else links to those three.

### One environment model

Resolution is explicit, most specific wins, and every layer is visible with its
source:

```
project defaults   settings.defaultEnvironmentVariables   GET/PUT /projects/:id/config/environment
environment        env.rules + env.variables              env entity (variables column missing)
service            service.environmentVariables (flat)    PATCH /services/:id
service×env        service_environments overrides         missing (link row has isEnabled only)
secrets            masked, write-only, per env            missing (P04)
```

Rules of the model:

1. **Name is `name`; identity is `id`; `slug` is URL-only.** `env.type`
   (`production|staging|preview|development`) is a migration alias, never a
   filter or a label. `ENV_NAMES` disappears from every UI surface.
2. **Membership is the link row `isEnabled`** — already true
   (`_components/environments/ServiceEnvironmentMatrix.tsx:111-143`) — and
   **pause is `isActive`**, which the update contract omits today
   (`packages/contracts/project/modules/project/environments/update.ts:18-29`),
   which is why P02 has no control anywhere.
3. **No environment-level variables until they ship.** `GET /config/environment`
   returns `default|production|staging|developmentEnvironmentVariables`
   (`apps/api/tier/project/src/modules/project/services/project.service.ts:852-870`)
   — legacy keys the contract never declared. UI stays absent (guardrail 2);
   the endpoint is reconciled with `projectEnvironmentConfigSchema.variables`
   (`.../configuration/project-environment.schema.ts:8-33`).

### Wireframes

Environments list (`/projects/:id/environments`), width 1280; at 375 the table
becomes a card list, actions in an overflow menu:

```
Environments                                   [Refresh] [+ Add environment]
────────────────────────────────────────────────────────────────────────────
NAME           KIND     SERVICES  STATUS    DEPLOYABLE  ACTIONS
production     stable   6 of 7    healthy   yes         ⋯ Edit · Clone · Pause · Delete
qa             stable   3 of 7    unknown   yes         ⋯ Edit · Clone · Pause · Delete
pr-1234        preview  2 of 7    paused    no          ⋯ Edit · Clone · Resume · Delete
────────────────────────────────────────────────────────────────────────────
Services × environments            [Bulk edit]  [Filter: all services ▾]
                     production   qa        pr-1234
web                    [x]        [x]        [ ]      api  [x] [ ] [x]
```

Environment detail (`/projects/:id/environments/:envId`) — the editor, not a
read-only card:

```
← Environments
qa   [stable]  [healthy]                                  [Pause] [Deploy]
────────────────────────────────────────────────────────────────────────────
Identity     Name · Slug · Kind · Description                         [Edit]
Rules        strategy · health gate · startup · replicas · traffic     [Edit]
Variables    Layer: project ▾ | 4 keys, 2 overridden here             [Edit]
Services     3 enabled · 1 override · [Manage membership]
Previews     trigger · TTL · destroy on merge (preview/ephemeral only)
Danger       Pause deployments · Delete environment
```

Settings (`/projects/:id/settings`) is one page with an in-page nav
(`Deployment · Resources · Security · Notifications · Contracts`) and independent
card saves: sections are anchors, not tabs. Name/description edit in the project
header; base domain lives in Domains.

Dependencies (`/projects/:id/dependencies`) — expected graph only, now editable:

```
Expected dependency topology                     [+ Add dependency]
[environment: all ▾] [status ▾] [search]
  web ──▶ api ──▶ postgres            ← click node → impact panel
  worker ──▶ api                        cycle: 0
Right panel (selected `api`): depends on 1 · required by 2
  Impact if removed: 2 services lose deploy order, 1 cascade deploy breaks.
```

Mobile: sections stack; the graph becomes an ordered edge list with the same impact panel.

### Page inventory

| Current | Target | Action |
|---|---|---|
| `/projects/:id/configuration` | `/projects/:id/settings` | rename; 301 redirect; drop env child route |
| `/projects/:id/configuration/environments/:envId` | `/projects/:id/environments/:envId` | move under the env list; delete old route |
| `/projects/:id/environments` | same | keep; becomes list + detail + matrix |
| `/projects/:id/dependencies` | same | keep; add edit mode |
| `/projects/:id/secrets` | — | remove from tab bar until store ships (P04) |
| `GeneralConfigCard` | header rename + Domains | delete card |
| `VariableTemplatesCard` | Settings → Templates (slice 44) | move; templates are global `:167-173` |

### Component inventory

- **Reuse:** `ConfigSectionCard` (`_components/configuration/ConfigSectionCard.tsx:37-154`)
  as the one edit→draft→save unit — add dirty tracking and a sticky save bar,
  replace `parseNumber`'s silent fallback (`:171-176`) with a field error.
- **Extract:** `EnvVariablesEditor` (env detail + service Variables),
  `EnvInheritanceMap`, `EnvDiff`, `DependencyImpactPanel`.
- **Delete:** `GeneralConfigCard.tsx` (230 lines duplicating rename + Domains),
  the read-only `environment-view.tsx` shell, `DependencyFilters`' mode toggle.

## Destructive actions

| Delete | Evidence | Why | Risk / prerequisite |
|---|---|---|---|
| Read-only environment detail page | `configuration/environments/[environmentId]/environment-view.tsx:43-123` | It renders facts and points elsewhere; a second URL for one object | Move route first; keep the ID + slug facts inside the editor |
| `GeneralConfigCard` | `_components/configuration/GeneralConfigCard.tsx:144-230`, toast validation `:46-49` | Name/description already editable from the list (`_components/list/project-dialogs.tsx`), base domain belongs to Domains | Rename must accept `baseDomain` or Domains must own it before removal |
| "Type" column and `env.type` labels | `_components/environments/EnvironmentsTable.tsx:59-66`, `:94-98`; detail `:140-142` | Legacy enum rendered next to `kind`; two type columns, one dead | Deployments still read `type`; keep the column in the entity, remove it from UI |
| `ENV_NAMES` filtering on service pages | `services/.../environment/environment-view.tsx:176-187`, `:197-213`; `service-overview-view.tsx:191-202`; `preview-view.tsx:68` | Custom envs cannot be shown or saved from these pages (P01 sibling) | Project env list is already loaded on both pages; switch the source |
| "Real state" dependency mode | `dependencies/dependencies-view.tsx:68-70`, `:143-154`, `:279-288` | A per-host Docker network graph presented beside declared deploy order; the caveat copy is longer than the insight | Move to Docker → Networks (slice 37) as observed connectivity; keep one graph here |
| `VariableTemplatesCard`'s project scope | `_components/environments/VariableTemplatesCard.tsx:167-173`, `:355` | Says "project" while the API returns one global list; deleting here removes every project's template | Move to Settings → Templates with the global label; keep the cross-project consequence copy |
| Notifications editor | `_components/configuration/ProjectConfigSections.tsx:346-353` | Saves preferences nothing consumes — a fake operation by policy | Hide the card until a transport exists; keep the stored values dormant |

Deleting an environment keeps typed-name confirmation and states what is removed
(services, links, variables, preview domains); pausing states that deploys stop
but services keep running.

## New features & actions

| # | Capability | User value | Surface | Data / API need | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | Environment pause/resume | Leaves the state P02 can display (guardrail 3) | Env list row + detail header | `isActive` in `UPDATE environment` body (`environments/update.ts:18-29`) | S | API field |
| 2 | Clone with a manifest | "A copy" becomes a list of what is copied (rules, variables, links, trigger) | Clone dialog, from row and detail | `clone` exists and already returns the env (`environments/clone.ts`); add `include` flags | S | — |
| 3 | Environment diff | Compare `staging` vs `production`: rules, variables, service membership | `/environments/compare?a=…&b=…` (URL state) | Client-side from two env reads + links | M | #4 |
| 4 | Variable inheritance map | One table: project → env → service → override, each value with its source and override count | Env detail "Variables" section | Env-level `variables`; reconcile `/config/environment` (`project.service.ts:852-870`) | M | API |
| 5 | Promotion | Copy env A's variables/rules to B with a dry-run diff, no auto-deploy | Env detail action `Promote to…` | `PUT env B` + diff preview; audit entry | M | #4 |
| 6 | Dependency impact preview | Before removing an edge/service: dependents, deploy order, cascade deployments, cycle risk | Graph right panel + confirm dialog | Existing `service.dependencies.*` reads; client graph walk (`_utils/dependency-topology.ts:38-69`) | M | #7 |
| 7 | Editable dependency graph | Ends P15; the page starts the task it names | `[+ Add dependency]`, edge remove, node link | `service.dependencies.add/remove` exist and are unused (`domains/service/hooks.ts:163-179`) | M | — |
| 8 | Bulk matrix edit | Enable/disable many service×env links once, with a consequence count | Matrix toolbar | Batch upsert of link rows, or N mutations with one progress state | S | — |

## Implementation plan

1. **Routes, no behaviour.** Move env detail to `/environments/[envId]`; rename
   configuration → settings with a redirect; delete `GeneralConfigCard` and the
   Secrets tab entry. Acceptance: old URLs resolve; nav and active-segment map
   read from one `PROJECT_SECTIONS` array (P05).
2. **One environment source.** Use the project env list instead of `ENV_NAMES`
   in service Variables, Previews and overview; add `isActive` to the update
   contract and wire Pause/Resume. Acceptance: create `qa`, enable a service in
   it, see and save it from the service page.
3. **Environment editor.** Detail becomes Identity / Rules / Variables / Services
   / Previews / Danger; `rules` were already writable (`environments/update.ts`)
   but no UI sent them. Acceptance: every displayed rule has a control.
4. **Settings sections.** One page, per-section save, dirty guard; Security shows
   editable lists or labelled read-only sources (P13); notifications hidden.
5. **Dependencies.** Drop the mode toggle; add edge create/remove and an impact
   panel; the service page gets a read-only "Depends on" list linking here.
   Acceptance: P15's sentence is true; the cycle alert links to its edges.
6. **Layers and diffs.** Env-level variables, inheritance map, diff, promotion,
   bulk matrix. Acceptance: a value's source is visible without leaving the page.

## Acceptance criteria

1. Exactly one route renders an environment's editable facts,
   `/projects/:id/environments/:envId`; the old URL redirects and the list name
   is a link (P12).
2. Creating `qa` and enabling `api` in it makes the matrix and the service
   Variables page agree; saving from either preserves the other's state.
3. Pause is available from the row and the detail; paused environments block
   deploys with the existing copy, and Resume restores deployability (P02).
4. Every settings card edits all its displayed facts or labels the rest with
   where they are set (P13); nothing saveable is a no-op.
5. A dependency edge can be added and removed; removal names dependent services
   and the deploy-order consequence.
6. No surface prints an `ENV_NAMES` value or a raw kind slug as a label (F-14).

## Open questions

- Do environment variables belong on `project_environments` (per row) or in
  `project.settings` keyed by env id? The contract's single `variables` record
  and the API's four legacy keys disagree; one must win (feature #4).
- Does pausing mean "no new deploys" or "scale to zero"? The util only blocks
  deploys (`_utils/environment-deployability.ts:13-17`); copy must match. Are
  membership and pause independent states? Nothing enforces either reading.
- Are dependency edges declared per service (current API) or per environment
  (the graph lanes imply it)? If per environment, `service_environments` needs
  an override, not a new table.
- Is `env.type` still read by the deployment runner, and until when? That
  decides whether deleting the column is a UI change or a migration.
