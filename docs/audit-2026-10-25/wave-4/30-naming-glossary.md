# 30 — Naming and the glossary

Lens: every user-facing string that names an object. One concept, one word.
Baseline: `ui-wave-2`. Settled inputs: `wave-3/REWORK.md` (rail, page map),
`wave-3/05-navigation-ia.md` (one label per route). No code changes.
All paths below are relative to `apps/web/src`.

## 1. Scope & method

- Read all 500 `.tsx`/`.ts` files; the string extractor matched **446** of them.
  `**/*.spec.*`, `**/*.test.*`, `e2e/**` excluded.
- Extractor: `title|label|placeholder|description|hint|emptyTitle|
  emptyDescription|cta|heading|subtitle|message|confirmLabel|aria-label|name|alt`
  props holding a string literal, plus JSX text nodes containing a lowercase
  letter. Corpus: **2,543 label-shaped strings, 1,873 distinct.**
- 138 of the 2,543 (5.4%) come from dev-only surfaces (`components/devtools/**`,
  `app/(dev)/**`). They are counted, not silently dropped.
- Also counted: 60 `title=` literals across 29 `page.tsx` files, 15 distinct
  `eyebrow=` values, 32 `*dialog*.tsx` files, 260 `toast.*(` calls, 187
  empty-state strings (`EmptyState` / `emptyTitle` / `No … yet`), 30 title-case
  labels in 25 distinct forms, 5 strings containing "please", **0** strings
  containing "!".
- 17 concepts checked, one row each in §2.1. Counts are occurrences inside the
  corpus, so identifiers in `route.info.ts` do not inflate them.

## 2. Current state, element by element

### 2.1 Terms in use, per concept

| Concept | Terms (count) | Where | Canonical choice |
|---|---|---|---|
| project | `Project` 16, `project` 49. No synonym. | `navigation.ts:192`, `projects/page.tsx` | **Project** — already clean |
| service | `Service` 32, `service` 72; `workload` 1 (`steps/StepAdvanced.tsx:347`); `runner` used as the object (`CreateServiceWizard.tsx:60` "Runner", `configuration/provider/provider-view.tsx:329` "Provider & runner"). `app` 0. | wizard step titles | **Service**; `runner` = how it runs, never the thing |
| deployment / run | `Deploy` 11, `deploy` 23, `Deployment` 12, `Run` 5, `Rollout` 2; `Release` 0 in copy, 2 in a failure message (`projects/_utils/deployment-failure.ts:36-37`). Both words on one card: `Run id` / `Copy deployment id` (`deployments/_components/deployment-run-detail.tsx:218-219`). | ledger + run detail | **Deploy** (verb) · **run** (one record) · `Deployments` (the settled page label) |
| environment | `Environment` 12, `environment` 31; `Env overrides` 1 (`steps/review/ReviewSubServiceCard.tsx:94`); `Stage` only for image layers (`docker/activity/_components/activity-detail.tsx:122`, `security-logs-pane.tsx:161`). | env editor, wizard | **Environment**; `env` only in URLs and query params |
| node | `node` 85, `Node` 17; `machine` 3 (`network/_components/exposure-card.tsx:55`, `nodes/[nodeId]/_components/node-overview-tab.tsx:102`); `server` (`settings/_hooks/use-settings-areas.ts` "This server's identity"); `member` (`network/_components/network-copy.tsx:102`); `agent` (`nodes/_components/join-tokens-list.tsx:52`). | fleet, join flow | **Node** |
| container / replica | `container` 30, `Container` 10; `replica` 4, `Replica` 1; `instance` 1 (GitLab product name, `gitlab-view.tsx:167`). Mixed inside one component: `service-output-tab.tsx:198` "No container for this service" vs `:257` "The selected replica", `:525` "Replica output". | service logs | **Replica** (a service copy) · **Container** (the Docker object) |
| people | `user` 8, `User` 2; `person` 3; `member` 5, `Member` 2; `teammate` 1 (`projects/_components/team/MembersTable.tsx:84`); `account` for a person (`settings/users/users-view.tsx:588` "Invite the first account"). | access, project team | **Person** in prose; `Users` stays the settled tab label |
| role / capability | `Role` 9, `role` 10; `capability` 2, `Capability` 1; `permission` 2, `Permission` 1 — both in one dialog (`settings/roles/_components/role-dialog.tsx:285` "Permissions", `:327` "Capability change review"). | roles matrix | **Role** (the bundle) · **capability** (one grantable verb) |
| secret | `secret` 9, `Secret` 3; `token` 13; `key` 9; `password` 9; `credential` 0. | secrets, providers, webhooks | **Secret** (stored value) · **token** (pasted/one-time bearer) · `key` only in "API key"/"private key" |
| network | `Network` 15, `network` 28; `lane` 7, `Lane` 2; `edge` 13; `route` 6 (mostly an icon); `exposure` 1; `mesh` 2; `ingress` 1 (`components/dashboard/breadcrumbs-model.ts:47`). | rail, register, crumbs | **Network** (group) · **lane** · **exposure** · **edge** · **mesh** |
| provider / integration | `provider` 24, `Provider` 3; `integration` 3, `Integration` 1; `connection` 0 for accounts. | `/admin/providers/**` | **Provider** (a vendor account) · **Integrations** (the settings section) |
| DNS | `Zone` 8, `zone` 2; `Record` 4, `record` 15; `Domain` 2, `domain` 18. | DNS pages, project domains | **Zone** · **Record** · **Domain** (a project hostname) |
| activity | `activity` 8, `Activity` 1; `event` 7, `Event` 4; `log` 7, `Log` 2; `audit` 4, `Audit` 4; `history` 1, `stream`/`feed` as nouns. The same page is `Activity` in the strip (`docker/_components/docker-section-tabs.tsx:24`) and `Events` in the rail (`navigation.ts:272`). | engine, service, ops | **Activity** (action feed) · **Logs** (output) · **Audit log** (security record) |
| attention | `Inbox` 2, `inbox` 2; `Queue` 2, `queue` 2; `Needs you` 1 (`_components/attention-queue.tsx:37`); `Needs attention` 2; the rail row for it is `Approvals` (`navigation.ts:325`). | command center, ops | **Inbox** |
| approval | `approval` 5; `admission` once, only inside a crumb label (`breadcrumbs-model.ts:33` "Capacity & admissions"); `request` 5, `Request` 6, incl. "capacity requests" (`operations/page.tsx:31`) and "join requests" (`_utils/platform-verdict.ts:233`). | ops, nodes | **Approval** (human decision) · **Admission** (node capacity) |
| image / build | `image` 16, `Image` 17; `build` 14, `Build` 6; `builder` 2 (`steps/StepBuilder.tsx:161`). | docker, wizard | **Image** · **Build** |
| lifecycle | `setup` 6, `Set up` 1; `provision` 2 (`service-network/ProvisionRecordDialog.tsx:95`, `configuration/network/network-view.tsx:718`); `install` 2 (GitHub App only); `join` 6; `Add node` 1. | setup, nodes, DNS | **Set up** / **Setup** · **Add node** · ban `provision` |

### 2.2 One place, N names

| Place | Names in use | Evidence |
|---|---|---|
| `/dashboard` | `Command center` (rail), `Overview` (eyebrow), `Dashboard` (crumb + prerendered rail), `Platform overview` (hint), `Home` (icon) | `navigation.ts:140,145`; `dashboard-view.tsx:180`; `breadcrumbs-model.ts:18`; `DashboardSidebarSkeleton.tsx:52` |
| `/network` | `Network` (rail), `Reachability` (strip), `Lanes, exposure & DNS` (hint), `Ingress & edge` / `Mesh` (crumbs), `Lanes` (REWORK §2.1) | `navigation.ts:169,173`; `network/_components/network-nav.tsx:14`; `breadcrumbs-model.ts:47-48` |
| `/docker/activity` | `Events` (rail + crumb), `Activity` (strip), `engine activity` (page copy) | `navigation.ts:272`; `breadcrumbs-model.ts:44`; `docker-section-tabs.tsx:24`; `docker/activity/activity-view.tsx:98` |
| `/operations` | `Approvals` (rail), `Inbox` (page title), `Queue` (card title), `Operations` (eyebrow), `Needs you` (dashboard panel) | `navigation.ts:325`; `operations/inbox-view.tsx:160,205`; `operations/page.tsx:30`; `attention-queue.tsx:37` |
| `/projects/[id]/team` | `Team` (tab), `Members` (table), `Add member` (button), `Add your first teammate` (empty title), `access to this project` (toast) | `project-section-nav.tsx:50`; `MembersTable.tsx:84,88,194`; `projects/[projectId]/team/team-view.tsx:177` |

## 3. Target specification

### 3.1 The glossary — one term per concept

| Term | Means | Never |
|---|---|---|
| Project | the container of services and environments | workspace, folder, app |
| Service | one deployable unit of a project | workload, app, runner |
| Runner | how a service executes (Docker, Compose, K8s, Nomad) | a service |
| Run | one execution of a deployment | release, rollout, attempt, job |
| Deploy | the verb that starts a run | "ship", "push", "release" |
| Environment | a named target of a project (production, staging) | env (in copy), stage, tier |
| Node | one machine in the fleet registry | server, machine, host, member, agent |
| Member | swarm membership only (`?tab=membership`) | a person, a node |
| Person | a human with an account | user (in prose), member, teammate |
| Replica | one running copy of a service | instance, pod, container |
| Container | the Docker engine object on a node | replica |
| Access | the section and the concept of who may do what | users & access, team |
| Role | a named bundle of capabilities | permission, group |
| Capability | one grantable verb (`service:deploy`) | permission, scope |
| Secret | a value the platform stores and never shows | credential, key, password |
| Token | a pasted or one-time bearer (join, invitation, API) | secret |
| Lane | an ingress path class: public, private, local | route, ingress, exposure |
| Exposure | publishing a port on a lane | ingress rule |
| Edge | the public Cloudflare path | ingress, proxy |
| Mesh | node-to-node connectivity | cluster, overlay, swarm |
| Provider | a vendor account (GitHub, Cloudflare, Route53) | integration, connection |
| Integration | the settings section that holds providers | provider |
| Zone | a DNS zone inside a provider | domain |
| Record | one DNS entry | entry, RRset |
| Domain | a hostname bound to a project or service | zone, record |
| Activity | the action feed of a surface | events, feed, stream, history |
| Logs | captured process output | activity, events, console |
| Audit log | the security/admin record | activity, events |
| Inbox | everything waiting on a human | queue, approvals, attention, needs you |
| Approval | a human decision on a pending action | admission, request |
| Admission | a node's capacity being admitted to the scheduler | approval, join request |
| Image | a built artifact | build, layer |
| Build | the step that produces an image | builder, pipeline |
| Set up | the act of getting the platform running | install, provision, onboard |
| Setup | the noun for that act | configuration |

### 3.2 Copy rules

1. **Sentence case** for every label, title, button and empty state. Three
   exceptions only: proper nouns, product names, and `ID` inside a mono badge.
2. **No "please"**, no apology, no "oops"/"whoosh". State the fact and the next
   action. Today 5 strings say please, all in error paths.
3. **Buttons are verb + object, imperative**: `Deploy service`, `Create project`,
   `Remove domain`. Never a bare noun, never `Submit`, never `OK`.
4. **One verb per consequence**: `Delete` destroys, `Remove` detaches, `Cancel`
   aborts, `Revoke` invalidates a credential, `Drain` stops scheduling.
5. **Dismiss is `Cancel`** (or `Close` for read-only surfaces). `Skip`, `Later`
   and `Not now` are banned.
6. **Pending buttons name the work**: `Deploying…`, `Issuing…`, `Saving…` — never
   `Please wait`, never a spinner with an unchanged label.
7. **Ids**: `id` in prose, `ID` only in a mono badge. One component (`IdChip`)
   owns the string, so `Run id` and `Copy deployment id` cannot coexist.
8. **A label names the thing, not the section**: no `Overview`, no `Details`,
   no `General` as the only label — 10 `Overview` exist today.
9. **Screen-reader strings repeat the visible noun verbatim** ("Copy run id").
10. **No "!"** in product copy (currently 0 — keep it).

## 4. Defect ledger

| # | Defect | Evidence | User-visible consequence |
|---|---|---|---|
| D1 | `/dashboard` answers to five names, including `Dashboard` in the prerendered rail and `Command center` after hydration | §2.2 | The rail label changes under the cursor on first paint |
| D2 | A run is called `run` and `deployment` on one card | `deployment-run-detail.tsx:218-219` | "Run id" with a button that says "Copy deployment id"; the user cannot tell if they are two facts |
| D3 | The `Deployment` column of the deployments table holds an id | `deployments-table.tsx:118,233` | Read as a count or a name, not a copyable id; the table's own noun is reused as a column |
| D4 | Analytics labels one column twice | `analytics/_components/deployment-activity-card.tsx:40,42` "Deployments (runs)" / "Rollbacks (runs)" | Two names in one label; the reader must guess whether runs and deployments differ |
| D5 | Retry is called `Restart`, and its toast says `Restarting deployment` | `projects/_utils/deploy-action-copy.ts:36-37`; `service-actions.tsx:62` | Three verbs (`Retry`, `Restart`, `Redeploy`) for one effect: a new run from the same source |
| D6 | `Remove variable` and `Delete variable` for the same act | `StepAdvanced.tsx:92`, `runner/primitives.tsx:124`, `configuration/environment/environment-view.tsx:746` vs `VariableTemplatesCard.tsx:353` "Delete variable template" | The user cannot predict whether the value is deleted or just unmounted |
| D7 | Three dismiss verbs in one component | `components/setup/post-setup-hints.tsx:48,106,135` (`Skip`, `Later`, `Not now`) | Same button, three words, four toasts apart |
| D8 | Adding a person has four names | §2.2 row 5, plus `users-view.tsx:590` "Invite user" | The project team and the platform access list feel like different features |
| D9 | The access section is `Users & access` in nav, title and crumb, `Access` in REWORK §4.3, `person` in its own copy | `navigation.ts:308`; `users/page.tsx:37`; `breadcrumbs-model.ts:29`; `users-view.tsx:364` | A person reading the rail never sees the word the rest of the product uses |
| D10 | `Activity` vs `Events` for one feed, rail vs strip vs page | §2.2 row 3 | N3 of 05 repeats one level down: the crumb and the tab disagree on the same page |
| D11 | `Inbox` / `Queue` / `Needs you` / `Approvals` for one list | §2.2 row 4 | The rail says Approvals, the page says Inbox, the panel says Queue, the dashboard says Needs you |
| D12 | Admission is `admitted` on the node, `capacity request` on the inbox, `join request` in a verdict, `admissions` in a crumb | `add-node-dialog.tsx:150`; `operations/page.tsx:31`; `platform-verdict.ts:233`; `breadcrumbs-model.ts:33` | A node's capacity decision is unfindable by name; four words, none in the nav |
| D13 | "This node" card describes itself as "This server's identity" | `use-settings-areas.ts` node area | The one screen that defines the platform's own node calls it a server |
| D14 | `Remove node` for leaving the mesh | `nodes/_utils/node-lifecycle-guard.ts:153-155` "Remove X from the cluster?" | `Remove` is the detach verb; this is a destroy-class action with no typed confirmation |
| D15 | `Provision DNS record` where every other create says `Create` | `ProvisionRecordDialog.tsx:95`; `network-view.tsx:718` "Auto-provision DNS" | A verb no other screen uses, for the most common DNS action |
| D16 | 30 title-case labels in a sentence-case product | `Member Since`, `Email Address`, `Display Name`, `Permission Status`, `Push Notifications` | Settings and account read as a different product from the rest of the console |

## 5. New features & actions

| # | Capability | Surface | Data need | Effort |
|---|---|---|---|---|
| 1 | **Banned-term copy lint** — a `tooling/copy` rule over string literals with the §3.1 lexicon (≈40 banned terms) and a per-file allowlist | CI, `bun lint` | the lexicon as a TS module | S |
| 2 | **`<Term>` first-use definition** — dotted underline on `lane`, `exposure`, `mesh`, `run`, `admission`, `zone`; one sentence, no tooltip-only | every page, first occurrence | glossary module | M |
| 3 | **Verb classes in `ActionDef`** — `effect: destroy\|detach\|abort\|revoke\|schedule`; the label is generated from the effect, so D6/D14 cannot recur | 04/23's registry, nowhere else | one field, no new registry | S |
| 4 | **Copy kit in the dev gallery** — canonical strings, banned list and the 10 rules rendered from the same module the lint reads | `app/(dev)/dev/components` | none | S |
| 5 | **`/glossary` as a settings row**, not a rail page — 34 terms, 10 rules, anchored, linked from `<Term>` | `/settings` row index | the glossary module | S |

## 6. Acceptance criteria

1. A test over the route table asserts rail, strip, crumb, palette, eyebrow and
   document title emit one string per route (05 acceptance #2) — and the string
   appears in §3.1 with no banned synonym.
2. `graph` of the copy lint over `apps/web/src` returns zero banned terms except
   the allowlist (`env` in URLs, `Stage` in image layers, `instance` in the
   GitLab product, `token` in credential contexts).
3. No string in `apps/web/src` contains "please", "Skip", "Later", "Not now",
   "Oops", or "!" except the allowlist.
4. The run card shows `Run id` once; no surface pairs it with "deployment id".
5. `/dashboard` has one label in the prerendered rail and after hydration.
6. Analytics has no parenthesised synonym in a column or series label.
7. Every destructive action's label is derivable from its `ActionDef.effect`.
8. Zero `Overview` labels outside the allowlist.

## Cross-slice notes

- 31 owns status words and their colours; this slice only owns the nouns. A
  status label is out of scope here even when it collides ("Needs attention" is
  a health verdict, not the inbox).
- 21 owns table headers; §2.1 supplies the word, 21 supplies the column.
- 17/18 own dialog and field labels; the verb classes in §5.3 are theirs to wire.
- 05 owns the one-label-per-route test; this slice supplies the lexicon it reads.
- 23 owns units and precision; rule 8 here is the noun only.
- 04/23 own `ActionDef`; §5.3 adds a field, not a registry.
