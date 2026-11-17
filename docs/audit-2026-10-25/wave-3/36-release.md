# 36 — Release journey: change → deploy → verify → rollback

**Verdict.** A release is today assembled from five surfaces that never share an
identity: service Configuration (four routes), project Environments (rules and
variables), Configuration → Network (domains), the header deploy button, and
`/deployments`. Each handoff drops something the next step needs. The deploy
button fires with no confirmation and no returned run id, so the operator leaves
the page to find what they just started. The list they land on ignores its own
URL filters, never refreshes, and the run detail cannot answer "is it serving?".
The one verification helper written for exactly that question,
`stuck-after-success.ts`, has no importer. Domain verification exists in the API
and in two orphan components, with no page that mounts them. Environment "Health
gate / strategy / traffic policy" is read-only text the deploy pipeline never
reads. The journey works, but the operator carries its state in their head.

## 1. Modern direction

**One release is one object with a paper trail, not five screens.** The release
record owns its identity from the moment Deploy is pressed: source, target
environment, actor, run, evidence, verdict. Everything else links to it.

- **Layout.** A vertical release ledger: hairline spine, one row per fact
  (intent → target → run → proof → verdict), tabular timestamps right-aligned,
  no cards inside cards. The service Overview shows only the current release
  strip; the run detail is the full ledger.
- **Type and density.** Ledger rows use the data face at 13–14 px with 1.55 line
  height; commit and run ids in mono, 12 px, copyable. A release should fit one
  laptop viewport without scrolling to see "what shipped and does it answer".
- **Colour.** Green is reserved for *observed* evidence (container healthy, route
  answers). "Run success" is neutral-strong, never green — today the same green
  badge means "orchestrator finished", which is the bug that verification must
  not repeat. Amber marks unverified; red only for a failed run or a proven
  contradiction.
- **Motion.** The run status advances in place (one stream on the open record),
  never by navigation. No page-level spinner after Deploy; the Deploy control
  becomes the run chip.
- **Command.** ⌘K gains `Deploy <service> to <env>` and `Roll back <service> in
  <env>`; both open the same confirm as the button, neither executes directly.

Target flow, in one line each:

```
edit config      saved-vs-dirty is visible; Deploy warns if the buffer is dirty
choose target    env chip shows paused/approval/unsupported before the click
deploy           confirm names service · env · source · previous success
watch            header chip: Queued → Building → Deploying → Success/Failed
verify           ledger: run facts + serving evidence + what is NOT observed
roll back        same service, same environment, named commit; confirm shows both
```

## 2. Page organisation

No new top-level page. The release job is folded into three existing routes plus
one resurrected section; a fifth service tab would fragment the ledger again.

| Current | Target | Action / job |
|---|---|---|
| `/projects/[p]/services/[s]` Overview | Release cockpit: current release strip + "All releases" | keep; add the strip, delete the generic recent-runs card |
| `/projects/[p]/services/[s]/deployments` (nav link to `/deployments`) | `/deployments?project=&service=&env=&deploymentId=` | keep as a link, fix it to carry project, service **and env** (today it drops env and the target ignores `service`) |
| `/deployments` | Release ledger for the fleet; URL is the filter store | keep; honour `status`, `environment`, `project`, `service` from the URL, stop persisting filters in localStorage |
| `/deployments?deploymentId=` | One release record: header, timeline, evidence, logs, rollback history | keep; becomes the canonical verification page |
| `/projects/[p]/environments/[envId]` | Release policy that is actually enforced | edit: delete the unenforced rule facts now; re-add them when the pipeline reads them |
| `/projects/[p]/settings` | Add **Domains** section (add / verify / release) | new section on an existing route; uses the orphan domain components |
| service Configuration → Network | Attach an existing project domain to the service | keep; removes project-domain creation from a service page |
| service Logs | One source, environment-scoped | keep; delete the Events tab and add `?env=` |
| service Configuration → Environment | Service variables + enabled envs | keep; add "what this changes for the next release" note only if it can be derived |

**Environment in the URL is the release context.** One key (`env`) must survive
Overview → Logs → Deployments → back. Today the service tabs use `env`, the
deployment list uses `environment`, and the list reads neither.

## 3. Destructive actions

| Delete | Evidence | Why / prerequisite |
|---|---|---|
| Deploy without confirmation | `service-actions.tsx` `deploy()` mutates immediately; no dialog | Replace with a confirm naming target, source and previous success. Never a silent production default. |
| "Redeploy latest source" menu item | `service-actions.tsx` duplicates the primary Deploy | One deploy path; the menu keeps Cancel/Rollback. |
| Header rollback pair that ignores environment | `service-header.ts` `rollbackPair` filters success only; `scopedDeployments` is all runs when `env=all` | Cross-environment rollback is still reachable from the service header even though `_utils/rollback.ts` fixed the list path. Delete the header path until it calls the same helper. |
| Rollback dialog that hides the target | `service-actions.tsx` shows two run ids and an age, no env, no commit | Replace with env + commit + "replaces X with Y"; disable when no same-env target. |
| Environment rule claims (`healthGate`, `deploymentStrategy`, `trafficPolicy`, replica range) | `environment-view.tsx` renders them as facts; `EnvironmentFormDialog` edits only name/kind/description; `findEnvironmentById` returns no rules; no runtime read outside contracts | Fake verification policy is worse than none. Delete the block or label it "stored, not enforced" until the pipeline consumes it. |
| `service-events-tab.tsx` and the Output/Events switch | `logs-view.tsx` mounts both; the run timeline already owns events | One log source; verification reads the run record, not a second timeline. |
| Client-side 300-row container/deployment filter in Logs | `logs-view.tsx` filters by project/service locally, no env column | Replace with a server-scoped read and an environment filter; a missing replica must not read as "none". |
| `stuck-after-success.ts` as dead code | No importer anywhere in `apps/web` | Either mount it on the release record or delete it; do not leave the only honest verify logic unreachable. |
| Persisted deployment filters | `deployment-view-state.ts` + `usePersistedViewState`; `deployments-view.tsx` reads only `deploymentId` from the route | URL becomes the store (D8); keep columns/starred per user only. |

## 4. New features & actions

| # | Capability | Value | Surface | Data / API need | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Release diff** (source + saved-config fingerprint vs previous success) | Know what changed before you ship, and later explain a failure | Deploy confirm + release record | `sourceConfig` + `findById` (exists); config hash/snapshot on the deployment (new, persisted — plan snapshots are in-memory today) | M | trigger records a durable config fingerprint; source-only diff ships first |
| 2 | **Deploy confirm with target + source + dirty-config warning** | Removes the silent default and the "deployed the unsaved buffer" surprise | Header, ⌘K verb | Existing service, env links, dirty guard | S | — |
| 3 | **Run chip keyed by the returned id** (`View`, `Cancel`) | Stay in context; no hunt in the list | Header after trigger | `trigger` result + `findById`/`stream` | S | — |
| 4 | **Verification checklist on the release record** | A verdict, not a status: run facts, container health, route evidence, unseen facts | Run detail | Existing DTO (`healthCheckUrl`, `progress`, timestamps), containers, ingress, domain reads; mount `selectStuckAfterSuccess` | M | expose `healthCheckUrl` in the detail; correct wording for local-node-only replicas |
| 5 | **"Probe now" against the recorded health URL** | Turns a recorded URL into a real answer | Run detail checklist | New `deployment.probeHealth` (SSRF allowlist, timeout, store last result) | M | contract + API; until then the checklist says "recorded, not re-run" |
| 6 | **Promote a verified release to another environment** | Honest staged rollout without canary infra: verify staging, ship the same source to prod | Release record → `Promote to…` | `trigger` with `environmentId` + `source` (exists); redeploy-again must stop sending the legacy enum | M | custom-env trigger wiring; production approval path |
| 7 | **Same-environment rollback sheet** | Safe undo with a named target | Header + release record | `rollback` + `resolveRollbackTarget` (exists) | S | delete the header's env-blind path |
| 8 | **Live release state** | The list/record reflects reality while you look at it | Release record + list rows | `deployment.stream` (exists); 5 s poll only while a visible row is in flight | S | one stream per open record; freeze durations at terminal |

Deliberately not proposed: canary/percentage rollout, automatic rollback on health
failure, scheduled releases. Swarm update order is hardcoded `start-first`
(`swarm-runtime-runner.service.ts`), no canary controller exists, and env rules
are unread. Shipping those surfaces would be the fake-feature failure this audit
is fixing.

## 5. Implementation plan

1. **Stop the unsafe path (S).** Point the header rollback at
   `resolveRollbackTarget` with same-service + same-environment, render env/commit
   in the dialog, disable with a reason when none. Accept: with `?env=all` the
   header offers no rollback, or only a same-env pair.
2. **Deploy as a decision (S).** Confirm dialog in `service-actions.tsx`
   (service, env, source, previous success, dirty-buffer warning); disable for
   paused env using `canDeployToEnvironment`; capture the returned id in a header
   chip with View/Cancel. Accept: no request without confirm; the chip opens the
   exact run.
3. **URL is the release context (M).** Honour `project`, `service`, `status`,
   `environment` in `deployments-view.tsx`; accept `env` as the service-side
   alias; make `ServiceSectionNav` carry project + service + env. Accept: service
   → Deployments shows that service in that env; reload/back keep it.
4. **Mount the verification (M).** Add the checklist to
   `deployment-run-detail.tsx` using `selectStuckAfterSuccess`, replicas,
   `healthCheckUrl`, and domain state; state non-observations explicitly. Accept:
   a successful run with no serving replica reads "unverified", never green.
5. **Delete the fake policy (S).** Remove or relabel the env rule facts; delete
   the Events tab and the client-side log window. Accept: every visible release
   fact traces to an enforced field or carries "not enforced".
6. **Domains where the release can find them (M).** Mount `ProjectDomainRow` +
   `DomainVerificationSteps` under `/projects/[p]/settings`, wire
   `verifyProjectDomain`; keep service attach in Configuration → Network. Accept:
   add → verify → attach → release all reachable without the creation wizard.
7. **Diff and promote (M).** Ship source diff; persist a config fingerprint at
   trigger; add "Promote to…" on a verified record. Accept: promotion names the
   source it will reuse and refuses when none is reconstructable.

## 6. Acceptance criteria

1. Pressing Deploy always opens a confirm naming service, environment and source;
   a paused environment disables it with the reason, and no trigger is sent
   without that confirmation.
2. The trigger response's run id is visible immediately as a chip; View opens that
   id, not the newest run, and Cancel targets the same id.
3. `/deployments?project=X&service=Y&environment=qa` renders exactly those runs on
   first paint; clearing the parameters is the only way to widen the list.
4. A "success" run whose route has no serving replica is labelled unverified,
   not green, and the checklist lists what the console cannot observe.
5. Rollback is offered only for a same-service, same-environment, older success;
   the dialog names both environments and both commits.
6. Every release fact on screen maps to a persisted DTO field or a labelled
   non-observation; no environment rule is shown as enforced unless the deploy
   pipeline reads it.
7. A project domain can be added, verified and attached to a service without
   re-entering the creation wizard.

## Cross-slice notes

- **23/24:** the deploy confirm and dirty-config warning reuse the form contract;
  do not add a second save-bar.
- **25:** activation/upgrade paths are out of scope; only run detail and list
  filters are shared.
- **35/36:** domain ownership lands in project Settings; DNS zones stay platform.
- **42:** the missing URL filters are the same defect as D8, not a second one.
- **Operations:** a production deploy that needs approval remains an inbox flow;
  the release surface must link to it rather than hide the button silently.

No code changes in this slice.
