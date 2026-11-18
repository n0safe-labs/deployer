# 28 — Settings

Paths are written without the `/dashboard` prefix; the wave-2 tree serves them under
`/dashboard/settings/**`. Slice 25 owns any prefix move, so every route keeps its
current prefix and gains no extra redirect hop.

## Verdict

Wave 2 did the hard part: one `useSettingsAreas()` now feeds the hub and the strip
(`_hooks/use-settings-areas.ts`, `settings-nav.tsx:19-32`), password exists
(`components/account/change-password-card.tsx`), sessions mark "This device"
(`security-cards.tsx:430-444`), API keys derive one state (`:521-530`), and the DB
URL is masked while editing (`node-config-form.tsx:181`).

What remains is that Settings is still a **card gallery with one page per job mixed
together**. `account/page.tsx:87-105` renders ten cards in declaration order, so
the three jobs behind them (identity, sign-in, credentials) are not visible as
structure. The hub is a 3-up grid whose third row duplicates the rail
(`settings-view.tsx:100-131`). And one catalogue entry is already a lie:
`maintenance` has no page, so its card sends the operator back to the hub
(`use-settings-areas.ts:127-135`), while its util and test outlive it.

Direction: **Settings is a control panel with an index, not a storefront.** Two
audiences, three account routes, one row per job, and the live fact on the row.

## Modern direction

Job: *find the setting, change it safely, know whether it took effect.*
- **Index first.** 200px sticky channel column (desktop) + 760–860px content
  column. The channel is a definition list: group label 11px uppercase
  `tracking-[0.14em]`, rows 36px, hairline between groups. `SectionNav`'s
  horizontal strip (`layout.tsx:15-19`) goes; a strip cannot show two audiences.
- **Rows carry one live fact**, right-aligned in the `data` role (Geist tnum 13px):
  `2FA on · 2 passkeys`, `3 devices · 2 keys`, `2 of 3 connected`, `restart
  pending`. A fact renders only from a read the page already makes; otherwise the
  row is silent. No invented counts (guardrail: no data without a source).
- **One lamp per page.** The account header states posture as badges
  (`2FA on`, `Passkey`, `Password set 12 Mar`); every card below is neutral.
  `SecurityPostureCard`'s full-width green panel is deleted.
- **Type and surface.** Section leads use `title` (Space Grotesk 15/600); values
  and timestamps use `data`/`mono`; form labels `body`. Cards are `Card` with a
  hairline, radius ×4 — no glass variant. Danger rows get a top hairline plus a
  `label` eyebrow, not a red panel.
- **Motion.** 120ms height/opacity on row expansion and the pending-restart
  banner; nothing animates on load. Reduced motion makes both instant.
- **Mobile.** Channel becomes a sticky button opening a sheet; hub rows become
  56px links; tables become cards (slice 10). Destructive controls are never
  inside a clipped table — `security-cards.tsx:417,690` uses `overflow-hidden`,
  so Revoke is the first thing cut off at 390px.

## Page organisation

```
Settings                                            [⌘K  search settings]
YOUR ACCOUNT
  Account           name, email, appearance, notifications, your data   ada@…
  Security          password, two-factor, passkeys, step-up, activity   2FA on · 2 passkeys
  Sessions & tokens devices, API keys, connected sign-ins               3 devices · 2 keys
THIS PLATFORM
  Access            people, invitations, roles                          128 accounts · 6 roles
  Node              configuration, database, restart                    restart pending
  Secrets           fingerprints, rotation, retirement                  2 nodes behind
  Integrations      code hosts and registry                             2 of 3 connected
LIVES ELSEWHERE (one-line links, not cards)
  Network · Fleet & capacity · Projects · Delivery
```

| Current | Target | Action |
|---|---|---|
| `/settings` | `/settings` | Keep; index rows + filter from one catalogue |
| `/settings/account` | same | Keep route; profile, preferences, export, delete only |
| — | `/settings/account/security` | **New**; password, 2FA, passkeys, step-up, activity |
| — | `/settings/account/sessions` | **New**; devices, API keys, connected sign-ins |
| `/settings/node` | same | Keep; label "Node configuration"; drop identity section |
| `/settings/secrets` | same | Keep; add hub row (already indexed) |
| `/settings/users` · `/settings/roles` | same | Keep; slice 29 owns content and tab shape |
| `/admin/providers/**` (code) | `/settings/integrations` | **Move**; keep OAuth callbacks |
| `/admin/providers/**` (DNS) | `/network/dns?tab=providers` | **Move** (slice 16); keep callbacks |
| `maintenance` catalogue entry | — | **Delete** |
| hub "Configured elsewhere" cards | one link row | **Merge** |

**Personal vs platform is the first rule, enforced by data, not copy.** Personal
areas carry `permission: null` and mutate only the session's own records. Platform
areas require a capability and are hidden — not disabled into a wall — for an
account that lacks it; the hub then shows only "Your account", with one muted line
saying platform settings exist and who to ask. No page mixes the two.

**Merges.** (1) Export, delete and preferences become rows/sections inside
Account, not four cards. (2) `view=review` becomes `?tab=review` on Access.
(3) Integrations is one page for external *accounts* (GitHub, GitLab, Docker Hub);
DNS credentials live beside the zones they affect, where they are diagnosed. The
third hub group becomes a six-link footer row.

## Destructive actions

| Remove | Evidence | Replacement | Risk / prerequisite |
|---|---|---|---|
| `maintenance` area + `_utils/maintenance.ts` + test | `use-settings-areas.ts:127-135`; no `settings/maintenance/` dir | Nothing; disk facts go to Engine, retention to service config | Card links to the hub today — delete entry and files together |
| Hub third group card grid + `SettingsCard` | `settings-view.tsx:100-131`; `_components/settings-card.tsx` | One "Lives elsewhere" link row; `SettingsRow` for the rest | Rebuild hub first |
| Node identity/address section | `node-view.tsx:49-54` | Read-only `nodeId` line + link to `/nodes/[nodeId]` | Slice 13 must expose identity first |
| `SecurityPostureCard`, `StepUpCard` as cards | `account/page.tsx:87,93` | Header badges + inline step-up row | Posture data already in session |
| `/admin/providers/**` pages | `apps/web/src/app/dashboard/admin/providers/**` | `/settings/integrations`, DNS tab | Callback URLs are registered externally — keep `api/**` routes |
| One-click device revoke; `use-is-admin.ts` | `security-cards.tsx:338-351`; `node-view.tsx:14` | `ConfirmDestructive` with device name; one capability gate | Custom-role sessions need the server capability set |

Friction follows consequence, one component: session revoke and API-key revoke ask
for a consequence sentence and no typed phrase (key revoke already does,
`security-cards.tsx:739`); 2FA disable asks for password/passkey; account delete
keeps phrase + step-up. Nothing else in Settings is irreversible.

## New features & actions

| # | Capability | User value | Surface | Data / API | Effort | Dep |
|---|---|---|---|---|---|---|
| 1 | **Settings search** | find "2fa", "rotate", "restart" without knowing the page | hub filter + ⌘K "Settings" kind | one catalogue with `synonyms` + anchors; client filter; no new endpoint | S | 11 palette |
| 2 | **Change password** (complete) | rotate a compromised credential; choose whether other devices survive | Account → Security | `authClient.changePassword`; add `revokeOtherSessions` toggle + inline success | S | — |
| 3 | **Device sessions** | revoke the right device, and see which one you are on | Account → Sessions | existing sessions list; add last-seen, rename, confirm | M | — |
| 4 | **API tokens** | CI credentials with a scope, an expiry you chose, and one derived state | Account → Sessions | api-key list fields; add scopes + expiry picker; copy-once alert exists | M | API key scopes |
| 5 | **Persisted vs running** | know whether a restart is pending and what it changes | Node configuration | `{ persisted, running, runningStartedAt }`; fallback banner + copyable host command | M | 13/33 |
| 6 | **Sign-in methods summary** | answer "can I be locked out?" in one glance | Account → Security header | session + passkeys + 2FA + last login method | S | — |
| 7 | **Recent account activity** | see your own sign-ins and credential changes without `audit:read` | Account → Security | audit read scoped to `actorId = session.user.id` | M | 27 |

1–4 and 6 ship with the split. 5 must not ship as a progress bar: until the
contract exists keep one **persistent** banner ("Saved 14:22 — still running the
09:10 configuration") plus the `docker restart` command; replacing the toast
(`use-node-config-form.ts:83-85`) is the whole point.

## Implementation plan

**P0 — one catalogue, no dead entries.** Move `useSettingsAreas` to
`settings/areas.ts`; add `sections: [{ id, label, synonyms }]`; drop `maintenance`.
Build `SettingsIndex` + `SettingsSidebar` from it, delete `SettingsCard` and the
third hub group, rebuild `settings-nav` as the sidebar. Check: hub, sidebar and the
rail render the same set; every entry has a route.

**P1 — account split.** Add `account/security/` and `account/sessions/` with
`route.info.ts`, run `dr:build`, move cards unchanged. Account keeps profile,
preferences, export, danger zone; posture and step-up become header/inline. Check:
no credential mutation remains on `/settings/account`.

**P2 — sessions and tokens.** Confirm revokes, add last-seen and rename, keep
"This device" disabled, use the shared scroll container. Add token scopes/expiry
over the existing derived state. Check: at 390px every row action is reachable.

**P3 — node truth.** Delete the identity section and editable `nodeId`; replace the
toast with a persistent banner and copyable host command. Check: after save and
reload the page still says the running values are older than the file.

**P4 — integrations.** Create `/settings/integrations` for code hosts and registry;
redirect `/admin/providers/code/**`; move DNS providers to the DNS tab (slice 16).
Check: GitHub connect/callback still works and the hub fact matches.

**P5 — search.** Feed the catalogue into the palette as one "Settings" group
(`command-palette.tsx:60-73` knows only nav, projects, services) and filter hub
rows locally. Check: "two factor", "rotate", "sign out everywhere", "docker
restart" each resolve.

## Acceptance criteria

1. Hub, settings sidebar and the rail render from one catalogue; a test asserts the
   three sets are equal for an admin and for a viewer, and every entry has a route.
2. `/settings/account` mutates no credential; password, 2FA and passkey changes
   live only under `/settings/account/security`.
3. The account header states password/2FA/passkey posture without a full-width
   status panel, and each badge has a text label (no hue-only state).
4. Current device cannot be revoked by pointer or keyboard; other revokes require a
   confirm naming the device; API keys still show exactly one state.
5. Node configuration shows persisted and running values, or a persistent
   "restart pending" banner with the host command — never a success toast alone.
6. `grep -rn "useIsPlatformAdmin" app/dashboard/settings` returns nothing, and a
   denied area names the missing capability rather than rendering an empty page.
7. At 390px the sidebar is a sheet, hub rows are full-width links, and every
   destructive action is reachable without horizontal scrolling.
8. Settings search returns the four probe queries from both the hub filter and ⌘K;
   no second search dialog is introduced.

## Cross-slice notes

- Slice 11 owns the rail's projection of this catalogue and deletes the duplicate
  settings items; slice 29 owns People/Roles content and tab shape.
- Slice 16 owns DNS providers beside zones; slice 28 only redirects the old pages.
- Slice 27 owns audit storage; feature 7 needs a self-scoped read, not a new table.