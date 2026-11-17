# 22 — Environments rework

Slice: `apps/web/src/app/dashboard/projects/[projectId]/environments/**`,
`projects/_components/environments/**`, the service Configuration → Environment
page, and `packages/contracts/project/modules/project/environments/` with
`packages/nest/schema/src/global/project/environment.ts`.

## Verdict

Wave 2 moved the detail route and shipped pause/resume, clone-with-manifest,
compare and copy-rules. What landed is five surfaces that each answer "what is
`qa`?" differently, none completely:

- the **ledger** (`EnvironmentsTable.tsx`) shows name, `kind`, the dead legacy
  `type` and health — no coverage, no last deploy;
- the **matrix** (`ServiceEnvironmentMatrix.tsx`) knows coverage, sits as a
  fourth card on the same page instead of a view of it;
- the **detail route** (`environments/[environmentId]/environment-view.tsx`)
  renders rules as read-only `Fact` rows and says "edited on the Environments
  page" — the page it is a child of (`:178-188`), which cannot edit them either;
- the **compare route** diffs rules and membership, then prints "Variables: Not
  available" (`compare/compare-view.tsx:258-268`);
- the **service page** renders four `ENV_NAMES` cards
  (`service/.../environment/environment-view.tsx:381-501`), filters membership
  through `ENV_NAMES` (`:170-181`) and injects one flat variable map into every
  environment (`:549-553`).

Four write paths for one object, and no read path shows a value with its source.
The gap is not capability, it is **one representation**.

## 1. Modern direction

**Decision: an environment is a *delta on its project*, so the section is a
ledger and the editor a resolution table — not a form stack, not a workspace.**

Every environment value is inherited or overridden, and every question an
operator asks ("why does QA differ?", "what am I about to change?", "is staging
behind production?") is a "what differs" question. A ledger with source marks
answers it; a form stack cannot.

The language stays inside the slice-01 instrument panel: hairline rules
(`border-border/60`, 1px), no card-per-field, values in `font-mono text-xs
tabular-nums`, and **two colours only** — semantic status tones for health, one
accent for "differs from the comparison side". Environment *names* are never
coloured by kind: kind is a chip with a dot, because a coloured name reads as a
state (the reason `env-badge.tsx` exists at all).

```
Environments                     [Compare: production ▾]   [+ Environment]
NAME            KIND      HEALTH     COVERAGE   LAST DEPLOY
production  ▸   ● stable  healthy    6 of 7     ada · 12m · success
qa          ▸   ● stable  error      3 of 7     sam · 2h · failed
pr-1234     ▸   ○ preview paused     2 of 7     — (never)
                                               view: ledger | coverage
```

Density: 32px rows, 13px/1.4 labels; one card, no per-row chrome; row actions on
hover and focus, never four permanent icons. Below 1024 the table becomes a card
list and the editor is read-only except Pause/Resume (D11): a phone decides, it
does not author rules. Motion: no route transition, a 90ms fade when `?vs=`
changes, nothing on poll, all of it gone under reduced motion.

## 2. Page organisation

**Decision: a project section, not a workspace.** An environment id means
nothing outside its project (uniqueness, services and authz scope all come from
`projects`), a top-level `/environments` would need a project filter it cannot
honour, and coverage is inherently cross-environment. No rail entry, no tab
strip, no `/settings` child. Two routes:

```
/projects/[id]/environments                  ledger · ?view=coverage · ?vs=<envId>
/projects/[id]/environments/[envId]          editor · sections as anchors
```

| Current | Target | Action |
|---|---|---|
| `/projects/[id]/environments` | same | rewrite: the ledger is the page; the matrix becomes `?view=coverage` |
| `/projects/[id]/environments/[envId]` | same | rewrite as the editor: identity, rules, variables, services, deployment, danger |
| `/projects/[id]/environments/compare?a=&b=` | `?vs=<id>` | **delete** (3 files); the diff is a column mode, not a destination |
| service `configuration/environment` — four `ENV_NAMES` cards | `Environments: 3 of 4 [Manage]` row | **merge**; coverage is not re-implemented per service |
| `VariableTemplatesCard` here | Settings → Templates | **move** (global list, not project, per 39) |
| `[envId]` fact card + "Edit in Environments" | editor header + sections | **delete** |

The editor uses anchors by default (`?section=` for deep links): five short
sections do not need a tab strip.

```
← Environments
qa   [stable]  [error]  [paused]            [Resume]  [Deploy]   ⋯
4 overrides · 2 of 7 services · project defaults: 6 keys
Identity    name · slug · description
Rules       strategy · health gate · replicas · traffic
Variables   one row per key: value · source · override
Services    coverage here, overrides per link
Deployment  ⚑ require approval · pause reason · delete
```

Every section edits what it displays; the first screen is identity plus that
delta summary, with rules and variables folded open on demand.

## 3. Destructive actions

| Delete | Evidence | Why | Prerequisite |
|---|---|---|---|
| Compare route | `environments/compare/**` | A destination for one query; `?vs=` keeps the pair linkable and the tested pure diff (`environment-diff.ts`) becomes two columns | keep `diffRules`/`diffMembership` |
| "Type" column | `EnvironmentsTable.tsx:74`, `:107-111` | Legacy `env.type` beside `kind`: two type columns, one dead (39 proposed this; it regressed) | deployments still read `type` — hide, keep the column |
| "Legacy type" + "Active" facts, "Edit in Environments" | `[environmentId]/environment-view.tsx:178-196`, `:248-255` | Internal enum, a boolean the header already states, and a page whose job is to send you elsewhere | sections move into the editor |
| `EnvironmentFormDialog` edit + clone modes, `EnvironmentSelector.tsx` (no callers) | `environments-view.tsx:355-363` | Create is a decision (name, kind, copy-from); edit belongs to the editor; the selector is dead | create-only dialog |
| `VariableTemplatesCard` from this page | `environments-view.tsx:393-396` | Says "project" while the API is global; deleting here removes every project's templates | move first |
| `ENV_NAMES` cards + membership filter | `service/.../environment-view.tsx:170-181`, `:381-501` | Custom environments cannot be shown or saved; membership already lives in the link rows | keep the variables editor |
| Trigger editor | `trigger` is stored and cloned (`project.service.ts:558-560`, `:696`) but nothing reads it; the live preview path uses its own `preview_environments` table (`fleet/.../preview-provisioning.service.ts`) | A form writing a field no runner reads is the fake feature this audit forbids | show `kind=preview` as "triggering is not wired" |
| `domainConfig`/`deploymentConfig` edits | `projects.schema.ts` 96-113, read only by the project service | Domains are project-owned; the clone manifest promises both today | fix the manifest copy first |
| Artifact "promotion" | `environment_promotions` exists, unused | Promotion that copies rules but not code is misnamed | call it "copy configuration" until digest promotion lands |

Delete keeps typed-name confirmation and names what goes (links, variables,
approvals). Pause keeps "deploys stop, running services keep running".

## 4. New features & actions

| # | Capability | User value | Surface | Data / API need | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | Environment variables layer | The missing primitive: a key that differs per environment without a service copy | Editor → Variables; ledger shows key count | `environment_variables` exists (encrypted, `isSecret`, category) with **no contract or API**; add `environments/:envId/variables` list (masked) / upsert / delete, gated by the existing `EnvVar` resource (`project.resources.ts:12`) and `secret:reveal` | M | — |
| 2 | Inheritance ledger | "Where does this value come from?" answered once per key | Editor → Variables: value, source (`project`/`environment`/`service`), override count | One pure resolver (project → env → service); reconcile `/config/environment`'s four legacy keys (`project.service.ts:852-870`) with `projectEnvironmentConfigSchema.variables` | M | #1 |
| 3 | Rules editor | Every displayed rule gets a control; `rules` are writable in the contract and no UI sends them | Editor → Rules, sticky save | none; two cross-field checks: `canary`/`blue-green` needs `replicas.max ≥ 2`, error rate 0–100 | S | — |
| 4 | Paused as its own axis | A paused environment now reports `inactive` and `healthyServicesCount: 0` (`environment-status.service.ts:30-32`), hiding six healthy services | ledger health + paused chip; detail header | D9's two axes: stop collapsing pause into status; optional `pausedReason` | S | — |
| 5 | Copy configuration to… | The honest "promote": layer picker (rules/variables/both), dry-run diff, no deploy | editor header; row menu with two rows selected | `PATCH environment` (exists) + variables API + audit entry | M | #1, #3 |
| 6 | Clone with `include` flags | The manifest stops being a hand-written promise | clone dialog; result rendered from the response | `clone` body gains `include {rules, variables, links, trigger}`, response returns `copied` counts; `CloneManifest.tsx` becomes generated | S | #1 |
| 7 | Coverage view with bulk enable | Place 7 services in a new environment in one action, with a consequence count | `?view=coverage`, selection + "Enable in qa" | `upsertServiceEnvironmentLink` exists; batch body or N mutations under one progress state | S | — |
| 8 | Per-environment approval gate | Protection read at deploy time: `deployment.service.ts:879` already honours `environment.requireApproval`, which the entity does not have — a phantom read | Editor → Deployment | add `requireApproval` to schema, table, mapper and update contract; drop the inert `deployment.requireApprovalForProduction` (`inert-settings.ts:61`) in the same change | M | entity change |

## 5. Implementation plan

1. **One representation, no new data.** Ledger rewrite; coverage as `?view=`;
   `?vs=` replaces the compare route; dead columns and facts removed; service
   page cards become a coverage row (`environments-view.tsx`,
   `EnvironmentsTable.tsx`, delete `compare/**` and `EnvironmentSelector.tsx`,
   `service/.../environment/environment-view.tsx`). Check: one route lists
   environments, the pair lives in the URL, no `env.type` on screen.
2. **Editor sections.** The detail route becomes the only writer: identity,
   rules form, services, danger; the edit mode of `EnvironmentFormDialog` goes.
   Check: every displayed rule has a control; no field has two write paths.
3. **Paused axis.** Separate pause from `deriveEnvironmentStatus`; add
   `pausedReason`; `canDeployToEnvironment` stays the barrier. Check: paused
   with 6 healthy services shows `healthy · paused`, not `0/7`.
4. **Variables layer, API first.** Contract and controller over
   `environment_variables`; resolver as a pure function with a spec; editor table
   with source column and masked values. Check: `DATABASE_URL` differs between
   `qa` and `production` and the service page shows both with their source.
5. **Copy config, clone manifest, coverage bulk.** Reuse `diffRules`; extend
   `clone` with `include`; batch link upsert. Check: clone reports what it
   copied; copy shows the exact rows it changes and triggers no deploy.
6. **Approval gate.** `requireApproval` through entity, table, mapper, contract;
   editor row; remove the inert project setting. Check: a deploy to an
   environment with approval on returns `requiresApproval: true`.

## 6. Acceptance criteria

1. `/projects/:id/environments` is the only list; `/environments/compare` is gone and `?vs=` carries the pair.
2. Exactly one route writes identity and rules, and every fact the editor shows has a control there.
3. A paused environment still reports its services' health; Resume restores deployability.
4. Project, environment and service values resolve to one value per key, with the winning layer named on the row.
5. No surface renders `ENV_NAMES` as the model; a service placed in `qa` is editable from coverage and from the service page.
6. Clone states, before and after, exactly what it copies; variables and links are opt-in flags.
7. Copy-config shows the changed rows, writes only what the operator saw, never enqueues a deployment.
8. No environment surface renders a control nothing reads: trigger, `domainConfig`, `deploymentConfig` and artifact promotion are absent with a stated reason.

## Cross-slice notes

- **21 (Projects):** the six-tab shell is unchanged; the editor inherits the
  project header and breadcrumbs, no second nav.
- **24 (Service configuration):** the service Variables page keeps the editor and
  loses the environment cards; `service_environments.overrides` (never written by
  the UI) shows here as a read-only badge until slice 24 gives it a form.
- **25 (Deployments):** `deployment.trigger` already accepts `environmentId`
  (`runtime/modules/deployment/crud.ts:101`), so the editor's Deploy and
  `/deployments?env=` share one path; cross-environment rollback stays out.
- **27 / 07 / 08:** capability #8 reuses the approval queue instead of adding a
  gate; the editor is the first adopter of the section form contract and adds no
  new state primitive.
