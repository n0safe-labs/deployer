# Draft 03: Environments start as one, `production`

Status: draft for decision. No code changed. Owner request, verbatim: "env should not have prod/staging/dev it should only have a prod and we should setup first before creating service of things".

Short version: a group has exactly one environment until someone adds another. That environment is `production`. Everything else (staging, qa, eu-prod, whatever the user names) is added by hand, later, and never preset. The environment is set up before the first service exists, because services get their instance from it. The four-value `EnvKind` enum is replaced by a two-value `tier` (`production` or `other`), because production is the only environment the platform itself needs to treat differently.

---

## 1. What is wrong today

The product pushes a fixed trio onto every group, and the code bakes that trio into types that policies, previews, access and the wire contract read.

| # | Problem | Where |
| --- | --- | --- |
| 1 | The "Product" preset declares `development`, `staging`, `production` in one go and says so in its blurb ("Sets once: development, staging and production environments..."). A new product group therefore starts with three environments the user never asked for, plus three instances per service as soon as they tick. | `apps/dashboard/src/domains/tree/components/new-group-sheet.tsx` (preset `product`, `withPreset`, lines ~25-65) |
| 2 | An empty Environments tab has one call to action: **Use the standard three**. The empty state copy sells dev/staging/prod as the normal shape. | `components/environments-panel.tsx` (`STANDARD`, `addStandard`, `EmptyState` in "Promotion order") |
| 3 | The "add" form defaults its kind to `development`, and the explainer panel draws `development / staging / production` as the example. | `environments-panel.tsx` (`useState<EnvKind>('development')`), `components/environments/environment-explainer.tsx` |
| 4 | `EnvKind = 'production' \| 'staging' \| 'development' \| 'custom'` is the vocabulary everywhere. `custom` is a bucket, `development` and `staging` are only meaningful as labels. | `domains/tree/types.ts` (`EnvKind`, `ENV_KINDS`) |
| 5 | Previews hard-code **staging** as the thing to borrow: `BASE_PREVIEW_DEFAULTS.baselineKind = 'staging'`, `PreviewBaselineKind = Exclude<EnvKind,'custom'>`, `baselineEnvironment()` picks "the first env of that kind". With only production declared, `previewProblems` reports `no-baseline` and the UI tells the user to "Declare staging". Previews are unusable in the one-environment world. | `domains/tree/previews.ts`, `components/previews-panel.tsx` (`BASELINE_OPTIONS`, `otherBaselines`, quick fixes), `schema/default-schema.ts` (`previews.baseline` is a select of `environment-kinds`; option rules key on `value: 'production'`), `catalog.ts` (`options: ['production','staging','development']`) |
| 6 | Settings can be scoped to a kind (`SettingEntry.envKind`), so "replicas 4 in production" works, but also "in staging" and "in development", which only exist as presets. Resolution takes `envKind` all the way through `resolveSetting`. | `types.ts` (`SettingEntry`), `settings.ts`, `state.ts` (`setSetting`, `removeSetting`) |
| 7 | Access grants are limited by kind and the picker lists every `ENV_KINDS` value. | `access.ts` (`ENV_KIND_LABEL`, `describeEnvKinds`), `components/access/give-access-sheet.tsx` |
| 8 | The wire contract repeats the enum in four places and the dashboard store copies it. | `packages/contracts/project/modules/group/index.ts` (`groupSettingSchema.envKind`, `groupEnvironmentSchema.kind`, `groupSettingInputSchema`, `groupEnvironmentInputSchema`), `.../settings-schema.ts` (`groupEnvKindSchema`, `has-environment` op `kind`, source `environment-kinds`), `apps/dashboard/src/domains/tree/store.ts` (lines ~64-72 and ~108-116) |
| 9 | The docs sell the trio as normal: "A company usually declares development → staging → production once at the root". | `docs/architecture/deployer-model.html` (Environments and previews), `preview-mode.md` ("Environments (production, staging, release, development)", `shared` per environment kind) |
| 10 | Nothing makes environments a precondition. A service can be created in a group with zero environments and silently gets the "one shared instance" fallback. In a group that later declares environments, that shared instance is suddenly shared by all of them, which is wrong for production data. | `environments.ts` (`instancesOf`: no choice returns `environment: null`), `new-group-sheet.tsx` ("Team" and "Plain" presets declare nothing) |

The deeper issue is that the platform asks the user for a stage taxonomy before it has a single thing to deploy. The only distinction the platform actually enforces is "is this the real one?" (approvals, freezes, never-write-from-a-preview, crossings flagged as danger).

---

## 2. Research: how others model it, and what to borrow

Summarised from how these products document themselves; check wording against their current docs before quoting anything outside the team.

| Product | Model | What to borrow | What not to borrow |
| --- | --- | --- | --- |
| **Vercel** | Three built-in environments (Production, Preview, Development) plus user-named custom environments on paid plans. Preview is a deployment per branch/PR, not something you create. Variables are scoped per environment. | Production is the one privileged environment. Previews are generated, never declared. Custom environments are named by the user and added on demand. | A fixed built-in Development/Preview pair as the base. |
| **Railway** | A project is created with one environment, `production`. More are made by hand or by forking an existing one (copies services and variables). PR environments are ephemeral. | **The default is one `production`.** Adding another is a deliberate act, and "copy from" is the natural way. | Environments being fully separate copies with no cross-environment policy. |
| **Render** | A project groups services into named environments (for example production, staging). An environment can be protected (restricts destructive actions). Preview environments are per PR. | Protection is a property of the environment, applied by the platform, not by naming. | Having to create a project before anything exists. |
| **Heroku Pipelines** | A pipeline has fixed stages: review, development, staging, production. One app per stage; promote between them. | Promotion order as a first-class idea, only when there is more than one stage. | A fixed stage list. This is the shape we are moving away from. |
| **Fly.io** | No environment concept. People make one app per stage (`shop-staging`) or one org per stage. | A warning: without a dimension users reinvent it by naming convention and lose promotion, compare and policy. | Having none. |
| **GCP projects, AWS accounts per environment** | Hard isolation: separate billing, IAM and network per stage; org-level guardrails above. | The existing rule of thumb in `deployer-model.html`: use separate **groups** when ownership or isolation differs; use the environment dimension when one team promotes the same code. | Making isolation the default; it is the expensive option. |
| **Kubernetes namespaces** | Namespaces are free-form; meaning comes from labels and policy (`env=prod`). | Names are free, meaning is a label the platform reads. That is exactly `name` + `tier`. | Putting meaning in the name. |
| **GitLab environments** | Free-form names; a `deployment_tier` (production, staging, testing, development, other) is guessed from the name and can be set. Protected environments are keyed by name or tier. Review apps per MR. | Free-form name plus a small tier is the proven shape. | Five tiers. In practice only "production" changes behaviour; the others are labels. We keep the one distinction that drives behaviour. |

Convergent lessons:

1. Exactly one environment is special: production.
2. Names are the user's; the platform reads one small attribute.
3. The default project has one environment; others are added when needed (Railway).
4. Previews are generated from an environment, not declared as one (Vercel, Render, Railway).
5. Promotion is meaningful only with two or more environments.

---

## 3. Interpretations of "only a prod"

### A. Every group starts with exactly one environment, `production`, and that is all until the user adds more

The default and the mental model change. The model (names, kinds, inheritance, instances) stays. Presets stop declaring the trio. The "standard three" button goes. The user adds `staging`, `qa`, `eu-prod` themselves.

- Pros: smallest change to the model; matches Railway; solves the visible symptom (trio pushed on you); keeps promotion, compare and per-environment settings for people who want them.
- Cons: `EnvKind` still has four values and previews still assume "staging" semantics unless also touched, so A alone leaves the root cause in place (staging and development remain special-cased words).
- Risks: previews have nothing safe to borrow until a second environment exists (must be solved, see section 4.9). Existing data has trios and needs a stated migration.

### B. The kind vocabulary itself shrinks to production versus non-production

Drop `staging`, `development`, `custom` from the enum. The platform knows `production` and "everything else". Names stay free.

- Pros: removes the root cause; no policy can ever depend on the word "staging"; simpler schema, simpler access picker, simpler contract.
- Cons: breaking change to the wire contract, to stored `previews.baseline` values and to kind-scoped settings (needs migration). Loses the glyph/label per kind (can be replaced by a user-chosen name only).
- Risks: someone wants "staging gets the sandbox payment provider, development gets mocks". Name-scoped settings (4.3) cover that without a taxonomy.

### C. Environments are not a thing until a service needs a second one

Hide the whole concept. A group has no Environments tab content, services have one instance, and the first time someone wants a second copy the system introduces environments and migrates the first instance to `production`.

- Pros: the simplest first-run experience; zero vocabulary for the solo user.
- Cons: contradicts "we should setup first before creating service": it is the opposite, setup is deferred. Policies, approvals and previews need a named production to key on from day one. The retroactive "convert the shared instance to production" migration is the riskiest data move in the whole feature, and it happens on a live system.
- Risks: two code paths forever (no-environment world and environment world), which is today's "shared instance" ambiguity (problem 10).

### Recommendation: A for the default and the flow, plus B for the vocabulary (call it A+B). Take one idea from C for display only.

- A is what the owner described. The setup-first sentence is satisfied by making the single `production` environment exist before the first service (4.7), so there is one code path: every service always has an environment.
- B is the right cost to pay now, because A alone leaves `staging` baked into previews, schema option rules and access. The wire contract has one consumer (the dashboard), and this is the cheapest moment to change it.
- From C: when a group sees exactly one environment, the UI does not show `@production` or an instance matrix; it speaks about "the service" (4.6). The environment is there, it is just not noisy until it matters.
- C itself is rejected: lazy introduction makes the migration happen at the worst moment.

---

## 4. Proposed model (A+B)

### 4.1 Vocabulary

- **name**: free text, `env-name` format (lowercase letters, digits, dashes, up to 32). User's choice. Identity of an environment across the tree ("same name down the tree is the same environment", unchanged).
- **tier**: `production | other`. The only attribute the platform reads. Replaces `kind`.
  - `production`: the real one. Approvals-by-default, freeze windows, "previews never write", crossings are danger.
  - `other`: everything else. No special platform behaviour beyond "not production".
- A group may have several `production`-tier environments (`prod-eu`, `prod-us`). A group may have zero `other`.
- The words `staging`, `development`, `testing` are never platform vocabulary. They may appear in docs as examples of names only.
- Glyphs: `production` gets a rocket; `other` a neutral dot. No glyph per invented kind.

### 4.2 The default

A root group is created with one environment: name `production`, tier `production`, declared on the root, enforced off. Every group below inherits it. The Product preset declares nothing if an environment is already visible (it normally is); on a root-less or detached group it declares `production`. No preset ever declares a non-production environment.

### 4.3 How policies and findings key on tier (replacing "staging semantics")

| Concern | Today | New |
| --- | --- | --- |
| Setting scoped to an environment | `envKind: EnvKind \| null` | `envScope: { tier } \| { name } \| null`. "In production" is `{tier:'production'}`. "In staging" is `{name:'staging'}`. Resolution order inside one level: name scope beats tier scope beats unscoped. |
| Approvals only on production | `releases.approvals` with `envKind:'production'` set by the Product preset | Same, with `envScope {tier:'production'}`. Preset still sets it. Applies to every production-tier environment (`prod-eu` too). |
| Access grants limited to kind | `envKinds: EnvKind[]` | `envTiers: Tier[] \| null`. Picker shows "Production" and "Everything else". (Names later, out of scope.) |
| Preview baseline | `previews.baseline` = a kind (`staging` default) | `previews.baseline` = an environment **name** or `auto`. Default `auto` (4.9). |
| `has-environment` availability op | `kind?: EnvKind` | `tier?: Tier`, `name?: string` |
| Crossing detection | "production reaches production, staging reaches staging; across is a crossing" | Unchanged by name: same environment = same name. Severity by tier: production-tier ↔ other = **danger**; other ↔ other = **warning** (info if the user marks them as a promotion pair, not in v1). A preview reading production: warning; writing: danger (unchanged). |
| Promotion order | `order` on each declaration, drives the chain in the UI | Optional. Shown only when 2 or more environments are visible. Defaults to creation order. `production` is placed last on creation of the first other environment but is movable. |
| Preview "never write to production" | option rule on `previews.baseline === 'production'` | Option rule on "the resolved baseline has tier production". Same sentence, new predicate. |

### 4.4 Adding another environment

Where: Environments tab, on a group. Button **Add environment** (no "Use the standard three").

Fields:
- Name (required, free). Suggestions as chips that are just text fillers, not kinds: `staging`, `qa`, `dev`. Chips are shown only when the group has one environment.
- Tier: segmented control "Not production (default)" or "Production" (for `prod-eu`). One line of help: "Production environments get approvals, freeze windows and are protected from previews."
- Copy from: optional, "Start from production" copies the group-level settings scoped to it (placement, domain overrides) so the new one is not blank. It never copies secrets, data or instances.
- Which services run here: **None for now** (default), **All services below**, or **Choose**. No silent instances.
- Enforced toggle: unchanged (an ancestor can force a name so below cannot rename or remove).

What it reads like after: the Environments tab changes from "One environment" (4.6) to the promotion chain `production` alone becoming `staging → production`. Instances appear only where services opted in.

### 4.5 What happens to a service when a second environment is added

- Existing services keep running in the environments they already had (so only `production`). **Adding an environment never creates instances by itself.**
- The instance matrix gains a column; every service has a ready tick on `production` and an empty cell elsewhere.
- Bulk action **Run in all** (existing `runInAll`) and per-column "Add every service to staging".
- Per-service opt in remains the primary path (Services tab and matrix).
- A service marked **Shared by all environments** (identity, mail relay) stays shared; it is an explicit mode (4.6), no longer the absence of a choice.

### 4.6 Single-environment special case (recommended rule)

Rule: **the suffix and the matrix are shown only when the group sees two or more environments. Internally the instance id never changes.**

- Internally a service always has an explicit environment choice (set to the sole environment at creation), so its instance id is `northwind/storefront/shop@production` from day one. Nothing is renamed when a second environment appears, and references (bindings, graph nodes, history) stay valid.
- UI with exactly one visible environment: paths, instance chips and graph labels read `shop`, not `shop@production`. The Environments tab says "One environment: production". The service page has no environment switcher. Previews are labelled as cut from "production".
- The moment a second environment is visible to the group, `@production` appears everywhere a path of an instance is shown, and the switcher, matrix and promotion chain appear.
- Explicit shared mode: `shared: true` on the service; instance id is the plain path; only offered when 2 or more environments are visible (with one it is meaningless).

### 4.7 Setup before services

The sentence "setup first before creating service" becomes a guard, not a wizard.

- **Company root first-run:** creating the root group auto-declares `production`. The root page opens on a short checklist: 1 Environments (done: production), 2 Providers (git, registry, DNS), 3 Add a service. Environments are step 1 and are already satisfied; the user can rename `production` or add more now, but is not forced.
- **Add service** is available only when the target group sees at least one environment. If not (a detached group, or a migrated edge case), the Add service sheet opens with step 0 "Set up where it runs": a name field prefilled `production`, tier fixed production, one button. Then it continues to the service form. The user never sees an empty "no environments" dead end.
- The service form has a "Runs in" row defaulting to every `production`-tier environment visible, with other environments listed unticked. With one environment the row is a read-only line, "Runs in production".

### 4.8 Existing data and migration

On the platform (and the dashboard's browser-stored state):

1. `EnvDeclaration.kind`: `production` stays `production`; `staging`, `development`, `custom` become `tier: 'other'`. Names, order, enforced untouched. **No environment is deleted**: existing trios stay trios. The Environments tab simply stops advertising them.
2. `SettingEntry.envKind` rows: `production` becomes `envScope {tier:'production'}`. `staging`/`development`/`custom` become one row per environment that had that former kind, as `envScope {name}`; if no environment had that kind, the row is dropped and listed in a one-time migration notice.
3. `previews.baseline`: `production` becomes the name of the production-tier environment (or `auto` if several); `staging`/`development` become the name of the first environment that had that former kind; if none, `auto`. Settings with no value keep inheriting the new default `auto`.
4. Services with **no environment choice**: if the group chain declares no environments, the migration declares `production` on the root group and opts the service into it. If the chain declares environments and the service chose none, the service becomes `shared: true` (their stated intent).
5. Access grants: `envKinds` mapped by the same rule as 1; a grant for `['staging','development']` becomes `['other']`, `['production']` stays.
6. Migration is idempotent and reports counts. It is reversible for one release because the wire carries `kind` derived from `tier` (4.10).

### 4.9 Previews when only production exists

A preview must never write to production. With only production declared there is no sandbox to borrow, so the safe default is explicit.

`previews.baseline = auto` resolves to:
1. The `other`-tier environment closest to production (last by order). If it exists, the preview borrows it, with the access the policy asks for (today's rules).
2. Otherwise the production-tier environment, in **production-safe mode**, which is forced, not a suggestion:
   - Dependencies: **read-only** by default. `read-write` is unavailable (existing option rule, new predicate).
   - **Namespaced partition** is allowed only when the dependency declares `namespaceBy` (schema/prefix/topic/bucket/tenant/database); then writes go to a partition only the preview sees.
   - Otherwise the dependency resolves to a **stub** if one is defined, else the preview starts without it and says so (`degraded`).
   - Secrets: `preview-scoped` forced; `inherit-baseline` unavailable (existing rule).
   - Jobs, schedulers, queue consumers and outbound webhooks: **off** for the preview. A preview never steals a real job or fires a real webhook (already stated in `preview-mode.md`).
   - Protection: defaults to `sign-in` instead of `none`, and no-index is forced on.
   - Finding raised: warning "this preview reads production data" (existing severity), so it is visible, not silent.
3. A user may still set `previews.baseline` to a name by hand. If that name is a production-tier environment and access is `read-write`, `previewProblems` returns `production-write` as today.

What the UI says: "Previews read production data and cannot change it. Add a non-production environment to give previews somewhere safe to write." with a link to Add environment. The old quick-fix buttons "Declare staging" are replaced by "Add environment".

### 4.10 Wire contract (see also section 6)

`kind` becomes `tier`. For one release the server also emits the legacy `kind` derived (`production`, else `custom`), and accepts the legacy value on input, mapping staging/development/custom to `other`. Then `kind` is removed.

---

## 5. Where environments are declared in the flow, and guard rails

1. **Company root, first run:** `production` is auto-declared. Nothing to do. The checklist shows it done.
2. **New group sheet:** presets are Product / Team / Plain. The "Sets once" blurb of Product changes to: "Sets once: approval for production releases, tier standard. Uses the environments of the group above." A Product preset under a root that has `production` declares nothing. The sheet lands on the Settings tab (unchanged) because approvals are there; no environment step.
3. **Environments tab:** the place to add, reorder, rename, remove.
4. **Add service:** step 0 guard (4.7).

Guard rails:
- The last production-tier environment visible to a root group cannot be removed while services exist under it ("N services run here").
- An ancestor's enforced environment cannot be renamed or removed below (unchanged).
- Names cannot collide with preview refs: no `pr-*`, `preview*`, and no name equal to a branch alias in use (preview instance ids look like `shop@pr-142`).
- Removing a non-production environment shows what is lost (existing `removeConsequence`, reworded without "shared instance" fallback).
- Removing an environment never leaves a service with none: a service whose only environment was removed becomes unplaced and is blocked in findings ("shop has no environment") until fixed. It does not fall back to shared silently.
- Maximum 12 visible environments per node (UI sanity; schema max 32 chars per name).

---

## 6. Data model and wire contract changes

### Dashboard types (`domains/tree/types.ts`)

```
type EnvTier = 'production' | 'other'
const ENV_TIERS: readonly EnvTier[] = ['production', 'other']

interface EnvDeclaration { id; nodeId; name; tier: EnvTier; order; enforced }   // kind removed

type EnvScope = { tier: EnvTier } | { name: string } | null
interface SettingEntry { id; nodeId; key; value; enforced; envScope: EnvScope }  // envKind removed

interface TreeState {
  environments: EnvDeclaration[]
  serviceEnvironments: Record<serviceId, string[]>   // always explicit; never "missing means not chosen"
  sharedServices: string[]                           // new: serviceIds that are shared by all environments
}
```

`VisibleEnvironment.kind` becomes `tier`. `Instance.kind` becomes `Instance.tier`. `PreviewBaselineKind` and `previews.baselineKind` are removed in favour of `previews.baseline: string` (`'auto'` or an environment name).

### Contract (`packages/contracts/project/modules/group/index.ts`)

```
groupEnvironmentSchema = {
  id, groupId, name,
  tier: z.enum(['production','other']),          // new
  kind: z.enum(['production','custom']).optional(), // deprecated, derived, remove after 1 release
  order, enforced,
}
groupEnvironmentInputSchema = {
  groupId, name,
  tier: z.enum(['production','other']).optional(),
  kind: z.enum(['production','staging','development','custom']).optional(), // legacy input, mapped
  order, enforced,
}  // refine: tier or kind present; tier wins
groupSettingSchema = {
  ..., envKind (deprecated, nullable, derived),
  envTier: z.enum(['production','other']).nullable(),
  envName: z.string().nullable(),               // at most one of envTier/envName set
}
groupSettingInputSchema = same pair, legacy envKind accepted and mapped as in 4.8
groupServiceEnvironmentSchema = { serviceId, environmentIds: uuid[], shared: boolean }  // shared is new
```

`settings-schema.ts`: `groupEnvKindSchema` becomes `groupEnvTierSchema`; source `{kind:'environment-kinds'}` becomes `{kind:'environment-tiers'}`; `has-environment` gets `tier?` and `name?`; `previews.baseline` uses source `environments` plus the literal choice `auto`.

### Store mapping (`apps/dashboard/src/domains/tree/store.ts`)

Both directions (lines ~64-72 read, ~108-116 write): map `tier` instead of `kind`; map `serviceEnvironments` entries with `shared`. A `fromLegacy` shim runs when a tree read still carries only `kind` (rolling deploy).

### Backend

The environments table gets `tier` (not null, default `other`), keeps `kind` nullable for one release. A migration implements 4.8. `groups.declareEnvironment`, `updateEnvironment` keep their paths. No new endpoints.

---

## 7. UI wireframes

### 7.1 Environments tab, one environment

```
+----------------------------------------------------------------------+
| Environments                                         northwind       |
+----------------------------------------------------------------------+
|                                                                      |
|   Where this group runs                                              |
|   +--------------------------------------------------------------+   |
|   |  (rocket)  production                       Production tier  |   |
|   |  declared here · every service below runs here               |   |
|   |  Approvals needed · Previews read, never write               |   |
|   +--------------------------------------------------------------+   |
|                                                                      |
|   One environment is enough to start. Add another when you need a   |
|   place to test before production.                                   |
|                                                                      |
|   [ + Add environment ]        suggestions:  staging   qa   dev      |
|                                                                      |
|   --------------------------------------------------------------     |
|   How it works (collapsed by default)                           [v]  |
+----------------------------------------------------------------------+
```

No promotion chain, no matrix, no "Use the standard three".

### 7.2 Adding a second environment

```
+--------------------------- Add environment --------------------------+
| Name              [ staging____________ ]   lowercase, digits, dashes |
|                                                                      |
| Is this production?                                                  |
|   (o) No, a place to test or stage        ( ) Yes, a real production |
|       Production environments get approvals and freeze windows,      |
|       and previews never write to them.                              |
|                                                                      |
| Start from      [ production v ]   copies placement and domain       |
|                                    overrides. Never secrets or data. |
|                                                                      |
| Services that run here                                               |
|   (o) None for now     ( ) All 14 services below   ( ) Choose...     |
|                                                                      |
| [ ] Enforce: groups below cannot rename or remove it                 |
|                                                                      |
|                                   [ Cancel ]   [ Add staging ]       |
+----------------------------------------------------------------------+
After:  staging  >  production     (promotion order, drag to change)
```

### 7.3 Instance matrix, one versus three

One environment (not shown; the services list is the whole story):

```
Services below                                  14
  shop        runs in production
  search      runs in production
  ...
```

Three environments:

```
Instances                                       14 services
                       staging   qa   production
  shop                   [x]    [ ]     [x]
  search                 [ ]    [ ]     [x]
  identity (shared)       shared by all environments
  ...
  [ Run in all ]   [ Add every service to staging ]
```

Phone: each row becomes a card with labelled ticks.

### 7.4 Previews tab, only production exists

```
+----------------------------------------------------------------------+
| Previews                                              [ On ]         |
+----------------------------------------------------------------------+
|  Borrows from   production (read-only)   auto                        |
|                                                                      |
|  (!) Previews read production data and cannot change it.             |
|      Nothing in a preview writes to production. Dependencies are     |
|      read-only, or write to a partition only the preview sees,       |
|      or are replaced by a stand-in. Jobs and webhooks are off.       |
|      Add a non-production environment to give previews a real        |
|      place to write.            [ Add environment ]                  |
|                                                                      |
|  Access to dependencies     ( ) Read only  (x) Own partition         |
|                             [x] Read and write  -- unavailable:      |
|                             a preview must not write to production   |
|  Protection  People who sign in  (default here)                      |
+----------------------------------------------------------------------+
```

---

## 8. Rules (testable)

1. A newly created root group has exactly one environment declaration: name `production`, tier `production`.
2. `visibleEnvironments(state, root)` returns length 1 after root creation; no declaration with tier `other` exists until the user adds one.
3. The Product, Team and Plain presets declare zero `other`-tier environments. Product declares `production` only if no environment is visible to the new group.
4. There is no "standard three" action anywhere in the dashboard (no `STANDARD` constant, no `addStandard`).
5. `EnvDeclaration` has `tier: 'production' | 'other'`; `staging`, `development`, `custom` are not valid values and never appear in `types.ts`.
6. Environment names match `env-name`, are unique per declaring group, and may not start with `pr-` or `preview`.
7. Names are identity across levels; the first declaration fixes the tier; a lower declaration with the same name and a different tier is rejected (same rule as today, on tier).
8. A group may declare several production-tier environments; at least one production-tier environment must remain visible to every root group that has services.
9. Adding an environment creates zero instances. `instancesOf` for every existing service is unchanged after `declareEnvironment`.
10. Every service has an explicit environment choice or is `shared`. `instancesOf` never returns a shared instance for a service that is not marked shared.
11. Creating a service in a group that sees one environment sets its choice to that environment, so its instance id is `<path>@production`.
12. When `visibleEnvironments(...).length === 1`, no UI string renders `@<environment>` for that group's instances; when it is 2 or more, every instance path renders `@<environment>`.
13. `shared` mode is offered only when 2 or more environments are visible to the service.
14. Add service is disabled with a reason, or opens step 0, when the target group sees zero environments; it is never possible to create a service with no environment and not shared.
15. A setting scoped `{name}` beats `{tier}` beats unscoped within one level, and nearer levels still beat farther ones; enforced values are not loosened (existing rule, new scope).
16. Approvals scoped `{tier:'production'}` apply to every production-tier environment and to no other.
17. `previews.baseline = 'auto'` resolves to the last `other`-tier environment by order, else to the production-tier environment in production-safe mode.
18. Under a production baseline, `previews.dependencies = 'read-write'` and `previews.secrets = 'inherit-baseline'` are unavailable with a stated reason, in the schema and in `previewProblems`.
19. Under production-safe mode, preview jobs, schedulers, queue consumers and outbound webhooks are off, and protection defaults to `sign-in`.
20. A binding between instances of different environments is a crossing; tier production ↔ other is danger, other ↔ other is warning.
21. Removing an environment that services use lists the affected services and never converts them to shared; they get a "no environment" finding.
22. Migration: every former `staging`/`development`/`custom` declaration becomes `other` with name, order and enforced preserved; no declaration is deleted.
23. Migration: a `previews.baseline` of `staging` becomes the name of an environment that was staging, else `auto`; migrating twice changes nothing.
24. The wire accepts legacy `kind` on input for one release and returns the same `tier` for equivalent input.
25. The environments tab with one environment shows no promotion chain and no matrix; with two it shows both.

---

## 9. Edge cases

1. **Existing trio.** A group migrated with development, staging, production keeps all three, now tiers other/other/production. The tab behaves as the multi-environment layout. Nothing is deleted. The explainer no longer presents them as the standard.
2. **Rename `production` to `prod`.** Allowed (names are free), tier stays production. All instance ids change from `@production` to `@prod`; the rename dialog lists the count and warns that bookmarked URLs and history keep the old id as an alias. Block the rename if any environment below enforces the old name.
3. **Two production-tier environments.** `prod-eu`, `prod-us`. Approvals apply to both. `previews.baseline=auto` still prefers an `other` environment; with none, it picks the first production-tier one in order and says which.
4. **Lower group declares `staging`, root declares only `production`.** Visible only below that group. The root still shows one environment, so its UI shows no `@`; the lower group shows `@` for its instances. Rule 12 is evaluated per group view, which can look inconsistent when navigating; the path breadcrumb of an instance always uses the view of the group it is shown in.
5. **A service listed in groups with different environment counts.** Service paths in the global graph and search always use the full id internally; the displayed suffix follows the group view being looked at. Findings always show the full id.
6. **Second environment removed again.** The group returns to one environment. `@production` disappears from labels, no data change.
7. **Environment named `preview` or `pr-142`.** Rejected by rule 6.
8. **Detached or legacy group with zero environments.** Step 0 of Add service creates `production` on the nearest sensible group (the group being added to) and says so.
9. **Previews enabled, no `other` environment, dependency with no stub and no namespace.** The preview starts without that dependency, marks it degraded with the reason "no safe way to reach it; add a non-production environment or declare a stub", and does not block unless the policy sets `deny`.
10. **Preview policy pinned to a name that gets removed.** Falls back to `auto` and raises a `no-baseline` problem naming the removed environment.
11. **A service opts out of production** (only runs in `qa`). Allowed: nothing requires every service to run in production. A group-level finding notes "no service runs in production" only if all services are non-production.
12. **Enforced `production` at root, lower group wants to rename.** Blocked by `canEditDeclaration`; lower group may add `other` environments only.
13. **Shared service and a single environment.** Existing shared services in a one-environment group are migrated to opted-in `production` (not shared), since shared is meaningless with one environment; if a second environment is added later the user must choose again, and the default is "not shared".
14. **Access grant limited to staging that no longer exists as a tier.** Migrates to `other`; the grant now also reaches any other non-production environment added later. The migration notice says so.
15. **Settings scoped `{name:'staging'}` where `staging` is later removed.** The setting stays but is marked "no longer applies" (as today for kind-scoped settings).

---

## 10. Impacted files and what changes

Dashboard (`apps/dashboard/src/domains/tree/`):
- `types.ts`: remove `EnvKind`, `ENV_KINDS`; add `EnvTier`, `EnvScope`; `EnvDeclaration.tier`; `SettingEntry.envScope`; `TreeState.sharedServices`; default state.
- `environments.ts`: tier in `VisibleEnvironment` and `Instance`; `instancesOf` stops returning shared for "no choice"; add `showInstanceSuffix(state, nodeId)` (rule 12) and `defaultEnvironmentsFor(state, nodeId)`; `environmentProblem` rejects `pr-*`/`preview*`, compares tier.
- `previews.ts`: remove `PreviewBaselineKind`; `baselineKind` becomes `baseline: 'auto' | name`; `baselineEnvironment` implements auto and returns `{ env, safeMode }`; `previewProblems` updates `no-baseline`, `no-environments`; production-write predicate by tier.
- `state.ts`: `declareEnvironment`, `updateEnvironment` (tier), `setSetting`/`removeSetting` take `EnvScope`; `removeEnvironment` no longer silently degrades services to shared; add `setServiceShared`; `createService` writes the initial environment choice.
- `settings.ts`: `resolveSetting` takes an environment (`{name,tier}`) and applies name then tier then unscoped.
- `access.ts`, `access-store.ts`, `access.spec.ts`: `envKinds` to `envTiers`; `ENV_KIND_LABEL` to two labels.
- `catalog.ts`: `previews.baseline` options become dynamic (`auto` plus names).
- `schema/default-schema.ts`, `schema/types.ts`, `schema/availability.ts`, `schema/schema.spec.ts`: source `environment-kinds` to `environment-tiers`; `previews.baseline` uses `environments` and `auto`; option rules keyed on "baseline resolves to tier production"; `has-environment` op.
- `store.ts`: both mapping blocks (tier, shared, scope), legacy shim.
- `network.ts`, `overview.ts`: crossing severity by tier; findings "no environment".
- Specs to update: `tree.spec.ts`, `overview.spec.ts`, `network.spec.ts`, `access.spec.ts`, `schema.spec.ts`, plus new specs for migration and single-environment display.

Components (`domains/tree/components/`):
- `environments-panel.tsx`: remove `STANDARD`/`addStandard`/"Use the standard three"; one-environment layout (7.1); Add environment sheet (7.2); default new tier `other`; move the explainer under a collapsible.
- `environments/environment-explainer.tsx`: copy and example change to one environment first, then "add staging when you need it".
- `environments/environment-matrix.tsx`: hidden with one environment; `shared` row; "Add every service to X" column action; no `notChosen` banner (no such state any more).
- `environments/kind.tsx`: `KindMark` becomes `TierMark` with two states; `KIND_GLYPH` removed.
- `new-group-sheet.tsx`: Product preset blurb and `withPreset` (declare `production` only if none visible; keep the approvals setting with `envScope {tier:'production'}`).
- `previews-panel.tsx`: `BASELINE_OPTIONS`, `otherBaselines`, quick fixes replaced by `auto` and "Add environment"; the production-safe-mode notice (7.4).
- `access/give-access-sheet.tsx`: tier picker.
- `group-view.tsx`: Environments tab count, per-group suffix display.
- Add-service sheet (find via `service-placement-panel.tsx` and the launcher): step 0 guard (4.7).

Other dashboard domains:
- `domains/previews/model.ts`: no environment kinds today; check only the term "baseline" in copy and the `{service}` url pattern so it handles `auto`.
- `domains/preview-mode/{types,defaults,demo,preview-mode.spec}.ts`: `shared` is "per environment **kind**" (production/staging/development); change to tier (`production`/`other`).
- `domains/service-config/mock.ts`, `domains/jobs/mock-data.ts`: mocks use `'production'`/`'staging'` names; keep as names, drop any kind typing.

Contracts and backend:
- `packages/contracts/project/modules/group/index.ts` and `settings-schema.ts`: as in section 6.
- Backend group module and migration (find under `apps/bff` or the project service that serves `groups.*`; not read in this pass).

Docs:
- `docs/architecture/deployer-model.html` (Environments and previews, "Where an environment is defined", the cases table, glossary); `preview-mode.md` (vocabulary "Baseline", `PreviewProvides.shared` per tier, section 11 safe defaults add production-safe mode); `group-settings-and-access.md` ("an environment kind" select, "limited by environment kind").

---

## 11. Open questions for the owner

1. **Is two tiers enough, or do you want a visible "kind" for people (glyph, colour) such as staging versus development?** Recommendation: two tiers. Names carry the human meaning; if a glyph is wanted later, add an optional free `label`, never a platform enum.
2. **Is "setup first" a hard gate or a default?** Recommendation: default plus guard. `production` is auto-created so the gate is already satisfied; Add service only blocks (step 0) when there is genuinely no environment. A full multi-step setup wizard is not recommended for environments alone; reserve it for the larger first-run checklist (providers, git host) if you want one.
3. **Should the dashboard hide `@production` and the matrix with one environment?** Recommendation: yes (rule 12), while ids stay stable internally. The alternative, always showing `@production`, is honest but teaches a concept before it pays.
4. **Existing trios: leave alone or offer cleanup?** Recommendation: leave alone and offer nothing automatic. Show a quiet "unused" hint only when an `other` environment has zero instances and zero previews for 30 days, with a remove button.
5. **Preview safe mode when only production exists: partition/stub/read-only as drafted, or refuse to enable previews until a non-production environment exists?** Recommendation: allow (production-safe mode, 4.9). Refusing makes the one-environment default hostile to the feature that most needs a PR flow; the safety comes from forced read-only, no jobs, no webhooks, sign-in.
6. **Should settings scoped by environment name be in v1, or only by tier?** Recommendation: include name scope in v1. It is the only faithful way to migrate "in staging" rows (4.8) and it is how people actually think ("staging uses the sandbox payment account").
