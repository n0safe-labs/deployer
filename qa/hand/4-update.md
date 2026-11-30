# Hand verification — Services: update and operate (UPDATE-01 … 25)

Run by hand in Chrome at http://web.deployer.localhost as admin@admin.com.
Project `hv-update` (`company/hv-update`, project `f47b0316-0883-4b2e-af56-9ce07db49f79`),
service `hv-update-api` / `hv-update-api-ren` (`8fffe02f-eae7-4a45-a565-d40a3055e49d`,
`nginx:alpine`). A replacement `hv-update-api` (`9d4939b3-92bc-4da9-b8c4-6639e59dfaca`)
was created for the Health case after the first service was deleted by UPDATE-23.
Every save was reloaded; persistence was cross-checked against
`POST /api/groups/tree` and `GET /api/services/<id>`.

| id | verdict | evidence |
|---|---|---|
| UPDATE-01 | WORKS | Rename → `hv-update-api-ren`, toast "Service saved". Cleared all localStorage, reloaded: heading and `/api/groups/tree` still say `hv-update-api-ren`. Server-side, not browser. |
| UPDATE-02 | WORKS | Edit service saved description "Hand verified service", port `8080`, health path `/healthz`. After reload the Edit sheet still shows `Hand verified service / 8080 / /healthz`; API row `port: 8080`. |
| UPDATE-03 | WORKS | Pause service → "Paused", "Nothing runs until you resume". Reload keeps Paused and shows Resume. |
| UPDATE-04 | WORKS | Resume service → back to "Not released yet" and Pause button. Reload keeps it running/resumed. |
| UPDATE-05 | WORKS | Created `hv-update-target` under `hv-update`; Move service changed the path to `company/hv-update/hv-update-target`; reload and API `groupId` both show the new group. Moved back successfully. |
| UPDATE-06 | PARTIAL | From a service page after a cold load, Deploy opens "Loading projects…" then an empty "Choose a group" / "Choose a project first"; group, service and environment are only preselected once the tree is already warm in memory. Deep-link/refresh loses the preselection. |
| UPDATE-07 | BROKEN | Start release from the service page never reaches `/releases/<id>`. The sheet sends a tree environment id; API returns `Environment '08f32b05-…' not found in this service's project`. Using the real project environment id (`86fd92d5-…`) returns 403 `No replica of identity is available`. |
| UPDATE-08 | BLOCKED | No repository-imported compose service in this project; producing an unreviewed compose change needs a new commit in a real compose repo, which I cannot create here. |
| UPDATE-09 | PARTIAL | Changed builder to Nixpacks → "Build settings saved". Reload returns to Dockerfile. Page itself says build settings are sample data; `service-config` store is in-memory. |
| UPDATE-10 | PARTIAL | Added `HV_ARG=42`, saved, then reload: argument gone. Same in-memory build mock as UPDATE-09. |
| UPDATE-11 | PARTIAL | Set start command `nginx -g 'daemon off;'`, saved "Runtime settings saved". Reload: field empty; runtime page is labelled sample data. |
| UPDATE-12 | PARTIAL | Set replicas 4 + placement `role=worker`, saved. Reload returns replicas to 3 and the seeded placement; sample data, not enforced. |
| UPDATE-13 | WORKS | Added `http-public` 8080, reach Public, reloaded. Port survives, including after deleting the project's topology localStorage key. `POST /api/groups/tree` has `ports: [{name:"http-public", number:8080, protocol:"http", exposure:{kind:"public"}}]`. |
| UPDATE-14 | PARTIAL | Added `HV_PLAIN=hello`; toast says "Variable added · preview only, resets on reload". Reload: variable gone (seed sample only). |
| UPDATE-15 | PARTIAL | Added `HV_API_KEY2`, toggled "Keep it secret" (Space), saved. Row shows `Secret` and `••••••••••••`; value absent from the DOM. However the same preview-only toast, and after reload the variable is gone. |
| UPDATE-16 | PARTIAL | Pasted a .env: preview said "2 variables found: 2 new", flagged line 4 `Missing "=" between key and value`, imported both with `Import 2 variables`. Both rows appear; after reload both are gone. |
| UPDATE-17 | PARTIAL | Health path is real (Edit service `/healthz` persisted). Check settings are not: interval 60 saved → reload 30, timeout/retries reset; Recent checks are sample data. |
| UPDATE-18 | BLOCKED | Service "Add address" is disabled until a verified domain. Added platform domain `hv-update.example.com`; it sits at **Failed** with a `_deployer-verify…` TXT record that needs publishing at a DNS provider. No DNS control here, so no verified domain and no address. |
| UPDATE-19 | BLOCKED | No address could be attached (UPDATE-18), so there was nothing to remove. The service page still reports "This service has no address yet". |
| UPDATE-20 | BROKEN | "Releases need approval" → confirm dialog → Apply change → switch checked. Reload: unchecked, and `POST /api/groups/tree` has **no** `releases.approvals` row for this service or its group (other groups do have theirs). The optimistic check is not written to the server. |
| UPDATE-21 | BLOCKED | No release-window control exists on an existing service's settings. "Release windows" only appears inside the create-service "Release rules" form, which cannot edit a service after creation. |
| UPDATE-22 | PARTIAL | Seeded hook exists; Rotate token → confirm → "Token rotated 0 seconds ago". Reload: "Token rotated: Never" and the old mask return. Hook CRUD is the in-memory `service-config` mock. |
| UPDATE-23 | WORKS | Typed the name and deleted `8fffe02f…`; toast "Service deleted", redirect to the group, tree API no longer returns the row, and the old URL renders "service with this id … deleted". No releases existed (07 failed), so the release cascade itself was not observed. |
| UPDATE-24 | BROKEN | Created `hv-update-consumer`, bound it to `hv-update-api` (`HV_UPDATE_API_REN_URL = http://…:8080`). `GET /api/services/8fffe02f…` still returns `impact.dependents: []`, and the Delete dialog goes straight to type-the-name confirmation with no "remove the dependency" refusal. The UI's binding is a tree edge; the delete guard reads `service_dependencies`. |
| UPDATE-25 | BLOCKED | No request interception or fault toggle is available in the real browser. The page does expose a `notChecked` list in the single `GET /api/services/<id>` response, but I could not make one upstream source fail without modifying the app. |

## What is actually good here

The core lifecycle is genuinely server-backed: rename, description, port, health path, pause,
resume, move-to-group and a published public port all survived a reload **and** a full
localStorage wipe, and the new values were visible in the API rows, not just the UI. That is
the right test, and those seven cases pass it. The published-port model is the best example:
adds `exposure` per port, persists it through `groups/apply`, and deleting the local topology
cache does not take the port with it. The UI also does several operator-friendly things well:
destructive delete requires typing the service name; every sample surface is labelled
"Preview"; the .env import previews before applying and explains the exact bad line; secret
variables are masked in the DOM with a reveal control; and move/rename/delete each show the
blast radius before committing.

The uneven half is persistence of everything below the service row. Build builder, build
arguments, start command, replicas/placement, variables (including secrets), .env imports,
check settings and deploy hooks are all in-memory mocks — the app even says "preview only,
resets on reload" for variables — and service-level settings (approval rules, domains) are
accepted with a confirmation but never written to `groups/apply`. Two flows are outright
broken: starting a release sends a group environment id to a project-environment resolver
(404; 403 even with the right id), and a consumer binding is invisible to the delete guard,
so a service another service calls can be deleted without objection. Update-06 is a race: the
deploy sheet captures empty `projectId`/`serviceId` before the tree loads, so a fresh deep
link opens blank even though in-app navigation later preselects correctly.

_Method note: the one-time localStorage clear used to prove UPDATE-01 also discarded cached
`deployer:topology` keys for other sessions on this origin. Server rows were unaffected; only
their browser-local build/runtime state was lost._
