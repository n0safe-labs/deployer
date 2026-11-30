# Draft 04: Setup first

Status: draft for decision. Scope: how a group becomes "set up", and how that gates creating services.
Assumes draft 03: a new install has ONE environment, `production`, declared on the company root; every other environment is optional.
Companion to `docs/architecture/group-settings-and-access.md` (settings, providers, access are per group and cascade).

The one-sentence version: **readiness is a pure function over the tree that says what a group still needs for what you are about to create; the Add service sheet fixes the blockers inline instead of refusing, and everything else is advice that never blocks.**

---

## 1. What happens today and why it hurts

Read from the code in `apps/dashboard/src/domains/`:

- **Add service is always available.** `app/(app)/groups/page.tsx` renders `Add service` unconditionally; `CreateServiceSheet` falls back to the first top-level group (`fallback` in `create-service-sheet.tsx`) when none is given. Nothing asks whether that group is usable.
- **The only hard gate is silent.** `canCreate = projectId !== null && slotProblem === null && drafts.length > 0`. A group that is not backed by a real project (a "Preview group", kept in the browser) gets a disabled "Create now" with no sentence saying why. That is the single existing precondition and it is invisible.
- **Providers are an afterthought.** The "Uses" panel (`tree/components/uses/uses-model.ts`, `USE_ROWS`) lists git host, registry, DNS, secrets, alerts. Empty rows say "connect one" with a link. Nothing connects that to the service about to be created. `bodyOf()` happily posts `source: 'git'` with an empty `repositoryUrl`; `draftProblems(entry, connections)` checks the draft's own connections, not the group's chosen git host. The service is created with an empty source and the person discovers it at first deploy.
- **Public by default, domain optional.** `domains.dnsProvider` is only editable once `domains.domain` is set (schema `requires`), which is correct for settings but means a public web app can be created in a group with no domain and no DNS provider. The failure shows up later as a missing route.
- **Environments are checked after the fact.** `attention-list` has `no-environment` (services that chose none while the group declares some) and `no-owner`. These are drift detectors; none runs before creation.
- **The sheet does not know what it needs.** The same Application / Several things / Template / Compose / Database choices lead to the same Name step. A Postgres needs no git host; a web app from code does. The sheet cannot say so.
- **Knowledge is scattered.** "Does this group have an owner" lives in `overview.ts` (`hasOwner`), "visible environments" in `environments.ts`, "which providers are allowed" in `schema/availability.ts` (`allowedProviderIds`), "is there a real project" in `path-crumbs` (`realProjectOf`). Four places, no single answer to "is this group ready".

Net effect: people create first and debug later, and the platform's best moment to help (before the first service) is wasted.

## 2. Research: what to borrow

From general product knowledge, not freshly re-verified. Treat details as directional.

| Product | How prerequisites are handled | Borrow | Avoid |
|---|---|---|---|
| **Vercel** | New project starts at "Import Git Repository"; if no git account is connected, the first thing on screen is "Connect Git Provider". Team exists before projects. Domains are added later, a generated `*.vercel.app` always works. | Gate on the ONE thing that makes the action meaningful (the source), inline in the flow. A free default address so "public" never blocks on DNS. | Hard stop with a blank page when no git is connected. |
| **Railway** | Project is empty-first: "New" offers GitHub repo, database, template, empty. Databases and templates need no git. Generated domain is one click. | Requirements depend on what you create. Databases are frictionless. Offer a generated hostname. | Nothing flags missing pieces later. |
| **Render** | Blueprints and services need a connected Git account or a public repo URL; public-URL path needs nothing. | A "no connection needed" path (public image, public repo) exists next to the connected one. | |
| **Netlify** | Site creation: "Import from Git" with provider picker, or drag-and-drop deploy that needs no provider. | A manual path as escape hatch. | |
| **Heroku Pipelines** | Pipeline stages (review, staging, production) are declared first; apps are attached to a stage. | Stage (environment) declared above the app, apps attach to it: same as groups declaring environments. | Making pipeline setup mandatory before a first app. |
| **GCP project setup / landing zone** | Organisation, folders, org policies and billing are set once at the top by an admin; projects created under them inherit. Setup checklists live in the console ("Set up your cloud foundations"). | Set most things ONCE at the root; children inherit; a checklist with progress at the top level, owned by an admin. Org policy = "enforce" in our model. | The long wizard wall (a dozen steps before anything exists). |
| **Backstage scaffolder** | A software template declares its own parameters and required integrations (SCM integration must be configured by an admin); the form fails early with "no integration for host X". Template steps list what they need. | Prerequisites belong to the thing being created (the template), not to the workspace in general. Fail at the form, not at the end. | Failing only on submit, with a stack trace. |
| **Terraform Cloud** | Workspace needs VCS connection (or CLI/API-driven mode with none), variable sets, a run-task/agent pool. UI shows "no VCS connection" with the fix next to it. Variable sets and projects inherit down. | Offer the no-provider mode. Inheritance through reusable sets. | |
| **GitHub org onboarding** | "Get started" checklist on the org: add members, set base permissions, enable 2FA requirement. Progress bar; items dismissible; completed items collapse. | A checklist card with progress, dismissible, disappears when done. | Permanent banners. |

Cross-cutting lessons: (1) prerequisites depend on the artifact; (2) fix in place, in the flow, with the choice, not a link to another page; (3) there is always a way that needs nothing (generated hostname, public image, draft); (4) set at the top once; (5) a checklist disappears when it is done and does not come back unless something breaks.

## 3. The setup model

### 3.1 Definition

```ts
// domains/tree/readiness/types.ts  (new; pure, serialisable, no React)

/** What the person is about to create. The gate is as light as this intent allows. */
type Intent =
  | { kind: 'group' }                                // creating a subgroup
  | { kind: 'any-service' }                          // group-level summary: the union of what any service might need
  | {
      kind: 'service'
      primitive: string                              // webapp, database, cache, worker, job, function, static-site...
      source: 'git' | 'image' | 'template' | 'none'  // none: databases, caches, presets
      imageRegistry?: 'public' | 'private'           // image only: private needs a connected registry
      publicPort: boolean                            // at least one port exposure is 'public'
      runner: 'container' | 'function' | 'job'
      envVarRefsSecrets: boolean
    }

type RequirementState = 'met' | 'unmet' | 'not-applicable'

interface Requirement {
  id: string                       // stable: 'env.declared', 'source.git', ...
  label: string                    // short noun phrase: "A git host"
  state: RequirementState
  why: string                      // one sentence, shown when unmet or on hover when met
  satisfiedBy?: { nodeId: string; value?: string }   // met: where it comes from (self or an ancestor)
  fix: Fix | null                  // how to fix
  blocking: boolean                // for THIS intent; recommended items are false
  appliesWhen: ReqCondition        // serialisable, so the platform can serve the catalogue
}

type Fix =
  | { kind: 'choose-provider'; provider: ProviderKind; settingKey: string; options: SchemaOption[]; atNodeId: string }  // inline select (connected, allowed)
  | { kind: 'connect-provider'; provider: ProviderKind; href: string; label: string }                                    // nothing connected: go connect, return
  | { kind: 'declare-environment'; atNodeId: string }                                                                    // one-click: add `production`
  | { kind: 'set-setting'; settingKey: string; atNodeId: string; control: Control }                                      // inline field (domain, owner)
  | { kind: 'ask'; who: string }                                                                                         // viewer cannot change it: name who can
  | { kind: 'open'; href: string; section: SectionId }                                                                   // anything bigger

function readiness(tree: TreeState, nodeId: string, ctx: ReadinessContext, intent: Intent): Requirement[]
```

`ReadinessContext` = `SchemaContext` (connected providers, regions, owners, roles) plus `runners` (runner kinds the platform can run: container always, function if a function runner is installed), `placements` (nodes/clusters with capacity), `platformHost` (generated default hostname base or null), `viewer` ({ id, canEdit(nodeId) }). The catalogue itself is plain data like `BUNDLED_SCHEMA`: bundled copy now, `groups.readiness` served by the platform later. `ReqCondition` reuses the schema's `Condition` (`set`, `has-provider`, `has-environment`, `all/any/not`) plus one op `{ op: 'intent'; field; in }`. That keeps one evaluator, `evaluate()` in `schema/availability.ts`.

### 3.2 Definition of "ready"

- `blockers(reqs)` = unmet and blocking. **A group is ready for an intent when `blockers` is empty.**
- `advice(reqs)` = unmet and not blocking.
- Progress for the Setup card = met / (met + unmet) over applicable requirements for intent `any-service`, except that conditional ones (git, public domain, secrets) are shown as capabilities, not as required steps (see 4c).
- Pure and total: no network, no throw. Same tree, node, context and intent always give the same list (specs can pin it, like `overview.spec.ts`).

### 3.3 The catalogue

| id | label | applies when | met when | blocking | fix |
|---|---|---|---|---|---|
| `group.backed` | Backed by a project | service intent, and the group is not reserved | `realProjectOf(group) !== null` | **yes** (today a silent disabled button) | `open` (promote Preview group) or `ask` |
| `env.declared` | An environment | service intent | `visibleEnvironments(node).length >= 1` | **yes** | `declare-environment` (adds `production`) |
| `source.git` | A git host | `source = git` | resolved `providers.gitHost` is set, connected and allowed | **yes** | `choose-provider` if some connected; else `connect-provider` |
| `source.registry` | A container registry | `source = image` and `imageRegistry = private` | resolved `providers.registry` set, connected, allowed | **yes** | same |
| `source.registry.advice` | A registry for built images | `source = git` and builder builds an image | `providers.registry` resolved | no (recommended) | same |
| `runner.available` | Somewhere to run | service intent | `runners` includes the intent's runner kind | **yes** for function when no function runner; container always met on a working install | `open` (Placement) or `ask` |
| `placement.node` | A node with room | service intent | at least one `placements` entry satisfies `placement.regions` if set | **yes** | `open` placement / `ask` |
| `net.domain` | A domain | `publicPort` and no `platformHost` fallback | resolved `domains.domain` set | **yes** | `set-setting` (domain text, strict format) |
| `net.dns` | A DNS provider | `publicPort` and `net.domain` is met | resolved `domains.dnsProvider` set, connected, allowed | **yes** | `choose-provider` / `connect-provider` |
| `net.generated` | A generated address | `publicPort` and `net.domain` unmet and `platformHost` set | n/a: makes the two rows above not blocking; the service gets `name.platformHost` | no | none |
| `owner.set` | An owner | any service or group | resolved `ownership.owner` non-empty | no (recommended) | `set-setting` (select from `owners`; prefilled with the viewer at root) |
| `access.owner` | Someone who can manage access | any | the group or an ancestor has at least one grant with a manage role | no (recommended); blocking only at the root, once, at first run (there is always the installer, so met in practice) | `open` Access |
| `secrets.manager` | A secret manager | `envVarRefsSecrets` | `providers.secretManager` resolved | no (recommended); a `secret:` reference to an unknown manager is already refused by `validateValue` | `choose-provider` |
| `ops.alerts` | An alert channel | production environment and tier critical or standard | `operations.alertChannel` resolved | no (recommended) | `choose-provider` |

Deliberately NOT requirements: certificate issuer (default `automatic`), network boundary, previews, backups, approvals, a second environment. They are settings with defaults.

Blocking is the shortest list that prevents a created-then-broken service: **a place to live, an environment, the one source it reads from, and (only if public) a name it can have.** Everything else is advice.

### 3.4 Dependence on what is created (keeping the gate light)

| You create | Blocking set |
|---|---|
| PostgreSQL / Redis preset (`source: none`, no public port) | `group.backed`, `env.declared`, `runner.available`, `placement.node`. No git, no DNS. |
| App from a public image | the same four. A public image needs no registry. |
| App from code, private | + `source.git` |
| Public web app from code | + `source.git` + (`net.generated` OR `net.domain` + `net.dns`) |
| Static site | like web app, builder `static`, no runner row |
| Function | + `runner.available` for kind `function` |
| Template | git blocking only if the template references a repository |
| Subgroup | none (see 3.5) |

Because the sheet knows the launch choice before the name step, the intent is known when the gate is shown. Readiness is recomputed live when the person toggles "public" on a port, changes source, or changes group.

### 3.5 Inheritance

- A requirement is **met** when the cascade resolves it at the node itself OR any ancestor (`resolveSetting`), AND the value is still valid: the provider is connected and passes `allowedProviderIds`. A value that points at a disconnected provider is **unmet** with `why: "Git host 'GitHub (acme)' is disconnected"`. This is the drift case and it is the same function.
- `satisfiedBy` names the group that provides it, so "Met, from Northwind" is shown, and the fix for an unmet item targets the **highest sensible node**: the fix offered at a child proposes setting it on the company root ("Use for the whole company") by default, with "Only for this group" as the alternative. Default is root: set once.
- Enforced values at an ancestor are met and locked; if an enforced value is itself invalid (enforced provider disconnected) the requirement is unmet with `fix: ask` naming the group that enforces it.
- Environments: met by any ancestor declaration (this is `visibleEnvironments`). With draft 03 the root declares `production`, so `env.declared` is met everywhere on a fresh install.
- A subgroup **never** has blocking requirements of its own. It is created instantly; what it lacks is computed from what its ancestors lack. Services have the blocking ones.

## 4. The flows

### 4a. First run of a new install: company root

One screen, not a wizard. The root is created with `production` and the installer as owner and as access owner. The person lands on Groups with a **Setup card** (below). Nothing is required; every row is skippable and the product works with all rows unmet except that creating a git-based app asks for a git host at that moment.

```
 Groups
 ┌───────────────────────────────────────────────────────────────────┐
 │ Set up Northwind                              2 of 5 done   [Hide]│
 │ ▓▓▓▓▓▓▓░░░░░░░░░░                                                  │
 │  ✓ Environment       production                                   │
 │  ✓ Owner             you (sam@northwind.io)                       │
 │  ○ Code source       Connect a git host        [ Connect GitHub ] │
 │  ○ Public address    Use app.<name>.deployer.run  or [ Add domain]│
 │  ○ Alerts            Get told when something breaks [ Choose ]    │
 │  Everything here can wait. Add a database now, no setup needed.   │
 └───────────────────────────────────────────────────────────────────┘
```

Rules: three unmet rows maximum are shown, ordered by usefulness (git, address, alerts); the rest sit under "More". Every row has one inline control. "Hide" removes the card for this person on this group (a dismissal, 7.R14). The card also keeps a link "Add a service" that is never disabled.

### 4b. Creating a subgroup

The new group sheet stays exactly as light as today (name, slug, description). After creation, the group page shows what it inherits and what it still needs, read-only first:

```
 Northwind / Storefront  (new)
 ┌───────────────────────────────────────────────────────────────┐
 │ Setup  inherited from Northwind                               │
 │  ✓ production · ✓ GitHub (acme) · ✓ Owner: platform-team      │
 │  ○ Public address  none yet  → inherits nothing  [ Add domain ]│
 │  Ready for: databases, apps from code or images.               │
 │  Not yet for: public web apps with your own domain.            │
 └───────────────────────────────────────────────────────────────┘
```

The "Ready for / Not yet for" pair is the capability view of the same requirements (intent presets run through `readiness`). The domain fix here offers "Set on Northwind (everything below)" first, "Only Storefront" second.

### 4c. The group page Setup card

- **Where:** a card at the top of the group page, under the header and above the tabs content, on the Overview tab only. Not a tab (it would be a place to forget). Not a banner (banners nag). The header "Uses" control stays the editor for providers; the Setup card edits through the same settings.
- **Collapsed form** when only recommended items are unmet: a single line "Setup: 3 of 4 done. Choose an alert channel. [Review]". **Expanded form** when blockers exist for the group's services (rare: provider disconnected, no environment).
- **One-click fixes:** `declare-environment` (adds production), `choose-provider` (a select over connected, allowed providers; writes the setting at the chosen level), `set-setting` (domain, owner). Anything else opens the target section with the item highlighted (`?section=providers&focus=providers.gitHost`).
- **Disappears** when every requirement for `any-service` that is not conditional is met, shown as a one-time "Setup complete" line that does not return. It comes back only if a blocking requirement becomes unmet (drift). Conditional capabilities (domain, secrets) never keep the card alive; they show only in the "Not yet for" line.

```
 ┌ Setup · Storefront ─────────────────────────────── 3 of 4 · [Hide] ┐
 │ ✓ Environment  ✓ Git host: GitHub (acme)  ✓ Owner  ○ Alerts        │
 │ Alerts   Where should alerts go?   [ Choose a channel ▾ ] [ Not now]│
 └────────────────────────────────────────────────────────────────────┘
```

### 4d. Add service when the group is not ready

Options: (1) disable the button with an explanation, (2) redirect to settings, (3) inline fix inside the sheet. **Recommendation: (3), inline in the sheet, at the Name step, scoped to the chosen launch.** Redirects lose the draft and teach people that setup is a different job; a disabled button hides the exact moment the person is motivated. The Add service button is never disabled.

Launch step: the choices carry a quiet badge when the intent would need something (computed with a default intent per choice), so databases are visibly free.

```
 Add a service                                         Step 1 of 4: What
 ┌───────────────────┐ ┌───────────────────┐
 │ Application       │ │ Database          │
 │ from code or image│ │ PostgreSQL, Redis │
 │ needs a git host  │ │ ready             │
 └───────────────────┘ └───────────────────┘
```

Name step, group not ready for this intent (application from code, no git host anywhere):

```
 Add a service                                         Step 2 of 4: Name
 ─────────────────────────────────────────────────────────────────────
 Name   [ shop-api              ]    Group [ Northwind / Storefront ▾ ]

 ┌ Before this can run                                    1 thing ──┐
 │ ○ A git host                                                     │
 │   shop-api reads code from a git host. None is connected here.   │
 │   [ Connect GitHub ]   or   [ Start from an image instead ]      │
 └──────────────────────────────────────────────────────────────────┘
 Also worth doing (optional):  ○ Owner   ○ Alerts                    ›

                      [ Back ]   [ Create as draft ]  [ Create now ⛔ ]
```

Behaviour:
- `Create now` is disabled while blockers exist; the disabled state always has the box above it saying why, never silent.
- The box has the **inline control** when something is connected but not chosen ("Use GitHub (acme) for Northwind and below ▾ [Use]"), and a **Connect** button when nothing is connected: it opens the connect screen in a new tab/popup, and the sheet listens for focus return and re-reads the connected list, so the draft is never lost.
- "Start from an image instead" is a real alternate intent: it changes `source` and re-evaluates, so the git row disappears.
- Changing the group in the sheet re-runs `readiness` for the new group (a sibling with a git host makes the box vanish).
- Recommended items sit under a collapsed "Also worth doing". Not required, not modal.
- Viewer cannot edit the target (not an admin of that group): the fix becomes `Ask platform-team to connect a git host` with the owner's name, and `Create as draft` is the primary button.

Wiring step on a public port with no domain and a generated host available:
`Address: shop-api.deployer.run (generated). Add your own domain later in Domains.` No block.

### 4e. A service created while a recommended item is unmet

It is created normally. Recommended items do not appear in the sheet except in the collapsed line. On the service page the header shows a small "Setup" chip (like the Uses chip), not a banner: `Alerts not set  [Choose]`. The service is in the Needs attention list only if the unmet item is blocking (drift) or if it has been unmet for more than 7 days AND the group has dismissed nothing (R15). The first deploy is never blocked by a recommended item.

### 4f. "Needs attention" reuses readiness

`attentionOf(state)` becomes `attentionOf(state, ctx)` and gains kind `setup`. It runs `readiness(tree, groupId, ctx, {kind:'any-service'})` per shown group and reports **only the highest group where an item is unmet** (same collapsing as `withoutOwner` today), as one sentence per group:

- blocking drift (a service exists, or will exist, and a provider it uses is disconnected): always listed, first.
- recommended items: listed only for groups that hold services, and not dismissed.
- `no-owner` and `no-environment` become thin views of `owner.set` and `env.declared`; the existing `AttentionKind` values stay for compatibility, new `setup` added with a label "Setup".

```
 Needs attention
  Setup   Storefront: GitHub (acme) is disconnected; 3 services read code from it.  [ Reconnect ]
  Setup   Northwind has no alert channel.                                             [ Choose ]
```

## 5. Gating rules, escape hatches, not nagging, copy

**Escape hatches**
- **Create as draft.** A draft is a real service with `state: draft`: it has a name, group and chosen components, but unmet blockers are recorded in `service.setup`. It does not deploy. The service page shows "Finish setup" with the same fix controls. Drafts exist so a non-admin can reserve a name and leave a request, and so nobody is trapped by a missing provider they cannot connect.
- **No admin override of blockers for deploy.** A service with an empty source cannot run; letting an admin force it only recreates today's problem. Admins can instead fix inline (same box) or enforce a different policy: any group may mark an environment or setting as enforced (existing mechanism).
- Recommended items: never blocking, for anyone.

**Not nagging**
- One surface per context: Setup card on the group, box in the sheet, rows in Needs attention. No toasts, no modals, no repeated banners.
- Dismiss (Hide / Not now) per person, per group, per recommended requirement. Blocking items cannot be dismissed (they are fixed or the service is a draft).
- Cards collapse when complete and stay collapsed.
- The sheet never reopens a closed box after the person chose "Create as draft"; it remembers for that sheet session.
- Counting is capped: at most 3 rows in a card, 1 line in Needs attention per group.

**Copy (12 samples)**
1. Setup card title: "Set up Northwind"
2. Progress: "2 of 5 done. Everything here can wait."
3. Git unmet (sheet): "shop-api reads code from a git host. None is connected here."
4. Git fix: "Use GitHub (acme) for Northwind and everything below"
5. Alternate intent: "Start from an image instead"
6. Domain unmet: "A public app needs an address. Use shop-api.deployer.run now, add your own domain any time."
7. DNS unmet: "Your domain example.com needs a DNS provider to write records. Choose one."
8. Draft button helper: "Create as draft. It will not run until the setup above is finished."
9. Non-admin: "Only platform-team can connect a git host. We will leave them a note with your draft."
10. Drift: "GitHub (acme) is disconnected. 3 services in Storefront cannot pull new code."
11. Complete: "Storefront is set up."
12. Dismiss: "Not now. We will not ask again unless something breaks."

## 6. Data model

**Computed, not stored.** Readiness is a pure client function now (`domains/tree/readiness/`), taking `TreeState` and the `SchemaContext` the screens already build (`use-schema-context.ts`) plus `runners`, `placements`, `viewer`. The catalogue is plain data like `BUNDLED_SCHEMA`; the platform later serves it as `groups.readiness.catalogue` and may also serve `groups.readiness` (node, intent) → `Requirement[]` for non-browser clients (CLI `deployer doctor group`, CI). The function must stay deterministic so the client copy and the platform agree.

**Persisted (only two things):**
1. **Dismissals**: `{ groupId, requirementId, userId, at }`. Today: browser storage, labelled Preview like group grants. Platform later: `groups.readiness.dismiss` / `.restore`; contract is a list per user per group. A dismissal is cleared automatically when the requirement goes unmet-to-met-to-unmet (drift re-opens it).
2. **Draft services**: `service.state = 'draft' | 'active'` and `service.setup: { unmet: requirementId[] }`. Wire implication: the service create call (`useCreateServiceInGroup`, `bodyOf`) gains an optional `draft: true`; platform must accept an empty source for drafts and refuse deploy while `state = draft`. Until the platform supports it, drafts are tree-only (browser) and labelled Preview; they hold no API project, so the existing `projectId === null` path covers them.

No other new state. "Setup complete" is derived, not stored.

## 7. Rules (testable)

1. `readiness` is pure: identical inputs give identical output; it reads no network, clock or storage.
2. A requirement's `state` is `not-applicable` exactly when its `appliesWhen` is false for the intent; `blocking` is only meaningful when `state = unmet`.
3. A group is ready for an intent iff no requirement is both `unmet` and `blocking`.
4. Creating a subgroup has no blocking requirements, ever.
5. A requirement is met at a node if the cascade resolves it at the node or any ancestor and the resolved value is valid (provider connected and allowed).
6. A resolved provider that is no longer connected is `unmet` (drift), with `why` naming the provider.
7. A value enforced by an ancestor counts as met unless invalid; if invalid the fix is `ask`, never an inline edit.
8. `env.declared` is met by any ancestor declaration; on a fresh install the root declares `production`, so it is met everywhere.
9. `source.git` is applicable only when the intent's source is `git`; databases and caches (`source: none`) never need a git host or registry.
10. `source.registry` is blocking only for a private image; a public image is `not-applicable`.
11. `net.domain` and `net.dns` are applicable only when the intent has a public port; with a `platformHost` they are not blocking and `net.generated` applies.
12. `net.dns` is applicable only after `net.domain` is met (DNS is never asked for before the domain, matching the schema `requires`).
13. Recommended requirements (`owner.set`, `access.owner`, `secrets.manager`, `ops.alerts`, `source.registry.advice`) are never blocking for any intent or viewer.
14. Dismissal applies only to non-blocking requirements and is scoped to (user, group, requirement); a blocking requirement cannot be dismissed.
15. A dismissed requirement reappears if it becomes met and later unmet again.
16. Add service is never disabled; Create now is disabled only while blockers exist, and a visible sentence names each blocker (no silent disabled state).
17. Changing the launch choice, source, port exposure, or group in the sheet recomputes readiness before the next render.
18. "Create as draft" is offered whenever blockers exist and persists unmet requirement ids; a draft cannot deploy while any listed blocker is unmet.
19. The fix for an unmet inherited requirement targets the highest node that may set it by default (the root), with "only this group" as the alternative; the written entry respects `providers.allow.*` intersections.
20. `attentionOf` reports one `setup` item per group at the highest group where an item is unmet; descendants with the same unmet item are counted, not listed.
21. Needs attention lists blocking drift always, and recommended items only for groups holding at least one service.
22. The Setup card disappears when all non-conditional `any-service` requirements are met and does not return unless a blocking requirement becomes unmet.
23. A viewer who cannot edit the target node never sees an inline control for it, only `ask` with the owner's name.
24. `group.backed` unmet produces a sentence, replacing today's silent disabled Create.

## 8. Edge cases

1. **Preview group (no real project)**: `group.backed` is unmet and blocking; the box says "This group exists only in your browser. Promote it to create services" with the promote action, or move to another group.
2. **Provider connected, then disconnected** after services exist: Needs attention shows blocking drift; deploys of services using it fail with the same sentence.
3. **Allow-list excludes the only connected provider**: `choose-provider` has zero options; `why` says "GitHub (acme) is not allowed here by Northwind", fix `ask` the allow-list owner.
4. **Two providers connected, none chosen**: offer a select, preselect none (no guessing); if exactly one is connected, preselect it and one-click "Use".
5. **Root has a git host, a child group enforces a different one**: met via enforcement; the sheet shows "GitHub (labs)", locked, with the source.
6. **Compose / several things**: the intent is the union across components; blockers listed once per requirement with the component names that need it.
7. **Template that needs a repo**: git is blocking only if the template references one; template metadata (`needsSource`) feeds the intent.
8. **Viewer with create permission but no admin on the root**: sees `ask` and `Create as draft` as primary.
9. **Deleted last environment** (draft 03 allows deleting production): `env.declared` unmet blocking; Needs attention lists the group; fix is one click "Declare production".
10. **Group moved** (`tree/move.ts`): readiness recomputed from the new ancestors; a service whose group lost a provider by moving becomes drift.
11. **Public port later**: a service created without public port then given one on the service page re-runs the net requirements at that moment (gate on port edit, same box).
12. **Runner kind gone** (function runner uninstalled): existing function services become drift; new ones blocked with `ask`.
13. **Offline or platform slow**: context lacks providers; readiness treats unknown as `unmet` blocking only for the source rows and says "Could not check providers" with Retry, never claiming "none connected".
14. **Reserved `_internal` groups**: excluded from readiness, card and attention, as `overview.ts` already does.

## 9. Impacted files

New:
- `apps/dashboard/src/domains/tree/readiness/{types.ts, catalogue.ts, readiness.ts, intent.ts, readiness.spec.ts}`: types above, bundled catalogue, `readiness()`, `intentOf(launch, drafts)`, specs for every rule in section 7.
- `apps/dashboard/src/domains/tree/readiness/dismissals.ts`: browser-backed dismissal store (Preview label).
- `apps/dashboard/src/domains/tree/components/setup/{setup-card.tsx, requirement-row.tsx, fix-control.tsx}`: card, row, inline fix (select / connect / set).
- `apps/dashboard/src/domains/topology/components/create-service/setup-box.tsx`: the "Before this can run" box.

Changed:
- `domains/tree/schema/types.ts`: `ReadinessContext` extends `SchemaContext`; add `{ op: 'intent' }` to `Condition`; `schema/availability.ts` `evaluate()` handles it.
- `domains/tree/overview.ts` (+ spec): `attentionOf(state, ctx)`, new `setup` kind; `no-owner` and `no-environment` derive from readiness; `hasOwner` removed.
- `domains/tree/components/overview/attention-list.tsx`: render `setup` items with inline fix where `Fix` is simple.
- `app/(app)/groups/page.tsx`: pass context to `attentionOf`; show the root Setup card; `Add service` stays enabled.
- Group page (`app/(app)/groups/[...path]/page.tsx` or its overview component): mount `SetupCard`.
- `domains/topology/components/create-service/create-service-sheet.tsx`: compute `intent` from `launch`/`drafts`/port exposure; compute `readiness`; add `Create as draft`; `canCreate` uses blockers (replaces the lone `projectId !== null`); recompute on `changeGroup`.
- `create-service/launch-step.tsx`: badges per choice from default intents.
- `create-service/name-step.tsx` and `wiring-step.tsx`: mount `SetupBox`; generated-address note for public ports.
- `domains/tree/components/uses/{uses-model.ts, group-uses.tsx}`: expose a `ensure` action reused by `choose-provider` fixes; `USE_ROWS.connectHref` reused by `connect-provider`.
- `domains/services/hooks` (`useCreateServiceInGroup`) and `bodyOf`: optional `draft` flag; `draftProblems` stays for component-level checks.
- `domains/tree/state.ts`: `declareDefaultEnvironment(groupId)` helper (also used by draft 03).
- `docs/architecture/group-settings-and-access.md`: add a "Readiness" section pointing here once accepted.

## 10. Open questions for the owner

1. **Is a generated address available on every install?** It makes public apps never block on DNS. Recommendation: yes, `<service>.<platform-host>` when the install has a reachable base host; if not, domain + DNS stay blocking for public ports.
2. **Do drafts ship now (tree-only) or wait for the platform?** Recommendation: ship tree-only, labelled Preview, since the alternative is a dead end for non-admins.
3. **Should the Setup card live on every group or only the root and groups with unmet items?** Recommendation: every group, but collapsed to one line when everything is met, and removed after completion.
4. **Who may connect a provider from inside the sheet?** Recommendation: anyone who can edit providers on the root; everyone else gets `ask` with the owner's name. No privilege escalation from the sheet.
5. **Is `ops.alerts` recommended or just advice-in-Attention?** Recommendation: recommended, shown only for production environments with tier critical or standard, never in the sheet except the collapsed line.
6. **Does an admin ever force a blocked deploy?** Recommendation: no. Fix inline, or enforce a policy; no override, because it recreates today's "empty source" failure.
