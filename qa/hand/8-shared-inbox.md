# Hand verification — Shared services and Inbox

Run: 2026-11-28, Chrome as `admin@admin.com` against `http://web.deployer.localhost`.
Method: clicked through the real UI; checked `/releases` and the JSON API for ground truth.

| id | verdict | evidence |
|---|---|---|
| SHARED-01 | PARTIAL (sample data) | `/shared` renders 6 rows with owner group, status mark, port chips, exposure, consumer counts, grant counts, search and a row-actions menu. Every row is seeded in memory (`shared-store.ts` seed); the page says "Preview. … sample data kept in this tab; the backend for global services is not built yet." `Share a service` is disabled until project groups load. |
| SHARED-02 | PARTIAL (sample data) | Clicking `shared-redis` sets `?open=shared-redis` and opens a detail sheet: description, status, owner group, backing, image, ports, the grant list with per-grant `Revoke`, the consumer list with `Disconnect`, `Stop sharing`, `Grant access`. Owner/consumer project names resolve to the real groups (`dbg-project-*`) once the effect binds the seed slots. The service itself is seeded. |
| SHARED-03 | PARTIAL (browser-local; lost on reload) | Created a project group `hv-shared-group`, then `Grant access` → ticked `hv-shared-group` → `Grant access`. The grant list went 2 → 3, the new grant row appeared with `Revoke access for hv-shared-group`, and the table's Grants column showed 3 — all without a reload. A full page load reseeds and the grant is gone (2 grants again, twice). |
| SHARED-04 | PARTIAL (browser-local; lost on reload) | Revoking the seeded `Non-production only` grant for `dbg-project-1795832461135` went through a confirm ("Its services that connect only because of this grant are disconnected at once"). After confirm the detail sheet showed 1 grant and "Who consumes it 0 — No service connects to it yet", and the table row changed from `1 in 1 project / 2` to `0 in 0 projects / 1`. So detach does exactly what it claims inside the session; a reload restores the seed. |
| SHARED-05 | PARTIAL (sample data, but coherent) | Consumers are visible in the table (`3 in 2 projects`, "Crossing environments" badge) and listed in the detail with project + environment, plus `Disconnect`. Revoking a grant removed its dependent consumer (1 → 0), so consumers are constrained by grants. The consumer rows themselves are seeded, not discovered from running services. |
| INBOX-01 | WORKS | While I was on the page the queue was genuinely empty ("Nothing needs you right now"). A failed release created at 10:13 then appeared: row `hv-release-api — last deployment failed`, `Blocking`, `Release`, detail `development · no error message reported`, "New" badge, `1–1 of 1`. It matches `/releases` (same service, `Failed`, 1m 30s). Bell label became `Inbox, 1 item needs you` with a `1` badge. Real derivation, not sample rows. |
| INBOX-02 | PARTIAL | `Open` navigates to `/releases` (the row's server `to`), not to the failing release, so the operator has to find it. On that release page `Retry release` exists — resolution is a redeploy, not an inbox action. The row's Actions menu offers only `Open`; `Snooze and dismiss are off: a blocking row stays until it is fixed` is disabled with that reason. Did not retry: the release belongs to another agent. |
| INBOX-03 | PARTIAL | `/inbox/incidents` renders list + filters (open/closed, blocking/needs action) and the honest empty state "No incidents in the last 30 days", with `Add a notification channel` as the hint — incidents open only when a channel pages. API `GET /api/inbox/incidents` returns `{items: [], total: 0}`. No declare/acknowledge/close control is reachable from the UI (nothing to open); an unknown id correctly 404s. Note: an unauthenticated call to the incident list answers `200` with `items: []` and `notChecked: []` instead of 401. |
| INBOX-04 | PARTIAL | The bell is a link showing the unresolved count and an aria label (`Inbox, 1 item needs you`); opening it does not mark anything read. `Mark all as seen` in the inbox did: the "New" badge disappeared and the row's `seenAt` became `2026-11-28T10:22:54.613Z` on the server; the bell still shows 1 because the release is still failing (correct: seen ≠ resolved). |

## What is actually good here

The shared-services domain model is the strongest part: grants and consumers are one graph, so
revoking a grant provably disconnects the consuming service (1 consumer → 0, "No service connects
to it yet"), revoke asks for confirmation and states the consequence, and the grant picker lists
134 real project groups. The screen is honest about being a preview instead of pretending, and
the optimistic/real project switching (`Sample project` → `dbg-project-*`) makes the sample read
like real data until you reload. The inbox is likewise real: its one row came from an actual
failed deployment and matched `/releases`, blocking rows are deliberately not dismissable with a
reason given, read-state is persisted per user server-side, and "not checked" is surfaced instead
of being rendered as empty. What is missing is persistence (shared services are per-tab memory,
so attach/detach cannot survive a reload) and a way to act on an incident.

## Environment note

Mid-run the tab's session was lost: a non-existent incident detail returned `401 UNAUTHORIZED`
and the client moved to `/signin?next=…`; after that `/api/api/auth/get-session` returned `null`
from the same cookie jar. The 404 is correct now (`GET /api/inbox/incidents/does-not-exist` →
404), so the 401 was very likely the session dying (other agents share this browser) rather than
the not-found path. The browser is now signed out and could not be restored from this session —
sign in again as `admin@admin.com` to continue.
