# 23 — Action & mutation system redesign

## Verdict

The console has no action layer. It has 123 `toast.success` calls across 69 files, six
confirmation components plus two inline typed-name dialogs, four feedback idioms
(`useNetworkAction`, per-view `try/catch`, `useContainerActions`, `use-streamed-invalidation`),
and mutations whose cache invalidation is optional, hand-maintained, or missing. The same
operation therefore behaves differently on two screens: the containers table confirms
`remove` but not `stop` (`docker/containers/_hooks/use-container-actions.ts:76-120`), the
detail modal offers Pause and Kill that the row menu does not (`06 D-18`), and the Cloudflare
"Turn off" deletes a tunnel with no dialog (`network/_components/public-edge-panel.tsx:104-118`,
`05 N-01`).

The design problem is not "too many modals". It is that **availability, permission,
confirmation, pending state, invalidation and success copy are authored per call site**, so
each can be wrong independently. The target is one action contract that a surface *renders*
rather than re-implements.

## Target design

**Job.** Make every mutation in the console a declared command with one owner for its
precondition, its permission, its friction, its pending state, its invalidation and its
outcome — so a wrong action is a compile or review error, not a runtime lie.

```
payments-api  ● Running · 3/3 · qa                     [Deploy to qa ▾]
                                   ┌──────────────────────────────────┐
                                   │ Deploy · Restart · Scale         │
                                   │ Rollback                         │
                                   │ Remove service…         danger   │
                                   │ Pause environment…      allowed  │
                                   └──────────────────────────────────┘

ConfirmDestructive (typed)                 Activity drawer (global sheet)
┌────────────────────────────────┐         ┌───────────────────────────────┐
│ Remove service?                │         │ Activity                 [×]  │
│ payments-api — 3 replicas,     │         │ ▸ Drain node-2   draining…    │
│ 2 domains, 41 deployments.     │         │ ▸ Deploy qa      building 2/3 │
│ This cannot be undone.         │         │ ▸ Prune images   1.2 GB freed │
│ Type payments-api: [________]  │         │ each row links to its detail  │
│            [Cancel] [Remove]   │         └───────────────────────────────┘
└────────────────────────────────┘
```

**Page inventory.** No new route. One new global surface: `ActivityDrawer`, opened from the
shell header or an action chip; selection is `?activity=<id>` (guardrail 4), shareable and
reload-safe.

**Component inventory.** Keep `projects/_components/ConfirmDialog.tsx` as the base of
`ConfirmDestructive`; `cluster/_components/confirm-node-change-dialog.tsx` contributes the
quorum-guard pattern (`_utils/node-change-guard.ts`) and the `blocked` button state.
Extract `lib/actions/{types,registry,use-action}.ts` and
`components/actions/{ConfirmDestructive,ActionMenu,PendingControl,ActivityDrawer}.tsx`.
Delete `docker/_components/docker-confirm-dialog.tsx`,
`nodes/_components/confirm-dialog.tsx`,
`projects/[projectId]/deployments/_components/confirm-dialog.tsx` (its "Keep it" label becomes
the `cancelLabel` default) and `network/_components/use-network-action.ts`.

## The action contract

```ts
// lib/actions/types.ts — one declaration per mutation, no surface logic.
export type Availability =
  | { kind: 'ready' }
  | { kind: 'blocked'; reason: string }       // precondition: paused env, quorum, no target
  | { kind: 'unavailable'; reason: string }   // no endpoint: renders disabled, never hidden

export interface ActionDef<In, Out, Ctx> {
  id: `${string}.${string}`                  // 'node.drain', 'container.remove'
  label: (ctx: Ctx) => string                // 'Deploy to qa', 'Drain node-2' — target in the verb
  confirm: 'none' | 'consequence' | 'typed'
  typedValue?: (ctx: Ctx) => string           // required when confirm === 'typed'
  stepUp?: 'password' | 'passkey'             // orthogonal re-auth, server-enforced
  permission: Permission | ((ctx: Ctx) => boolean)
  availability: (ctx: Ctx) => Availability
  run: (input: In) => Promise<Out>            // the ONLY mutation call in the app
  optimistic?: (input: In) => () => void      // returns rollback; default pessimistic
  invalidate: readonly QueryKey[]             // mandatory, may be []
  success: (out: Out, input: In) => { title: string; description?: string }
  undo?: (out: Out) => { label: string; run: () => Promise<void> } // only a real inverse
  error: (e: unknown) => string               // always surfaced, always specific
}
```

Invariants, each tied to a current failure:

1. `toast.success` exists only inside `useAction`'s `onSuccess`; a lint rule bans it elsewhere
   (`06 D-01/D-02/D-10`, `SUMMARY §4`).
2. `permission` false renders the control disabled with the reason via `aria-describedby`,
   never a 403 toast after the work (`08 S8-06`, `07 P03`).
3. `availability: 'unavailable'` is mandatory when no endpoint exists, so the UI states "not
   available yet" instead of inventing success (`06 D-01`, `05 N-07`).
4. Pessimistic by default; optimistic only where the list already holds the target state and a
   rollback exists (container start/stop, env pause/resume, node drain).
5. One `pending` key per action id, shared by every surface, so the row menu and the detail
   modal cannot both fire (`06 D-18`) and double-click is impossible.
6. The dialog stays open until a result is known and every failure is loud — today
   `users-view.tsx:165-178` silently swallows non-approval errors (`10 F-14`).
7. Undo requires an inverse endpoint; `team/team-view.tsx:195-251` (role change → API undo in
   a 10 s toast) is the reference, not a pattern to generalise to deletes.
8. Invalidation is declared per action and checked: `defineInvalidations` gains a `satisfies`
   map plus a test that every `mutationOptions` endpoint has an entry or an explicit empty
   one. Today `approvals/decide` (`domains/approvals/hooks.ts:31-33`) and
   `docker.containers.actions.run` (`domains/docker/hooks.ts:1332-1334`) have none.

## ConfirmDestructive API and level mapping

```tsx
<ConfirmDestructive open onOpenChange
  level="consequence" | "typed" typedValue={...} stepUp={...}
  objectName title consequence confirmLabel cancelLabel="Cancel"
  pending onConfirm />
```

Focus starts on Cancel, the consequence is the `aria-describedby` text, typed input is
`aria-invalid`-checked, and the sheet is `dvh`-sized on mobile.

| Level | Meaning | Existing actions that map here |
|---|---|---|
| none | reversible, one-click, no data loss | container start/restart, deployment retry, approve approval, env pause/resume, member invite |
| consequence | names object + consequence, verb on the button | container stop/remove, deployment cancel (`service-actions.tsx:120-140`), rollback (`:142-166`), member remove (`team-view.tsx:261-301`), provider disconnect, node drain/pause/promote, DNS record delete, role delete (`roles-view.tsx:187-198` — currently none), 2FA disable (`security-cards.tsx:985-1010` — currently none) |
| typed | type the object name | project delete (`project-dialogs.tsx:149-214`), service delete (`services-view.tsx:600-645`), environment delete (`environments-view.tsx:365-375` — currently one click), platform secret retire (`settings/secrets/secrets-view.tsx:120-150`), node remove, public-lane teardown (`public-edge-panel.tsx:104-118`), account delete (reference: `components/account/danger-zone-card.tsx:29,92-126`, keep typed phrase + step-up) |

Orthogonal gates: `stepUp` on 2FA disable and account delete; role delete is `blocked` while
users hold it; deploy is `blocked` with no single environment (`08 S8-01`).

## Destructive actions (deletions)

- **Create container** — builds a payload, closes, toasts success
  (`docker/_components/create-container-modal/use-create-container-submit.ts:41-68`, toast at
  `containers/containers-view.tsx:387-396`). Delete the CTA; no endpoint exists
  (`domains/docker/endpoints.ts:1-36`).
- **Image pull/tag/push/export/remove** — `docker-image-detail-modal.tsx:185-190,333-344` and
  the synthetic 10→35→100 % progress (`use-pull-scan-flow.ts:237-241`). The images namespace
  is read-only (`domains/docker/endpoints.ts:37-49`); delete the entries, keep inspect + scan.
- **"Refreshing image inventory" success toast** — fires before the refetch resolves
  (`images/images-view.tsx:193-197`). Delete the toast, keep the spinner (`06 D-10`).
- **"Invitation sent"** — there is no mail transport (`team/team-view.tsx:158`,
  `InviteMemberDialog.tsx:161`). Delete the claim; show the copyable link
  (`settings/users/_components/invite-user-dialog.tsx:34-37`, `15 F-10`).
- **"Turn off" as a non-destructive option** — it sends `public: null` and tears down the
  tunnel and its DNS (`public-edge-panel.tsx:104-118`). Delete the second button; one "Tear
  down" at typed level. A real off state needs an API change (below).
- **Four of six confirm components** — keep `projects/_components/ConfirmDialog.tsx` as the
  base and `containers-action-confirm.tsx`'s managed-container sentence as a consequence
  helper; delete the deployments, Docker and nodes dialogs and the node-change dialog.
- **`use-network-action.ts`** (a local toast-first wrapper) and **`useScaleService`** (dead
  hook, zero consumers, `domains/deployment/hooks.ts:170-178`) — replace the first with
  `useAction`; wire the second rather than delete.

Risk: P0 removes capability the UI claimed; ship "not available yet" in the same change.

## New features & actions

| # | Action | Value | Surface | API | Effort |
|---|---|---|---|---|---|
| 1 | Node availability menu: drain / pause / activate | `availability` is displayed but no control can leave it (guardrail 3); `node:operate` promises exactly these | `/dashboard/nodes`, cluster nodes table | contracts exist (`packages/contracts/fleet/modules/cluster/index.ts:252-296`), not in `domains/cluster/endpoints.ts:9-30` | S |
| 2 | Promote / demote manager | quorum changes are the highest-risk node act; guard already built | same table, `confirm-node-change-dialog` reuse | contracts `:288-308`; add endpoints | S |
| 3 | Replica scale | "3/3" is read-only today; scale-to-zero is the safe stop | service header + deployments view | `deployment.scale` exists, hook exists and is unused | S |
| 4 | Prune images | the one honest way to free disk; today the UI only claims it | Docker → Images toolbar | contract `/images/prune` (`cluster/index.ts:400-412`), no web endpoint | S |
| 5 | Swarm service scale / remove | cluster page lists services with no controls | `/dashboard/cluster` fleet panel | contracts `:340-372` | M |
| 6 | Environment pause / resume | paused env blocks deploys with no exit (`07 P02`) | environments row + detail | `project.updateEnvironment` exists — no API work | S |
| 7 | Replace provider token | expired credential currently requires teardown (`05 N-10`) | provider configure dialog | **API needed**: create-or-update on the provider account; until then disabled with reason | M |
| 8 | Activity drawer for long-running runs | one place to watch drain/deploy/prune and reopen them by URL | shell header, all pages | read model over audit + existing streams; no new write API | L |

Deliberately not built: "retry failed step" (no step-level endpoint; only whole-run retry,
`deployments-view.tsx:201-210`).

## Long-running operations

Three tiers, by duration: **< 1 s** control-local pending only (`PendingControl`), the row is
the feedback; **1–30 s** a row chip (`Queued`, `Draining…`, `Pruning…`) from the mutation
state, replaced by terminal state from the existing streams (`deployment.stream`,
`cluster.streamNodes`, `docker.runtime.stream`) with one toast at the end; **> 30 s or
detached** an `ActivityDrawer` entry keyed by the returned id, addressed by `?activity=`.
No synthetic percentage anywhere (`06 D-02`).

## Implementation plan

1. **P0 — stop lying (1 day).** Delete the fake paths above; render `unavailable` on the Docker
   CTAs; no `toast.success` reachable without a mutation (grep + review).
2. **P1 — the contract (2–3 days).** `lib/actions/{types,registry,use-action}.ts` +
   `ConfirmDestructive` + `PendingControl` + `ActionMenu`; migrate container actions,
   deploy/cancel/rollback, project/service/environment delete, member role/remove, secret
   rotate/retire, 2FA disable, role delete. Delete five dialogs and `use-network-action.ts`;
   add the `no-toast-success-outside-lib/actions` lint rule.
3. **P1.5 — invalidation completeness.** `satisfies` check plus a test that every mutation
   endpoint has an entry; fix `approvals.decide`, `docker.containers.actions.run`,
   `reachability` and `network`.
4. **P2 — missing actions.** Node availability/promote (reuse the quorum guard), replica
   scale, image prune, environment pause, swarm service scale/remove; then the activity
   drawer (one sheet, stream-derived state, `?activity=`).
5. **P3 — step-up + typed.** Secret retire, 2FA disable, DNS record delete
   (create-then-delete, `05 N-03`), public-lane teardown (`05 N-01`).

## Acceptance criteria

1. `rg "toast.success" apps/web/src` matches only `lib/actions/`; every other mutation result
   is rendered by `useAction`.
2. Every action in the level table opens the same `ConfirmDestructive` at the documented
   level, with the object name in the body and on the button.
3. An endpoint-less action renders `aria-disabled` with a visible reason; no click produces a
   success toast (verified by removing a mocked endpoint in test).
4. Every mutation endpoint has an invalidation entry; the test fails when a new one is added
   without an entry.
5. Drain, pause, promote, scale, prune and env-pause are reachable and each leaves a pending
   chip that resolves from a stream.
6. The dialog traps focus on Cancel, associates the consequence via `aria-describedby`,
   blocks submit until a typed name matches, and stays open on failure.

## Open questions

1. Environment delete: `consequence` or `typed`? `15 F-09` asks the product; the contract
   needs one answer. Sibling: project/service delete are `typed`.
2. Does "public lane off" become a real state (`public: { enabled: false }`), or is teardown
   the only path? The UI cannot honestly offer both without it.
3. Do approval decisions need a typed reason for the audit trail?
4. Step-up for every `destructive` permission, or only account and 2FA (today: only account)?
5. Do long-running actions need server-side ids, or are audit + deployment ids enough?
