# Preview mode

A preview is **not an environment**. It is a **mode on a service**: when a change (a pull request, a branch, a label, a comment, an API call) asks for it, a service that has preview mode turned on runs one extra *deployment* of itself, for that change only. Environments (production, staging, release, development) stay as they are and keep being the places where long-lived instances run.

Each service answers two questions, and only two:

1. **How do I behave when I am previewed?** (`PreviewPolicy`, "my side")
2. **What do I allow other previews to do with me?** (`PreviewProvides`, "their side")

A preview deployment's wiring is the meeting point: for each dependency of the service, the policy of the *consumer* proposes, and what the *dependency* provides disposes. Every wiring carries the reason it exists, so the screen can always explain "why does this preview talk to that database?".

The policy model below is persisted as `previews.*` settings on a group (`previews.enabled`, `previews.baseline`, `previews.ttl`, `previews.urlPattern`, `previews.maxConcurrent`, `previews.protection`, `previews.approval`, `previews.dependencies`, `previews.secrets`, `previews.triggers`, `previews.provides`). It resolves down the tree like every other setting: a company sets the default on the root group, a team tightens it, and a group below overrides only what it needs. The two document settings (`previews.triggers`, `previews.provides`) are JSON text so a rule list and a provides document do not need a new table per field. The group Previews tab edits the policy, the trigger rules and the provides document; the service Previews tab shows the effective inherited values, lists the real previews and runs a dry-run simulator against the real service/port/binding graph and the saved settings, so it never invents a sample service.

## 1. Vocabulary

| Term | Meaning |
| --- | --- |
| Baseline | The environment a preview is cut from; what "the rest of the system" means for it. Chosen by condition (e.g. target branch `release/*` → release environment). |
| Deployment | One running (or sleeping) preview of one service for one change. |
| Group | All deployments of one change (by pull request, branch, label, or linked pull requests across repositories). |
| Wiring | For one deployment and one dependency: what it is connected to, who chose it, why, whether it is pinned, whether it is healthy. |
| Resolution | The way a dependency is satisfied: `baseline`, `environment`, `peer`, `own`, `stub`, `external`, `deny`. |
| Pinned | A wiring a person chose by hand. Re-evaluation never overwrites it. |
| Pass-through | A service the change does not touch runs no preview; consumers use the baseline instance instead. |

## 2. What a service says about itself (`PreviewPolicy`)

- **Enabled** on/off, per service.
- **Triggers**: events (pull request opened / updated / ready / labelled / closed / merged, comment such as `/preview`, manual, schedule, API) × a condition → create, update or destroy. Defaults: open/update/ready create; close/merge destroy.
- **Exclusions**: one condition that vetoes everything (default: drafts and the `no-preview` label). Forks are handled by the secrets policy.
- **Approval**: required or not, with an `unless` condition (e.g. trusted team). Until approved the deployment sits in `awaiting-approval`.
- **Instance strategy**: `dedicated` (one per change) or `slot` (a fixed pool such as qa-1..3 that changes claim and release). `skipWhenUnchanged` + `watchPaths`: if no changed file matches, no preview is created and consumers fall through to the baseline (the cheap way to preview a monorepo). Replicas, and sleep after N idle minutes (wake on request).
- **Baseline selection**: ordered rules (condition → environment) plus a default.
- **Dependencies**: per dependency (or `*`), ordered rules (condition → resolution) plus a default resolution. The first matching rule wins; the default applies otherwise; without any entry, read-only baseline is used (safe default).
- **Traffic**: URL pattern (`{pr} {branch} {service} {group} {domain} {commit}`), protection (none / sign-in / token), no-index, and **header routing**: a request carrying `x-preview: pr-418` to the baseline service is forwarded to the preview of that change, so a developer can test one preview through the real environment.
- **Lifecycle**: expiry (until closed, absolute hours, idle hours), destroy on closed/merged, grace period, extendable, hard maximum age.
- **Limits**: max concurrent, per author, daily budget; on limit: `reject`, `evict-oldest`, or `queue` (only for slots).
- **Grouping**: by pull request, branch, label prefix (`group:checkout`) or linked pull requests across repositories.
- **Jobs**: schedulers off/on, consumers `off | namespaced | shared`, webhooks `off | rewrite | keep`. A preview must never steal a real job or fire a real webhook.
- **Secrets**: `preview-scoped | inherit-baseline | none`; for forks `no-secrets | deny`.
- **Notify**: pull request comment, status check, include the wiring table.

## 3. What a service allows (`PreviewProvides`)

- `peer`: another preview may use *my preview* of the same change.
- `own`: another preview may get *its own copy* of me (database clone, own queue…).
- `shared`: per environment **kind** (production / staging / development), which accesses previews may use: `read-only`, `read-write`, `namespaced`. Production is empty by default: a preview cannot reach production unless the dependency says so.
- `namespaceBy`: how a shared instance is partitioned: `schema | prefix | topic | bucket | tenant | database`.

Requests that ask for more than allowed are **degraded**, not silently granted: read-write → namespaced → read-only, with the reason recorded and the wiring marked `degraded`. If nothing is allowed the wiring is `denied` and the deployment is reported as unable to reach it.

## 4. Resolutions

| Kind | Result | Notes |
| --- | --- | --- |
| `baseline` | The dependency's instance in the baseline environment | Access and namespace requested, then degraded to what is allowed. |
| `environment` | The instance in a named environment | Same check, so "dev" or "prod" is possible only where allowed. |
| `peer` | The dependency's preview for the same change group | Optional `fallback` resolution when there is none, or the dependency refuses. |
| `own` | A fresh copy for this preview | Data strategy: `clone` (copy-on-write option, anonymise, size cap), `snapshot`, `seed`, `empty`, `branch` (database branching); `migrate` to run migrations. |
| `stub` | A stand-in (mail catcher, fake payments, recorded API) | |
| `external` | A URL | Third-party sandbox. |
| `deny` | Nothing | The service starts without it, or is blocked until fixed. |

Fallback depth is capped at 4 to avoid loops. The reason on every wiring says which side said no ("no preview of api", "api has preview mode turned off", "does not let other previews use its preview", "payments does not run in staging-release", "does not let previews use it in production").

## 5. Conditions

One small language is used everywhere: always, all, any, not, and `match` on `event`, `branch`, `baseBranch`, `label`, `author`, `team`, `path`, `title`, `draft`, `fork`, `comment` with `is`, `is_not`, `in`, `glob`, `regex`, `contains`, `exists`. List fields (`label`, `path`, `team`) match when any item matches; `is_not` means none. Every condition renders back as a sentence ("a label is “migration”") for rule lists and for explanations, and has a validator (empty values, invalid patterns). A bad pattern evaluates to "no match" instead of throwing.

## 6. Everything that can happen to a preview

Creation and change
- Opened, updated (new commit), ready for review, labelled/unlabelled, comment command, manual start, scheduled start (nightly builds of a branch), API start.
- Stacked pull requests: a preview whose base branch is another change's branch may use that change's preview as its baseline (`peer` with the parent group); planned as a baseline rule on `baseBranch`.
- Linked changes across repositories share a group, so a front-end change and a back-end change preview together.
- Monorepo: only what the change touches runs; the rest passes through to the baseline.

Ending
- Closed, merged, expired (absolute or idle), evicted by a limit, destroyed by hand, cleaned because the baseline disappeared.
- Grace period so a reopened pull request does not rebuild.
- Sleeping after inactivity, woken on request; the slot is kept.

Moving (what the user asked for)
- **Repoint one dependency** of one deployment by hand → pinned wiring (`chosenBy: manual`).
- **Unpin** → the policy decides again.
- **Re-evaluate** → recompute every unpinned wiring from the current policies, reporting what changed (for example a peer that appeared later).
- **Bulk repoint by condition**: "every preview whose author is grace should use the fake cache"; a dry run lists the deployments that would move first.
- **Move baseline**: take a preview from staging to release; every unpinned wiring follows, pinned ones stay.
- **Extend** an expiry.

## 7. Guardrails (violations)

Raised per deployment, never silently:
- danger: a preview can **write** to production; secrets inherited from production.
- warning: a preview **reads** production; a clone of production data without anonymisation; a wiring to a preview that no longer exists; a dependency the preview cannot reach.

Policy-level checks (before anything runs): no trigger, no baseline, slots without slot names, label grouping without a prefix, expiry of zero hours, write access to production, dependencies with no rule.

Group templates (planned): a group can fix some fields (e.g. "never read-write to production", "forks never get secrets") as **enforced settings**, and the groups and services below can only tighten them. The preview policy is the "Releases" settings section: it is inherited down the tree like any other, and a service overrides only what it needs.

## 8. Presets

Every pull request · Only when asked (label or `/preview`) · Only what the change touches · Strict (approval, sign-in, anonymised copies, no fork secrets, nothing reaches production) · A few shared slots · Per target branch. A preset is a complete safe policy; the editor shows what differs from it.

## 9. Screens (front end)

- Service → Previews: lists the real preview deployments of that service (address, branch, release, state, expiry) with extend and destroy, and shows the effective policy inherited from the groups above, with the source of each value. The **simulator** takes a branch, PR number, labels and event (plus optional title, author and changed files), runs the pure planner against the real service/port/binding graph and the saved settings, and reports create/update/skip/denied per service with the trigger, lifecycle or limit rule that decided it. Nothing is created and no sample services are used.
- Group (today's project) → Previews: edits the group's policy (enabled, baseline, lifetime, address pattern, limit, protection, approval, shared access, secrets), the trigger rules (`previews.triggers`) and what other previews may use (`previews.provides`). Every control shows the effective value and whether it is set here or inherited from a group above; writes go through the tree's `setSetting`/`validateWrite`. The same tab lists the running previews and keeps the extend/destroy actions.
- Infrastructure graph: previews appear as **deployment nodes attached to their service instance**; edges show wiring to baseline instances, peer previews, own copies and stubs (red when they cross into production).

## 10. Backend requirements (still planned)

Entities: `preview_deployment`, `preview_group`, `preview_wiring` (with chosenBy/pinned), `preview_slot`, audit events for every repoint. Events from the Git provider (webhook → `PreviewEvent`), plus a planner that runs the same algorithm as `plan.ts`, a reconciler that applies deployments through the existing runtime, TTL cleanup (the existing `PreviewTtlCleanup` has a null `db` defect, see `docs/dashboard-backend-gaps.md`), namespaced consumer/scheduler support in the runtime, data-clone/anonymise jobs, header routing in the edge, and oRPC procedures: `previews.simulate`, `previews.list`, `previews.repoint`, `previews.unpin`, `previews.reevaluate`, `previews.repointWhere` (with `dryRun`), `previews.moveBaseline`, `previews.extend`, `previews.destroy`.

Policy and provides storage are no longer a backend gap: they are `previews.*` group settings, resolved down the tree. A service-level `PreviewPolicy` document is assembled from those settings by `apps/dashboard/src/domains/previews/from-tree.ts`; the planner and condition language are pure and live beside it.

## 11. Decisions worth knowing

- Safe by default: read-only baseline, no production, no-index, drafts excluded, secrets scoped, forks without secrets.
- The dependency has the last word; the consumer only asks.
- Manual choices outlive automation (pinned) until someone unpins.
- Every automated choice is explainable by one rule name or "default" or "fallback".
- Pass-through instead of duplicates keeps previews cheap; `watchPaths` empty with unknown changed paths means "touches everything".

## Previews and the tree of groups

Under the tree model (`deployer-model.html`) a preview is a **temporary instance** of one service,
cut from one of that service's environment instances (its baseline). It is not an environment, not a
group and not a tree node. What changes:

- **Where the policy lives.** The preview policy belongs to the group's "Releases" settings section
  and is resolved like any setting (nearest wins, enforced values cannot be loosened). A company sets
  guardrails on the root group; a team group and a service tighten them.
- **Baselines.** A baseline rule picks one of the environments **declared on the groups above the
  service**, by kind. Environments are a dimension, so a preview of `shop` cut from `shop@staging`
  is an instance of the same service.
- **Dependencies.** A preview reaches another service only inside the distance that service's port
  exposes (its group, or an ancestor's subtree); the existing degrade-or-deny rules then apply.
  Reaching across environments or across a boundary is a crossing and is flagged.
- **Access protection.** Previews sit behind sign-in by default (edge policy, planned).

Today's dashboard models one level of groups (projects), so the policy is per service and the
guardrails template above is the only inherited part; the rest is planned.
