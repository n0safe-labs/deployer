# 20 — Every mutation and its feedback

## 1. Scope & method

Counted in `apps/web/src` (tests excluded): **153 mutation definitions** — 152 in
`domains/*/hooks.ts`, 1 local in `settings/users/_components/pending-invitations-card.tsx:64`
(4 further hits in `domains/shared/helpers.ts` are JSDoc). **127 call sites** —
94 `mutateAsync`, 33 `.mutate` — in **67 files** (61 `.tsx`); 1 file (`pending-invitations-card.tsx`)
declares its own `useMutation` instead of a domain hook. Two server actions exist
(`actions/redirect.ts`, `components/signout/revalidateAll.action.ts`) and neither writes.
13 direct `authClient.*` writes live outside this lens and are counted in table B, auth row.

| Measure | Count |
|---|---|
| Domains declaring an invalidation config | 15 of 29 |
| Write hooks with **no** invalidation (docker 8, github-apps 5, analytics 4, roles 3, gitlab 2, approvals 2) | 24 |
| Optimistic writes (`onMutate`/`setQueryData` on a mutation) | **0** |
| Undo windows | **1** (`team-view.tsx:222-278`) |
| `toast.promise` / write queue / non-dismissible toast | 0 / 0 / 0 |
| Toast call strings (success / error / warning / info) | 258 (120 / 138 / 2 / 2) |
| Component files with a mutation gated by `isPending` or equivalent | 57 of 61 |
| Component files with zero success feedback | 10 |
| Component files with zero error path | 20 |

Method: read all 29 hook files, every file containing a `mutate` call, the
`withInvalidationOnSuccess` wrapper (`helpers.ts:1242-1283`), the Toaster config
(`app/layout.tsx:149-153`) and, for the five named suspicions, the API handler that
decides whether the claim is true.

## 2. Current state, element by element

### 2.1 How feedback is wired today

`useMutation(endpoint.mutationOptions({ onSuccess: enhanced.x.withInvalidationOnSuccess() }))`
awaits every invalidation *before* the mutation settles or any call-site toast runs
(`helpers.ts:1263-1282`). Pending therefore spans write + refetch; "Saving…" can mean
"refetching the 500-row list".

| Domain (hooks) | Invalidation | Success | Error | Pending |
|---|---|---|---|---|
| project (27) | every write | call-site toast | call-site toast | `FormSaveBar` / dialog button |
| dns-providers (13) | all writes except `checkState` | toast | toast or inline | per-dialog |
| admin (9), cluster (9) | every write | toast | toast | label swap |
| docker (9) | **none** (caller refetch) | toast | toast | hook `isPending` |
| service (8) | every write | toast/inline | toast/inline | label swap |
| github-apps (8), gitlab (2) | **none** | toast | inline (dialogs) | label swap |
| deployment (7), domain (7) | every write (trigger → `list` only) | toast | toast | shared `actionPending` |
| reachability (7) | probes only | toast | toast/inline | local `busy` |
| fleet (6), user (5), mesh (5), managed-web (5) | every write | toast | toast | label swap |
| notifications (4), push (3), roles (3), attention (3) | all but **roles** | toast | toast | global `isPending` |
| approvals (2), audit (1), secrets (2), setup (2) | approvals/audit/secrets **none** | toast | toast/inline | label swap |
| account (0), webhooks (0), bff/role/github-schema (0) | writes live in project/user hooks | — | — | — |

### 2.2 Every call-site cluster

| Surface | Writes | Pending | Success | Error | Invalidates | Wrong after resolve? |
|---|---|---|---|---|---|---|
| Projects list: create, archive, delete | 3 | button | toast | toast | list + detail | no |
| Create-service wizard (create → domains → deploy) | 3 chained (`CreateService.flow.ts:64,74,129`) | `creating` | **2 toasts** | toast, then **closes** | project/service/list | **yes** — see MF-01 |
| Environments CRUD + clone (`environments-view.tsx:141-241`) | 5 | button | toast | toast | envs list | no |
| Environment editor autosave | 1 | save bar | toast | inline | env detail | no |
| Variable templates | 3 | button | toast | toast | project config | no |
| Service config ×4 (`general/network/provider/environment`) | 8 | `FormSaveBar` label | toast (card) | inline section | own config | no |
| Project config sections (4 cards) | 4 | `saving` prop | toast | inline | own config | no |
| Service domains attach / remove | 2 | local `busy` | toast | toast | service domains | no |
| Service deploy / cancel / rollback (`service-actions.tsx:108-176`) | 3 | label swap | toast ("queued") | toast | `deployment.list` | mild — old row until refetch |
| Deployments list + run panel (retry/cancel/rollback/deploy again) | 4 | shared `actionPending` | toast | toast | `list`, `findById` (cancel/retry) | no |
| Node lifecycle drain/pause/promote/remove | 6 | `Working…` | toast | toast | nodes list, master | no |
| Node join tokens issue/revoke | 2 | label swap | toast | toast | `listJoinTokens` | no |
| Node labels / capacity ceiling | 2 | label swap | toast | toast | nodes list | no |
| Project members add / change role / remove | 3 | label swap | toast + **Undo** | toast | members, project | no |
| Project contracts save | 1 | local `saving` | toast | toast | project | no |
| GitHub app add (manual / PAT / manifest) | 3 | label swap | toast | inline | **none** | **yes** — list stale |
| GitHub remove, GitLab add/remove | 3 | button | toast | inline | **none** | **yes** — list stale |
| GitHub OAuth callbacks (×2) | 2 | page copy | none | page copy | **none** | on mount, no refetch |
| Cloudflare account add / configure / remove / test / verify | 5 | label + `verifying` | toast | inline + toast | list (`test` refetches) | no |
| Cloudflare records / tunnels | 6 | per-dialog | toast | toast | records/tunnels | no |
| Notification channels create / edit / delete / toggle / test | 5 | global `isPending` | toast | toast/inline | channels | no (test result is local-only) |
| Inbox dismiss / snooze / seen; approvals decide / request | 5 | none on dismiss | toast | toast | attention / approvals | no |
| Audit CSV export | 1 | button | warning if truncated | toast | none | no |
| Analytics report generate / delete / download | 5 | label swap | toast ("started") | toast | via `onRetry` prop | no |
| Secrets rotate / retire | 2 | label swap | toast with unreached nodes | toast | inventory | no |
| Docker container actions / files / terminal | 8 | `isPending` | toast | toast + inline notice | caller refetch | "completed" at API accept |
| Docker image prune | 1 | dialog `pending` | toast with bytes | inline in dialog | caller refetch | no |
| Webhook rules + secret | 3 | `pending` | toast | toast | project config | no |
| Account security (passkeys, 2FA, sessions, keys, export, delete self) | 13 `authClient` + 2 hooks | local `busy` | toast | toast | own queries | session revoke is silent (MF-09) |
| Setup trigger | 1 | wizard step | none — stream owns it | toast | setup state, node | no |
| Appliance `/manage/web-app` (origin, tunnel, restart) | 6 | label swap | toast | toast | own query | no |
| Push notifications test | 1 | label swap | toast | toast | subscriptions | no |

### 2.3 What the shape of the data says

- Feedback is **call-site-owned**: 153 hooks carry no default copy, so 61 files each
  re-derive pending, success and error wording. 10 files emit success silently, 20
  emit failure silently or only inline.
- `toast.success` and the refetch race: because invalidation is awaited inside
  `onSuccess`, a slow list delays both the toast and the end of pending. On
  `/deployments` the refetch is the wait the operator sees.
- One gesture, two toasts: `CreateService.flow.ts:94-98` + `:143-145`;
  `NodeNetworkConfig.tsx:121-132` (`info` "Verifying…" then `success`).
- No surface has an optimistic path, so nothing needs rollback — but nothing feels
  instant either: every switch, toggle and grid cell freezes until a round trip
  (`channel-grid.tsx:205` disables **all** switches while one cell saves).

## 3. Target specification — one mutation feedback contract

Every write declares, in one place, the five answers below. Call sites supply copy,
never wiring.

1. **Pending** — three visual states only: idle, pending, settled. The trigger keeps
   its width, shows a 150 ms-delayed spinner and a verb label (`Save changes` →
   `Saving…`), and sets `aria-busy` on its region. Pending ends when the **write**
   settles, not when the refetch does (`helpers.ts:1263` must fire-and-forget the
   invalidations). A row-level write disables that row, not the table.
2. **Success** — inline receipts for in-place saves (`Saved 12:04:11` on the block's
   hairline, cleared on next edit); one toast per gesture for actions that leave the
   surface (create, delete, deploy, connect). Never both. A toast that navigates
   names the destination.
3. **Error** — the failing control renders the message inline, at the field when the
   API names a field, at the block otherwise; the toast is a duplicate, never the only
   copy. Errors never close a dialog and never dismiss typed input.
4. **Toast budget** — one toast per user gesture (group key = surface + verb + target),
   2 s dedupe, 4 s dismiss, close button always, `info`→`success` pairs collapsed into
   one promise toast. Action toasts may exceed 4 s only to cover their own undo window.
5. **Undo window** — 8 s for reversible writes (role change, env var, secret revoke,
   domain detach, rule delete) using the existing model at `team-view.tsx:222-278`:
   toast carries `Undo`, the window is time-checked at click, the undo write reports
   its own result. Irreversible writes say so in the confirm, not in the toast.
6. **Invalidation rule** — the writer names its read keys; the toast does not wait for
   them; at most one refetch group per gesture; a write whose keys are undeclared fails
   the lint (see §5). Optimistic writes are allowed only for toggles with a documented
   rollback; today the answer is none.

## 4. Defect ledger

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| MF-01 | **Fake success (deploy)**: "Create & deploy" that cannot deploy returns `true`, so the wizard closes; only an error toast says nothing started | `CreateService.flow.ts:122-126`, `services-view.tsx:188-195` | Operator believes a deployment exists; the service page shows nothing running |
| MF-02 | **Deploy double toast**: "Service created with N domains" then "Deployment started" for one gesture | `CreateService.flow.ts:94-98,143-145` | Second toast replaces the only message naming the domain outcome |
| MF-03 | **Delivery test — no defect.** Result carries `delivered`, `statusCode`, `error`; the row says "not delivered / retest" and reload honestly forgets | `channel-grid.tsx:83-121`, `:306-371` | Proves the contract is achievable; recorded so the audit does not repeat the suspicion |
| MF-04 | **Fake success (DNS verify)**: `useVerifyProjectDomain` has no caller; the verifying components are orphan files | `domains/domain/hooks.ts:123-129`; `DomainVerificationSteps.tsx:29-47`; `ProjectDomainRow.tsx:36` (no importer) | A domain can never be verified from the UI |
| MF-05 | **Copy points at a deleted surface**: "Domains are added and verified in Project → Domains" — no such page exists | `steps/StepDomains.tsx:225-228` | The only instruction the wizard gives is a dead end; wave-3 §2.2 already moved this to `/projects/[id]/settings?section=domains` |
| MF-06 | **Fake success (provider connect)**: GitHub remove and GitLab add/remove toast success with no invalidation and no refetch; hooks declare none | `github/page.tsx:105-116`; `gitlab-view.tsx:76-108`; `domains/github-apps/hooks.ts:12-24`; `domains/gitlab/hooks.ts:12-16` | "connected / removed" while the list still shows the opposite |
| MF-07 | Same for GitHub manual/PAT connect dialogs — success toast, list never refreshes | `github-manual-dialog.tsx:72`; `github-pat-dialog.tsx:48` | New app appears only after a manual reload |
| MF-08 | **Success without invalidation**: role create/update toasts, then closes; the roles list is only refetched after *delete* | `role-dialog.tsx:150-165`; `roles/hooks.ts:31-39`; `roles-view.tsx:106` | New role absent from the matrix until reload |
| MF-09 | **Error swallowed**: session revoke has `onSuccess` only — no error copy, no field, no toast | `sessions-dialog.tsx:36-45` | A security action fails silently while the copy promises "signs that device out immediately" |
| MF-10 | **Mutations fired on mount**: two OAuth exchanges, guarded only by `isSuccess/isError`, no `isPending` | `github/callback/page.tsx:49-54`; `install-callback/page.tsx:53-58` | Dev StrictMode double-fire spends the one-time code; second call errors over a successful connect |
| MF-11 | **Mutations fired on mount (dead)**: `mutate` in an effect, re-run whenever the mutation identity changes | `ProjectDomainRow.tsx:51-57` | Would re-probe every domain on each render pass; file is orphaned |
| MF-12 | **"Verify" can be silent success**: provider re-check toasts only on rejection; success is a badge that may read the same | `integration-list.tsx:246-269` | Operator cannot tell "verified now" from "clicked, nothing happened" |
| MF-13 | **Global pending freezes a grid**: one channel-cell PATCH disables all 9×N switches | `channel-grid.tsx:202-211` | Bulk editing feels broken; two rapid edits queue invisibly |
| MF-14 | **No pending on inbox dismiss/snooze** and no row-level disable | `inbox-view.tsx:139-156` | Double-click files two decisions for one row |
| MF-15 | **Toast chain cannot be escaped**: dismissing one post-setup hint immediately raises the next; each owns 20 s | `post-setup-hints.tsx:34-143,184-203` | Four sequential 20 s toasts on first dashboard load |
| MF-16 | **Setup completion — no defect in the claim.** No success toast by design; the report re-runs server + browser probes and labels an unverified exit as unverified | `packages/ui/.../setup-wizard.tsx:194-201`; `SetupComplete.tsx:12-21,105-135` | Recorded as the reference for "completion is a check, not a message" |
| MF-17 | **Pending label coverage is partial**: 30 label swaps against 35 disable-only guards, and 4 mutation-driving files have no pending marker at all | `grep isPending` counts; `integration-list.tsx`, `ServiceDomainConfig.tsx`, `AddDomainEntryForm.tsx`, `project-contracts-card.tsx` use local busy state instead | A disabled button with unchanged text reads as "the click did nothing" |
| MF-18 | **Waiting is unbounded and unexplained**: invalidation is awaited serially before settle; no slow hint on writes | `helpers.ts:1263-1282` | On large lists `Saving…` lasts a full refetch with no "still working" signal |

## 5. New features & actions (not in wave 3)

| # | Capability | Surface | Data / API | Effort |
|---|---|---|---|---|
| 1 | **Mutation receipt** — inline `Saved 12:04:11 · Undo` on the block, replacing bodyless success toasts | forms, config cards, settings rows | none | S |
| 2 | **Gesture arbiter** — one toast per group key, 2 s dedupe, info→success collapse, `toast.promise` for chained steps | sonner wrapper | none | S |
| 3 | **Undo registry** — 8 s window for role/env-var/secret/domain/rule writes, one shared hook | any reversible write | soft-delete or compensating write | M |
| 4 | **Invalidation declaration test** — a write hook without keys fails CI, mirroring the state-contract test | `domains/**/invalidations.ts` | none | S |
| 5 | **Slow-write hint** — after 800 ms pending names the step ("waiting for the list to refresh") | pending controls | none | S |
| 6 | **Retry in the error line** — inline error carries Retry with the same input, idempotency key for creates | every failed write | idempotency key | M |

## 6. Acceptance criteria + cross-slice notes

1. Every write control shows a pending label within 150 ms and returns to idle when the
   write settles, not when the list refetches.
2. No gesture raises two toasts; a 2 s repeat of the same gesture raises none.
3. A failed write always renders inline at its control; the toast is redundant, and no
   dialog closes on failure (`MF-01`).
4. Connecting or removing a provider, role or GitHub app shows the change in the list
   without a reload (`MF-06..08`).
5. Every write hook declares its read keys; CI fails on one that does not.
6. The five reversible actions restore within 8 s and say so after the window.
7. No mutation fires during render or mount except the two OAuth exchanges, which
   guard on `isPending` and surface one result.

Cross-slice: **19** owns the confirm copy and typed names referenced from §3.5; **27**
owns the error copy deck that §3.3 reuses; **33** owns the bell/inbox dedupe that §3.4
must not double-notify; **12** owns the write queue that will change what "pending"
means offline; **16** owns the setup report quoted in MF-16; **05** owns the DNS page
whose absent verify control is MF-04/05.
