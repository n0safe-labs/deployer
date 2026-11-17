# New features & actions — catalogue and ranking

Every capability proposed by the 30 slices, consolidated and de-duplicated. The
test for inclusion is the same as the audit's: it must complete a job the product
claims, and it must have a real data source. Where an endpoint is missing, the
entry says so and the UI stays absent until it lands.

Effort: **S** ≤ 2 days · **M** 1–2 weeks · **L** > 2 weeks (UI only unless stated).
"API" means the capability cannot be honest without a contract change.

## Top 15 now — highest value ÷ effort

| # | Capability | Slice | Value | API | Effort |
|---|---|---|---|---|---|
| 1 | Node drain / pause / activate with consequence preview | 23, 33 | The state is displayed but no control can leave it; contracts exist unused | no (add web hooks) | S |
| 2 | Replica scale | 23, 40 | API shipped, hook exists unused; scale-to-zero is the safe stop | no | S |
| 3 | Environment pause / resume | 23, 38, 39 | A paused env blocks deploys with no exit | no | S |
| 4 | Deployment cancel / retry / rollback | 40, 42 | Primary incident actions exist but are buried; rollback has an S1 same-env bug to fix first | no | S |
| 5 | Copy-link invitations | 38, 45 | Replaces the false “Invitation sent”; the token flow exists | no | S |
| 6 | Password change + session revoke | 44 | A compromised credential cannot be rotated today | no | S |
| 7 | Delivery console | 46 | Push channels API exists and no UI wires it | no | S |
| 8 | Remove image + prune (with preview) | 37 | The only honest disk action; engine supports it | no | S |
| 9 | Verify provider now / reconnect | 36 | “Connected” becomes a live result, not a stored guess | no (DNS check exists) | S |
| 10 | Role templates + capability diff | 45 | Building a role from a template instead of 60 checkboxes | no | S |
| 11 | Column chooser / copy view / keyboard row nav | 22 | 12-column tables become usable; links reproduce the view | no | S |
| 12 | Server-filtered lists + paging | 28, 22 | Row 101 reachable; replaces “fetch 100, filter client-side” | no (filters exist) | M |
| 13 | One shell catalogue | 28 | −2 requests per first load, one project name | no | S |
| 14 | Focus mode + pins + recents + rail resize | 31 | Operators who live in logs buy width and time | no | S |
| 15 | Retry that preserves state + copy diagnostics | 50 | Keeps input/filters; support gets digest + route | no | S |

## Tier 1 — existing endpoints or client-only

| Capability | Slice | Notes | Effort |
|---|---|---|---|
| Promote / demote manager | 23, 34 | Quorum arithmetic already exists; guard only covers demotion | S |
| Quick deploy / retry from queue | 32 | Existing `deployment.trigger`/`retry` | S |
| Open service URL / copy connection info | 40 | Existing reads | S |
| Confirm levels + step-up for destructive actions | 23, 45 | One component; 6 dialogs → 1 | S |
| Status reason tooltip + tone legend | 24 | Evidence already computed | S |
| Missing-state controls (activate, renew, verify, resume, retry probe) | 24 | Exit for every displayed state | M |
| Form field presets + generated ids | 21 | Removes 144 unassociated labels | S |
| Sticky save bar + dirty guard | 21 | One commit point; stops lost work | M |
| `.env` paste/import + bulk delete | 21, 41 | Worst form in the app; dry-run counts | M |
| One error-code table for auth | 47 | Rate limit → banned → unverified → 2FA → credentials | S |
| Session/device management | 44 | Better Auth sessions exist | M |
| Passkey-first sign-in | 47 | `usePasskey` exists; fix RP ID/origin | S |
| Remember-this-device with stated lifetime | 47 | `rememberMe` exists | S |
| Device approval with scope explanation + normalised code | 49 | Existing device flow | S |
| Install identity strip + liveness in sign-in footer | 49 | Needs health `version` (API) and build vars | S |
| Setup resume + report | 48 | Draft + existing verification | M |
| Setup preflight | 48 | Extend existing checks (Docker, ports, WireGuard) | S/M |
| Role holder count / access review lens | 45 | Filters + count | M |
| Effective-access preview | 45 | Needs `GET /users/{id}/access`; platform-only until then | M |
| Chart range/compare/export | 43 | Client-side from existing series | S/M |
| Deploy/rollback markers on charts | 43 | Deployment list in range | M |
| One revalidation indicator | 28 | `useIsFetching` + `Freshness` | S |
| Optimistic toggles/rename/delete-with-undo | 28 | Existing invalidations | M |
| State gallery + copy diagnostics | 50 | Fixtures + error digest | S |
| Mobile quick-actions sheet | 27 | Action registry | S |
| Mobile approvals | 27 | Existing decide flow; mobile passkey | M |
| First-run lane chooser | 35 | Writes `updateIngress` | S |
| Exposure preview before apply | 35 | Client-side from provider descriptor | S |
| Port map (local) | 35 | From mesh doors + entry port | S |
| Quick actions sheet / ScopeBar (`?node=`) | 27, 31 | URL state | S/M |

## Tier 2 — small contract change

| Capability | Slice | API need | Effort |
|---|---|---|---|
| Deploy to a chosen environment | 40 | `deployment.trigger` accepts `environmentId` (today an enum) | M |
| Replace provider token | 36 | `POST /dns/providers/{id}/token`, GitLab app update; keep old on failure | M |
| Update DNS record | 36 | `PATCH …/records/{id}` with the real type; server rejects non-editable | M |
| Non-destructive lane off | 35, 23 | `enabled` + `serve | pause | resume`; teardown stays explicit | M |
| Attention queue (owner, age, snooze) | 32, 46 | `bff.attention` list/seen/snooze/dismiss | M |
| Operations inbox v2 | 46 | `bff.attention.list` + `approval.decide` at item level | M |
| Seen watermark + bell count | 46 | one row per user, one write | S |
| Server-side user search / role / status + total | 45 | user list + count contract | M |
| Deployment `serviceId` `in` filter | 22, 42 | list contract | S |
| Project transfer ownership | 38, 45 | `POST /projects/{id}/transfer` | M |
| Project archive/restore | 38 | `archivedAt` + default exclusion | M |
| Project resource summary | 38 | `_count` + latest deployment in list response | S |
| Member identity in one read | 38 | collaborator name/email/avatar; drop `user:list` dependency | S |
| Environment clone manifest / diff / promotion / inheritance map | 39 | clone `include` flags; env variables; diff is client-side | M |
| Deployment timeline / compare / commit link / redeploy source | 42 | timeline for node steps; source in trigger | M |
| Analytics groupBy + compare window | 43 | `getDeploymentMetrics` groupBy | M |
| Node labels | 33 | PATCH `labels` (currently read-only) | M |
| Hardware inventory (OS/kernel/engine) | 33 | engine read; vCPU/RAM already exist | S/M |
| Capacity forecast (static) | 33, 32 | ceiling − reserved − largest footprint; live forecast later | M |
| Node agent reconnect / inventory refresh | 33 | `POST /nodes/{id}/agent/restart`, `inventory/refresh` | M |
| Join token manager (list/revoke, scoped TTL) | 33 | `listJoinTokens`/`revokeJoinToken`; bulk join after | M |
| Setup claim token | 48 | installer-printed token; `/setup/*` 409 after done | M |
| Compose import / sample project / guided first deploy | 48 | parser exists; template contract exists; env seeding needed | M/L |
| API token lifecycle | 44 | list fields: scopes, last used, derived state | M |
| Self-scoped activity | 44 | audit by actor (no `audit:read`) | M |
| Bulk domain add / adopt record | 36 | `domain.addMany`; `listRecords?name=` + check | M |
| Certificate view | 35, 36 | typed `certificates` in ingress/domain TLS | L |
| Image update detection | 37 | registry manifest digest vs local | L |
| Task history / service rebalance | 34 | `cluster.taskHistory`, `cluster.rebalanceService` | L |
| Public health surface (status/version only) | 49 | `health.check` output split; indicators stay operator-only | M |
| Managed-web state split (anonymous vs admin) | 49 | admin-only reach points | S |
| High-contrast theme | 26 | client-only tokens | M |

## Tier 3 — new product capabilities

| Capability | Slice | Why it is worth building | Effort |
|---|---|---|---|
| Operator brief (deltas since last visit) | 32 | Turns the overview from a snapshot into a handover | M |
| Owned attention queue with fingerprint | 32, 46 | Decisions stop being a list you re-read | M |
| Alert rules + delivery | 32, 43, 46 | Only after an evaluator and `approval.expiring`/`admission.pending` events exist | L |
| Maintenance windows | 32 | Needs `bff.maintenanceWindows`; no fake calendar | M |
| Config diff vs running + history/rollback | 41 | Ends silent saves and makes rollbacks possible | L |
| Secret references (`${{secrets.X}}`) | 41 | Stops clear-text credentials in env vars | L |
| Environment override matrix | 41 | Per-env values with one default | L |
| Dependency graph editable + impact preview | 39 | API exists unused; completes the job | M |
| Compose import (engine create) | 37, 48 | Onboarding from an existing stack | L |
| Exec history + changed-files diff | 37 | Answers “who opened a shell / what did it write” | M |
| Chart alternatives + keyboard table cursor | 26 | Real accessibility for data surfaces | M |
| PWA install + offline read cache | 27, 50 | Incident reading in a tunnel; reads only, never mutations | M |
| Visual regression + contrast gate + token lint | 30, 26 | Prevents the whole audit from recurring | M |
| State gallery + component gallery | 30, 50 | One place to agree on “correct” | S |
| Accessibility preferences (motion/contrast/verbosity) | 26 | User-level, persisted like theme | S |

## Explicitly not proposed

- **SSO / SCIM** — no provider config, directory contract or tenant model.
- **Magic link** — needs a mail transport the product does not have.
- **Digest / escalation / notification rules** — need a scheduler and events that
  do not exist. Delivery lists only the four real event types.
- **Scheduled deploys / deployment calendar** — `scheduledAt` is dead-letter replay,
  not a future schedule.
- **Terminal / PTY** — no contract; the current shell is a command box.
- **Offline mutation queue** — an approval or rollback must fail loudly offline.
- **Remote topology map** — no positional data; a list is honest.
- **Saved organisation-wide views** — local pins/recents first; shared views need a
  preference store and ownership rules.
- **Mail delivery of invitations** — the copyable link is the delivery mechanism.

## Sequencing note

Tier 1 capabilities are the reward for P0/P1: most need no API and no route change,
so they can ship while the route cut is in review. Tier 2 waits for its named
contract. Tier 3 starts only after the primitives (forms, tables, actions, status,
states) land — otherwise it rebuilds the defects this audit exists to remove.
