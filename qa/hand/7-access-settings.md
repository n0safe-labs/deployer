# Hand verification — Access and Settings

Run: 2026-11-28, real Chrome session signed in as `admin@admin.com`, `http://web.deployer.localhost`.
Every write was performed and then checked after a reload (or against the API). Objects created during
the run use the `hv-access-` prefix and were revoked/deleted afterwards.

Legend: **WORKS** — the operator workflow completed and the result persisted.
**PARTIAL** — works only in a limited way (sample data, browser-local, or a rule not enforced); the reason follows.
**BROKEN** — the workflow or its result is wrong.
**BLOCKED** — cannot be completed here (needs a second person, a passkey ceremony, or an external provider).

| id | verdict | evidence |
|---|---|---|
| ACCESS-01 | PARTIAL | List loads (`1–1 of 1`, admin row). Search by **name fails**: `GET /api/access/users?q=admin` → **400 "Invalid email address"** (the filter validates `email` with an email schema on an ilike OR). Only a full email works; `q=zzz-nope` also 400 and the table kept its stale rows until "Try again". |
| ACCESS-02 | BLOCKED | No second account exists (users list: 1). Role change is a critical action: UI disabled ("Confirm with a passkey"), server refuses without proof — `POST /api/access/roles` → 403 "a fresh passkey proof is required". No passkey is enrolled ("No passkeys yet"). |
| ACCESS-03 | BLOCKED | Same gate: suspend/reinstate is a critical action and is disabled without a fresh passkey proof; only the signed-in super admin exists, and banning it is out of bounds. |
| ACCESS-04 | WORKS | Invited `hv-access-invite@example.com` (role User) → dialog "Invitation created", one-time link shown, copy control. Public preview `GET /api/access/invitations/preview/<token>` returned 200 with email, role, `invitedBy: admin@admin.com`, expiry (72 h) without a session. Inviting a privileged role (viewer) correctly 403s on step-up. |
| ACCESS-05 | WORKS | Revoked the invitation from its row menu → confirm dialog → list shows **Revoked**; after reload still Revoked; API `status: "revoked"`, `revokedAt` set. |
| ACCESS-06 | WORKS | Roles table: 5 built-in roles with Rank and capability counts (Super Admin 80, Admin 42, Operator 25, Viewer 13, User 0) plus an 81-row capability × role matrix; "Filter capabilities" narrows it. Built-ins are correctly marked non-editable. |
| ACCESS-07 | BLOCKED | "New role" is disabled (step-up needed); direct `POST /api/access/roles` with a valid body returns **403 "a fresh passkey proof is required to manage roles"**. No passkey to satisfy it. |
| ACCESS-08 | PARTIAL | Key `hv-access-key` (ceiling **User**, "Can do: Nothing") was minted, shown once, listed with prefix + usage counter. **The ceiling is not enforced**: `Authorization: Bearer <key>` on `/api/access` (no cookie) returned `role: superAdmin` with all capabilities, and the same key successfully `POST /api/access/invitations` (user:create). Scopes are honestly labelled "not enforced yet", the role ceiling is not. |
| ACCESS-09 | WORKS | Revoked `hv-access-key` from the row menu → list became empty → `GET /api/access/keys` returned `items: []` and the same bearer token then returned 401. |
| ACCESS-10 | WORKS | Filters: exact `action=invite-created` → 2 rows and "That is every recorded event for these filters"; `action=nope` → 0; actor picker lists `admin@admin.com`; API actor-id filter works. Rows show the action, result (Done/Refused) and relative time. Cosmetic: the **Who** column renders the raw user id, not the email. |
| SETTINGS-01 | WORKS | Display name changed to `hv-access-admin` → "Save name" → after a hard reload the header and form showed the new value; restored to `admin@admin.com` (API profile confirmed both). |
| SETTINGS-02 | BLOCKED | Dialog requires the current password (with strength meter and "sign out other devices"). Wrong current password is refused with "Couldn't save Invalid password". Success path not exercised: it would change the shared admin credential other operators use. |
| SETTINGS-03 | WORKS | `/settings/company` is read-only by design and links to the root group's Settings tab, where saving works: set Tier → Standard, it showed "Set here" and persisted across a reload. (Tier left at Standard; no control to unset it.) |
| SETTINGS-04 | PARTIAL | Added `hv-access-registry` (`hv-access.example.com`) → appeared in the table and survived a reload. The page says it: "saved in this browser; there is no registry backend yet". |
| SETTINGS-05 | PARTIAL | "Test connection" on that fake host returned "hv-access.example.com accepted the credentials. · saved in this browser" — a local result, not a real registry call, so a wrong credential would also pass. |
| SETTINGS-06 | PARTIAL | There is no "add secret" on any `/settings/*` page — `/settings/secrets` only tracks the platform secret (read-only). The nearest Settings equivalent, company **Variables**, is plaintext: the value is returned by `POST /api/groups/tree` and even echoed in the save toast (`HV_ACCESS_PROBE=s3cr3t-value`). A real "keep it secret" toggle exists only on a service's Variables tab. |
| SETTINGS-07 | BLOCKED | "Rotate platform secret" needs a passkey proof; `POST /api/settings/secrets/rotate` fails closed with **424 "Step-up could not be checked right now, so this action was not allowed"**. No passkey enrolled, so no rotation could be exercised. |
| SETTINGS-08 | WORKS | Added channel `hv-access-channel` (Slack webhook) and ran "Test all channels": the platform made a **real** POST and reported "Test failed HTTP 404"; the per-row menu exposes Send test / Edit / View delivery log / Delete. Channel deleted afterwards. (The Alerts-page "Test" on a rule is a different, explicitly simulated path: "Test alert … simulated, nothing was delivered".) |
| SETTINGS-09 | PARTIAL | Event/route switches, digest and quiet hours all respond, but the page says the routing "is sample data and resets on reload" — toggling Email for "A deployment went live", reloading, and it was off again. |
| SETTINGS-10 | PARTIAL | `/settings/secrets` shows the platform secret state per node: `node-0c9 … State: None held`, API `status: "missing"`, `behind: 1`, no fingerprint/generation. Honest, but `/settings/node` (the "This node" page) does not show it at all, and the state itself is "missing" in this stack. |

## What is actually good here

The Access screen is unusually honest about its own limits. The step-up gate is real and enforced on the
server, not just hidden in the UI: role writes answer a typed 403 with a reason, invitation creation for a
privileged role costs a fresh proof, and secret rotation fails closed with 424 rather than proceeding. The
audit log records what the operator just did (including refused attempts), supports exact-action and
actor filtering, and distinguishes Done from Refused. Invitations are single-use links whose token is never
readable again, and revocation takes effect immediately and persists. The registries, notification and
alerts screens label their own preview status instead of pretending: "saved in this browser", "sample data
and resets on reload", "simulated, nothing was delivered". The alert-channel test is genuinely real — it
made an outbound call and reported the provider's 404. Capability counts and the 81-row permission matrix
make the role model legible, and the role editor is correctly locked for built-ins.

The one thing that is not honest is the API key: it displays a role ceiling ("User — Can do: Nothing")
while the key authenticates as the owner's full super-admin role and can create invitations. That is the
single most serious finding in this run and should be fixed before any key leaves the building.

## Re-verified — API key ceiling (2026-11-28)

A key minted with `role: "user"` by the superAdmin session used to authenticate as its owner:
`POST /api/access/invitations` answered 200. The session resolver now caps an API-key session to
the key's recorded `metadata.credentialRole` (new `cappedApiKeyRole` in `@deployer/auth/authz`,
wired in `SessionResolver.live`).

Evidence: same key → `403 actor lacks user:create`; `GET /api/access/users` → `403 this operation
requires platform administration`; the key's own `GET /api/access/keys` → 200.
