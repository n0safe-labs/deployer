# 44 — Settings & account redesign

## Verdict

Settings is two products sharing a URL prefix: **your account** (every user, personal)
and **this platform** (admin, damaging, restart-bound). Today one flat tab strip
(`settings-nav.tsx:35-72`), one flat hub (`settings-view.tsx:75-111`) and one flat rail
(`navigation.ts:336-436`) each have different membership and a different gate
(`settings-nav.tsx:33-34`, `settings-view.tsx:81,96,104`, `navigation.ts:358,367,389,432`).
That produces F13: the hub claims "if you do not know where something is, start here"
and omits Secrets and Roles. Account is ten cards in no order with no password change
despite its metadata (`account/page.tsx:51-107`, `account/layout.tsx:7-10`, F2).

Three moves: **split by audience**, index both from one list, **one page per job** for
account, and **delete pages that only read other pages** — Maintenance and the node
identity block Nodes owns. Node config becomes a truthful "persisted vs running"
surface, not a toast saying "restart" with no control (`use-node-config-form.ts:83-85`).

## Target design

Job: *find the setting, change it safely, know whether it took effect.* Group headers
are the only hierarchy; hub, tab strip and rail read one array.

```
Settings
┌ Your account ───────────────────────────────────────────────┐
│ Account          profile, email, appearance, data, delete    │
│ Security         password, 2FA, passkeys, step-up, activity  │
│ Sessions & tokens devices, API keys, connected sign-ins      │
├ This platform ──────────────────────────────────────────────┤
│ Users & access   people, invitations, roles                  │
│ Integrations     code hosts, registries, DNS providers       │
│ Secrets          inventory and retirement                    │
│ Node config      this node's file, DB, restart state         │
│ Also: Network · Cluster · Capacity · Projects (plain links)  │
```

Desktop: hub is a two-column definition list, not a 3-up card grid; each row states
the area, its job and one live fact. Mobile: rows stack; no card grid.

### Account, split into three routes (tabs are routes)

```
Settings / Account                                  [2FA on] [Passkey]
  Profile   Security   Sessions & tokens
Profile
  Identity      Display name [Ada Lovelace] [Save changes]
                Email ada@example.com  [Request change] (current shown above)
  Preferences   Appearance System ▾     Browser notifications On/Off
  Your data     Download account JSON
  Delete account  Irreversible · typed phrase · passkey step-up
Security
  Sign-in methods   Password  Set · changed 12 Mar   [Change]
                    Two-factor On · 8 backup codes    [Manage]
                    Passkeys   2 registered           [Add]
                    Last sign-in passkey · 2 hours ago
  Your recent activity   14:02 Signed in (passkey) · 13:58 Changed API key
  Step-up: "Critical actions unlocked until 14:32" (inline row, not a card)
Sessions & tokens
  Devices    This device · Chrome/Linux · active   [current]
             Firefox/macOS · 3 days ago            [Sign out]
  API keys   ci-deploy · active · expires 12 Feb · last used 2h  [Revoke]
```

Password change lives in **Sign-in methods**, beside the identity it protects:
current/new/confirm plus optional "sign out other devices". `S`: Better Auth exposes it
through the client (`packages/auth/src/client/auth-client.ts:1-65`).

2FA gains a QR (or "Scan" / "Can't scan? copy this" split) beside the URI
(`security-cards.tsx:1052-1081`, F8), and a disable confirmation naming what is lost
(`security-cards.tsx:991-1010`, F9). Sessions gains "This device" from `session.id`,
disabled self-revoke, last-used and a naming confirm (F18). API-key state is one
derived value — `expired → revoked → disabled → active` — not `enabled` contradicting
`expiresAt` (`security-cards.tsx:646-666`).

### Node configuration

```
Settings / Node configuration
  Persisted 14:22 · Running 09:10   [Restart required]  Host command: …
┌ What the file says ──────────────────────────────────────────┐
│ Node ID n_7f3… (identity; not editable here)                 │
│ Strategy local   Region eu-west   Roles api,edge             │
│ Database ••••••••••  [Test connection]                       │
├ Edit ────────────────────────────────────────────────────────┤
│ Routing & roles   Database URL [password + reveal]           │
│                        [Discard]  [Save configuration]       │
└──────────────────────────────────────────────────────────────┘
Saved ≠ applied: the banner persists until running matches persisted.
```

Target contract: `getNodeConfig → { persisted, running, runningStartedAt }`. Until it
exists: a **persistent** banner ("Saved at 14:22 — still running the 09:10
configuration"), the exact host restart command with copy, and no restart button. A
disabled Stop with the reason is acceptable; a button that toasts success is not
(guardrail 2). Also `S`: DB URL becomes `type="password"` with the read-mode reveal
(`node-config-form.tsx:165-185` vs `node-config-card.tsx:191-202`, F7); `nodeId`
becomes read-only with a separate "Re-identify" flow; the identity/address block
(`node-view.tsx:49-54`) is deleted because Nodes owns those facts (33).

### Page inventory

| Current | Target | Action |
|---|---|---|
| `/settings` | `/settings` | Keep; rows from `useSettingsAreas()`, two groups |
| `/settings/account` | `/settings/account` | Keep route; profile + preferences + data + delete only |
| — | `/settings/account/security` | New (password, 2FA, passkeys, step-up, own activity) |
| — | `/settings/account/sessions` | New (devices, API keys, connected accounts) |
| `/settings/node` | `/settings/node` | Keep path, label "Node configuration"; delete identity section |
| `/settings/maintenance` | — | **Delete**; 308 → `/dashboard/docker` |
| `/settings/secrets` | `/settings/secrets` | Keep; add to hub |
| `/settings/roles` | `/settings/users?tab=roles` | Merge (45); until then index it |
| `/settings/audit`, `/settings/approvals` | `/dashboard/operations/*` | Move (46); index current routes until it ships |
| `/auth/me` | — | Delete as a second account surface (11-12); dependency 47 |

Mobile: account tabs scroll horizontally; device/key tables collapse to cards via
`DataTableShell` (22, fixes F11); no destructive control behind a clipped table.

Components: reuse `PageHeader`, `SectionNav`, `Card`, `StatusBadge`, `Alert`,
`ConfirmDestructive` (23), `DataTableShell` (22), `TextField`/`SecretInput` (21).
Extract `useSettingsAreas()` (`{ key, title, description, route, visible, reason }`)
and `SettingsAreaGate`. Delete `use-is-admin.ts`, `SecurityPostureCard` (becomes
rows), `StepUpCard` card (becomes an inline row), the per-page admin `Alert`s,
`AgentConnectionsCard` from account (kept in devtools), and the maintenance folder.

## Destructive actions

- **Delete `/settings/maintenance` and `_utils/maintenance.ts` (+ test).** The page can
  only read Docker usage and says so (`maintenance-view.tsx:146-151`); its one form
  writes `autoCleanupDays` and toasts that nothing reads it (`:165-225`); its retention
  table re-renders service configuration (`:314-411`), duplicating 41. Evidence: F3,
  F11, quick win 1, open q 4. **This supersedes F3 — the fix is deletion, not a badge.**
  Prerequisite: Docker overview (37) shows disk usage and owns prune; 39/41 own
  retention. Risk: one fewer place to compare disk; mitigated by the redirect.
- **Delete `ENFORCED_RETENTION_FIELDS` and `NOT_ENFORCED_LABEL`.** The file claims a
  sweep reads three fields (`_utils/maintenance.ts:28-37`, cites FEAT-050), but no
  source outside it and its test mentions the sweep. One truth survives: either the
  sweep exists and exposes `enforced` server-side, or every field is labelled "saved,
  not enforced" where edited. Do not keep both — that is exactly how F3 happened.
- **Delete the node identity/address section** (`node-view.tsx:49-54`) and the duplicate
  tiles it feeds (`node-config-card.tsx:110-225`: nodeId, strategy, region, zone,
  version, roles). Nodes (33) owns identity; config owns what the file says and whether
  it runs. Keep a link to the node detail.
- **Delete `/auth/me` as an account surface** (`auth/me/page.tsx:607` hardcodes "Not
  configured" beside a live `SecurityPostureCard` at `:803-811`, 11-12). 47 owns auth
  routes; until it lands remove the hardcoded row and link to the real security page.
  Also delete `AgentConnectionsCard` from account (only mounted there and in devtools).
- **Three gates become one.** `useIsPlatformAdmin()` (`use-is-admin.ts`,
  `node-view.tsx:25-38`, `maintenance-view.tsx:418-431`), `useCan('settings:manage')`
  (`settings-nav.tsx:33`) and rail `adminOnly` (`navigation.ts:358,367,389,432`) become
  `useSettingsAreas()` + one `SettingsAreaGate`. F10 is why: a custom role with
  server-granted capabilities gets `[]` from the static map while the API says yes. One
  resolver over the session's capability set fixes the class; the gate names the missing
  capability.
- **Friction follows consequence.** Session revoke, API-key revoke and 2FA disable move
  to `ConfirmDestructive` with a consequence sentence and no typed phrase; account
  delete keeps phrase + passkey (`danger-zone-card.tsx:29,92-126`). Policy retention is
  not a destructive act in settings — the sweep that deletes deployments needs its own
  confirmation when it runs (42/23).

## New features & actions

| # | Capability | User value | Surface | Data / API | Effort | Dep |
|---|---|---|---|---|---|---|
| 1 | **Change password** | Rotate a compromised credential (F2) | Account → Security | `authClient.changePassword` (present) | S | — |
| 2 | **Sign-in methods summary** | Know whether you can be locked out | Account → Security | session, passkeys, 2FA, last login method | S | — |
| 3 | **Session & device management** | Revoke the right device; protect this one (F18) | Account → Sessions | sessions list + `session.id` | M | — |
| 4 | **API token lifecycle** | One derived state, scopes, last used, confirm | Account → Sessions | api-key list fields | M | — |
| 5 | **Your recent activity** | Self-scoped audit without `audit:read` | Account → Security | audit by `actorId = session.user.id`; self-scoped endpoint | M | 46 |
| 6 | **Persisted vs running diff** | See what a restart would change | Node configuration | `{ persisted, running, runningStartedAt }` | M | 33 |
| 7 | **Restart-safe apply** | Test DB → save → restart → verify | Node configuration | new `mesh.restartNode` + apply status | L | 33 |

1–4 ship with the split. 6 needs a contract change; until then the page shows the
persistent banner and exact host command. 7 must not ship as a fake button.

## Implementation plan

- **P0 — one index, one gate.** Add `_components/settings-areas.ts` (area list +
  visibility from the session capability set); consume it in `settings-view.tsx`,
  `settings-nav.tsx`, `navigation.ts:327-436`; replace the page alerts with
  `SettingsAreaGate`. Done when Secrets and Roles appear in hub, strip and rail together.
- **P1 — account split.** Create `account/security/page.tsx`,
  `account/sessions/page.tsx` with `route.info.ts` (run `dr:build`); move cards; add the
  password card, sign-in methods rows, QR split, 2FA-disable confirm, "This device",
  derived key state, revoke confirms. Fix metadata (`account/layout.tsx:7-10`) and the
  email copy (`profile-form.tsx:211-223`, F15). Done when no profile card mutates a
  credential.
- **P2 — node truth.** Delete the identity section; read-only `nodeId`; `SecretInput`
  for the DB URL; replace the toast with the persistent banner. Done when a reload after
  save still says "not running".
- **P3 — deletion.** Remove the maintenance folder and add the redirect; move disk to
  Docker (37) and retention editing to 39/41; delete `use-is-admin.ts` and duplicate
  node tiles. Done when no settings surface says "Not enforced yet" and `retentionRows`
  has no consumer.
- **P4 — capability work.** Contract for `{ persisted, running }`; self-scoped audit;
  restart endpoint. UI ships only when the API does.

## Acceptance criteria

1. Hub, strip and rail render from `useSettingsAreas()`; a test asserts the three sets match.
2. No file under `app/dashboard/settings/**` calls `useIsPlatformAdmin`; denied pages name the capability.
3. Password can be changed; 2FA disable requires a confirm; the current session cannot be revoked.
4. Node config says "not running" after reload; no restart API ⇒ host command, no enabled button.
5. `/settings/maintenance` redirects; no field is labelled "Enforced" unless the server reports enforcement.
6. At 390 px, tabs scroll and each row's destructive control is reachable as a card.

## Open questions

- Is `nodeId` ever operator-editable, or read-only with a separate "Re-identify this
  node" flow that warns peers? (10-settings open q 3.)
- Does the retention sweep exist? Only `maintenance.ts` claims it. If real it must
  expose `enforced` and get UI where retention is edited; if not, delete the claim.
- Should personal settings live at `/settings/account` or top-level `/account`? The
  audience split argues for the latter; 25/31 own the route tree.
- Are admins required to hold a second factor? If yes, disable the 2FA "Turn off" for
  admin roles with a stated reason.
- Does the console resolve capabilities from the server for every session (F10), or
  only custom roles? The gate design assumes the former; 45 owns the answer.
