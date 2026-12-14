# D05 integration — collaboration (dashboard lane)

What the primary must wire after the parallel backend lanes land. Every
snippet below is copied from a pattern inspected in this worktree; line
numbers were re-grepped at the time of writing and are marked `~` where a
neighbouring bundle may drift them. Nothing here was edited by the
dashboard lane: schema barrel, table ownership, contract barrels, app
modules, attention vocabularies, inbox queue, dashboard shell/nav, route
registry and i18n catalogue are all primary-owned. The §(g) owned writers
have since landed in code by the follow-up workers (status per kind in
§(g)); their module wiring remains primary-owned.

## What this lane shipped (no wiring needed)

- `apps/dashboard/src/domains/comments/client.ts` — domain-owned oRPC client
  over `@deployer/bff-contracts/modules/comments` (the saved-views/search
  precedent), so the domain compiles before the barrel lands.
- `apps/dashboard/src/domains/comments/endpoints.ts` — flat leaves
  `list/create/update/remove/history`.
- `apps/dashboard/src/domains/comments/invalidations.ts` — every write
  refreshes its thread; edits/deletes also refresh history. No polling.
- `apps/dashboard/src/domains/comments/hooks.ts` — `useComments`,
  `useCreateComment`, `useUpdateComment`, `useRemoveComment`,
  `useCommentHistory` (reads on open/focus/write-invalidation only).
- `apps/dashboard/src/domains/comments/models.ts` (+ `.spec.ts`) — pure
  helpers: mention-token insertion at a selection (`insertMentionToken`),
  the safe body tokenizer (`tokenizeCommentBody`, grammar-identical to the
  project contract's parser), `parseMentionIds`, author/excerpt labels, and
  the typed `comment_mention_unknown` extraction.
- `apps/dashboard/src/domains/comments/components/comment-panel.tsx` —
  `CommentPanel {projectId?, resourceKind, resourceId, title?, members?}`:
  thread list (DeferredLoading first load, PendingRegion refetch,
  StaleMarker on failed refetch, ReadError blocked region with retry),
  compose box with an optional member picker, inline edit for `canEdit`,
  "Edited · history" affordance (prior bodies, oldest first), delete for
  `canDelete` via `ConfirmDialog` naming the comment. Bodies render as
  React text with mention spans — never `dangerouslySetInnerHTML`, never
  markdown-as-HTML.
- `apps/dashboard/src/domains/activity/client.ts` + `endpoints.ts` — same
  domain-owned-client pattern over
  `@deployer/bff-contracts/modules/activity`; flat leaves
  `list/watchesList/watch/unwatch`. No `record` procedure reaches the
  browser.
- `apps/dashboard/src/domains/activity/invalidations.ts` — watch writes
  refresh the subscription list only.
- `apps/dashboard/src/domains/activity/hooks.ts` — `useActivityList`,
  `useWatches`, `useWatch`, `useUnwatch` (no interval anywhere).
- `apps/dashboard/src/domains/activity/models.ts` (+ `.spec.ts`) — pure
  helpers: kind vocabulary + labels (unknown kinds humanised, never
  dropped), actor labels (`System`/`You`/name/`Someone`), safe internal
  href, URL-filter → procedure-input mapping incl. bare-date window edges,
  watch-state derivation from the subscription list, and the typed
  `watch_not_visible` extraction.
- `apps/dashboard/src/domains/activity/components/activity-feed.tsx` —
  `ActivityFeed {projectId}`: URL state extends the shared list grammar
  (`listQueryParams` spread + `kind`/`actor`; `from`/`to`/`page` from the
  grammar, filter writes reset `page`), server `total` pager, honest
  empty vs filtered-empty states, stale rows kept on a failed refetch.
- `apps/dashboard/src/domains/activity/components/watch-button.tsx` —
  `WatchButton {projectId, resourceKind, resourceId, resourceLabel?}`:
  watched state from `watches.list`, immediate watch/unwatch, pending
  blocks re-click, typed refusal shown verbatim, "already-delivered items
  stay" copy on the watched state.
- `apps/dashboard/src/domains/activity/components/watches-list.tsx` —
  `WatchesList {projectId}`: the caller's subscriptions in one project,
  each with its own unwatch.
- `apps/dashboard/src/app/(app)/projects/[projectId]/page.tsx` (+
  `loading.tsx`, `error.tsx`, `route.info.ts`, and the segment
  `projects/route.info.ts`) — the project collaboration surface:
  PageFrame detail header (project name from `useProjectContext`, the
  existing tree read), `WatchButton(project)`, `ActivityFeed`,
  `WatchesList`, `CommentPanel(resourceKind 'project')`.
- Mounts (surgical insertions only): service detail page carries
  `WatchButton(service)` in the header actions and
  `CommentPanel(resourceKind 'service')` after the dev-session panel;
  release detail carries `CommentPanel(resourceKind 'release')` before the
  rollbacks panel. Incident comments have **no surface in this bundle**
  (inbox-owned; the BFF/project contracts already allow project-less
  incident threads).

Deviations from the brief's vocabulary, following the code (the console
contracts doc itself says the code wins):

- There is no `DecisionDialog` export in `@deployer/ui/dashboard`;
  `ConfirmDialog` is the implemented tier component, and is what the
  delete confirmation uses.
- There is no `useListQuery(schema)` accepting an extended schema; the
  house pattern is `useUrlState` over a `param.*` schema that spreads
  `listQueryParams`. The feed uses exactly that ("extend never fork").
- A failed region read uses `ReadError` (there is no `PageError`
  component); page-level failures keep the frame/header per §3.

## (a) Schema barrel — `packages/schema/src/global/project/index.ts`

Append verbatim:

```ts
export * from './resource-comment'
export * from './project-activity'
export * from './watch-subscription'
```

(The three modules exist: `resourceComments`/`resourceCommentMentions`/
`resourceCommentRevisions`, `projectActivityEvents`, `watchSubscriptions`.)

## (b) Table ownership — `packages/schema/src/ownership/table-ownership.ts`

In the project section (next to `project_collaborators: 'project',` ~L170):

```ts
    resource_comments: 'project',
    resource_comment_mentions: 'project',
    resource_comment_revisions: 'project',
    project_activity_events: 'project',
    watch_subscriptions: 'project',
```

## (c) Contract barrels

### Project tier — `packages/contracts/project/index.ts`

```ts
import { activityContract } from './modules/activity'
import { commentsContract } from './modules/comments'
```

```ts
export * from './modules/activity'
export * from './modules/comments'
```

In `ProjectServiceContractShape`:

```ts
comments: typeof commentsContract
activity: typeof activityContract
```

In the `projectServiceContract` router:

```ts
    comments: commentsContract,
    activity: activityContract,
```

### BFF — `packages/contracts/bff/index.ts`

```ts
import { bffActivityContract } from './modules/activity'
import { bffCommentsContract } from './modules/comments'
```

In `BffContractShape`:

```ts
comments: typeof bffCommentsContract
activity: typeof bffActivityContract
```

In the `bffContract` router:

```ts
    comments: bffCommentsContract,
    activity: bffActivityContract,
```

And in the `export *` block at the bottom of the file, so the row/input
types (`BffComment`, `BffActivityEvent`, …) ride the root barrel the way
neighbours' types do:

```ts
export * from './modules/comments'
export * from './modules/activity'
```

Mounting needs nothing else: `apps/api/tier/bff/src/orpc/app-contract.ts`
re-exports `bffContract` as `appContract`, and both BFF controllers
already `@Implement` their contracts
(`apps/api/tier/bff/src/modules/comments/controllers/comments.controller.ts`,
`.../activity/controllers/activity.controller.ts`). The dashboard domains
read their contracts through direct subpaths today (saved-views pattern);
after this wiring they may optionally switch to the central client —
replace in each domain's `client.ts` the `createORPCClient` block with
`import { orpc } from '@/lib/orpc'` and alias `commentsOrpc.list` →
`orpc.comments.list`, `activityOrpc.watches.watch` →
`orpc.activity.watches.watch`, etc. Not required for correctness.

## (d) App wiring

Project tier — `apps/api/tier/project/src/app.module.ts` (imports sit with
the other domain modules ~L26–33; the modules array ~L106–115):

```ts
import { ActivityDomainModule } from './modules/activity/activity.module'
import { CommentsDomainModule } from './modules/comments/comments.module'
```

```ts
        ActivityDomainModule,
        CommentsDomainModule,
```

BFF — `apps/api/tier/bff/src/bff.module.ts`:

```ts
import { BffActivityModule } from './modules/activity/activity.module'
import { BffCommentsModule } from './modules/comments/comments.module'
```

```ts
        BffActivityModule,
        BffCommentsModule,
```

`BffActivityModule` already registers the watch-delivery consumer as a
bootstrap provider (`watchDeliveryConsumerRegistration`, the inbox
precedent) — no extra consumer registration is needed at this call site.
`CommentsDomainModule` already imports `ActivityDomainModule` for the
recorder (its `comment_posted` stamp is live once both modules load).

## (e) Attention kind `watch`

Until these land, the BFF watch-delivery consumer casts (`'watch' as const`
with a documented note in
`apps/api/tier/bff/src/modules/activity/services/watch-delivery.consumer.ts`)
and its rows are written but cannot surface through the typed inbox enums.

1. `packages/schema/src/global/platform/attention-item.ts` (~L24 and ~L49):
   add `'watch'` to both `attentionItemKinds` and
   `attentionItemSourceTypes`.
2. `packages/contracts/bff/modules/inbox.ts` (~L61): add `'watch'` to
   `inboxAttentionKindSchema`. (`inboxAttentionSourceSchema` already
   contains `'attention'`; no source change needed there.)
3. `apps/api/tier/bff/src/modules/attention/attention-target.ts` (~L16):

```ts
const SOURCE_OF_KIND: Record<string, InboxAttentionSource> = {
    // …existing entries…
    watch: 'attention',
}
```

## (f) Inbox open-queue read for watch rows

`apps/api/tier/bff/src/modules/attention/attention-queue.ts`,
`selectAttentionRows` (~L119). Today it emits shared rows plus, for the
`dismissed` filter only, per-user override rows with no shared fingerprint.
Watch deliveries are per-user rows with no shared fingerprint
(`upsertUserRows` in the watch-delivery consumer — deliberately **not**
`upsertShared`, which would leak a personal watch to every operator), so
open watch rows never reach the open queue. After the shared loop, also
emit, for `filter.state === 'open'`, the per-user rows that have no shared
fingerprint, applying the existing per-row unseen/snoozed logic
(`matchesState` + `toQueueItem` with the row as its own override):

```ts
if (filter.state === 'open') {
    for (const row of input.userRows) {
        if (sharedFingerprints.has(row.fingerprint)) continue
        const item = toQueueItem(row, row, now)
        if (matchesFilter(item, filter)) items.push(item)
    }
}
```

(Composition details — e.g. whether a snoozed watch row should also appear
under the `snoozed` filter via its override — are the primary's call with
the inbox owner; the snippet above is the minimal open-queue surfacing.)

## (g) Owned-writer call sites (recorder)

Import at each owned service (project tier, Effect context):

```ts
import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'
```

Record inside the owning generator:

```ts
yield * (yield * ActivityRecorder).record({/* ProjectActivityRecordInput */})
```

All writers are **best-effort**: each warn-logs the kind + projectId on
recording failure and never fails the owning operation, and all of them
go through `ActivityRecorder` / `activity.record` only — there is no
second feed-insert path.

Anchors re-grepped in this worktree (paths corrected from the brief);
all rows below are test-proven in code:

| Kind                                         | Anchor                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Line                                | Status                                                  |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------- |
| `service_created`                            | `apps/api/tier/project/src/modules/service/services/service/service.service.ts`, `createService` after the `serviceCreated` emit, payload `{projectId: created.projectId, actorId: requesterId, actorKind: 'user', kind: 'service_created', resourceKind: 'service', resourceId: created.id, resourceLabel: created.name, href: \`/services/${created.id}\`}`                                                                                                                                                                                                                                                                                                                                                                             | stamp ~L1157                        | **LIVE-IN-CODE** — pending wiring §(g).1                |
| `service_deleted`                            | same file, `deleteService` cascade loop, one row per deleted service row                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ~L1649                              | **LIVE-IN-CODE** — pending wiring §(g).1                |
| `member_added`                               | `apps/api/tier/project/src/modules/project/services/project/project.service.ts`, `inviteCollaborator` after `events.emitEffect('projectCollaboratorInvited', …)`; payload `{kind: 'member_added', resourceKind: 'project', resourceId: projectId, href: \`/projects/${projectId}\`, projectId, actorKind: 'user', actorId: requesterId, detail: \`${targetUser.email} joined as ${role}\`, metadata: {userId: targetUser.id, role}}` — recorded only on the path where the atomic insert actually added the membership (already-member and duplicate/limit losers record nothing)                                                                                                                                                         | block ~L674–703                     | **LIVE-IN-CODE** — pending wiring §(g).2                |
| `config_applied`                             | `apps/api/tier/project/src/modules/config-repo/services/config-repo.service.ts`, `apply` after `write()` returns; one row per project with non-lock applied changes, taken from the write transaction's returned `result.projects` (real row ids, incl. freshly created projects); payload `{projectId, actorId: input.actor.userId, actorKind: 'user', kind: 'config_applied', resourceKind: 'project', resourceId: projectId, href: \`/projects/${projectId}\`, detail: \`Config applied from commit ${commit.slice(0, 12)}\`, metadata: {commit, planHash, revisionId}}`. The idempotent re-apply early return and `rollback`(which shares`write()`) record nothing                                                                    | write ~L459, stamp ~L482            | **LIVE-IN-CODE** — pending wiring §(g).3                |
| `deployment_started` / `deployment_finished` | **runtime tier**: `apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts` — locking pre-read + stamp helper `recordDeploymentLifecycleActivity`, called after commit from `updateStatus` **and** `persistBuildArtifacts` (deviation from the original anchor: the execution workflow lands building/deploying/success via `persistBuildArtifacts`). System actor via the new `ProjectActivityClient` (`activity/project-activity.client.ts`, signed claim, flat `POST /activity` body): `agentKind: 'system'`, **no `actorId`**; `projectId` resolved via the service row (the deployments table has no `projectId` column); `href: /releases/<deploymentId>`; terminal set = `TERMINAL_DEPLOYMENT_STATUSES` | helper ~L508, calls ~L2217 / ~L2703 | **LIVE** (runtime; needs no project-tier module wiring) |
| `release_created`                            | **runtime tier**: `apps/api/tier/runtime/src/modules/deployment/services/deployment-release-set/deployment-release-set.service.ts`, run creation; `href: /releases/sets/<releaseSetId>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ~L514–562                           | **LIVE** (runtime)                                      |

**Writers landed; project-tier rows record only once the wiring below
lands.** Until then the three project-tier writers warn-log and skip
(the feed legitimately lacks those rows — never fabricated), while the
runtime kinds and `comment_posted` record normally. Runtime-tier rows
are recorded with a system actor (the cross-tier door carries no user
session); user-attributed deployment facts belong to a future
impersonation decision, not a forged `actorId`.

### (g).1 `ServiceDomainModule` does not import `ActivityDomainModule` — PENDING PRIMARY

`ServiceDomainModule` (`…/service/service.module.ts`, imports ~L67–75)
does not import `ActivityDomainModule`, so `ActivityRecorder` is absent
from that module's Effect scope and the service writers degrade-warn
(the `serviceOption` pattern). One line each:

```ts
// apps/api/tier/project/src/modules/service/service.module.ts — with the other @/ imports (~L20)
import { ActivityDomainModule } from '@/modules/activity/activity.module'
```

```ts
// same file, imports array (after ConfigHistoryModule, ~L74)
        imports: [
            // …
            ConfigHistoryModule,
            ActivityDomainModule,
        ],
```

### (g).2 `ProjectDomainModule` scope lacks the recorder — PENDING PRIMARY

`ProjectDomainModule` (`…/project/project.module.ts`, imports ~L79–87)
does not import `ActivityDomainModule`, so `member_added`
warn-degrades in production until wired. A plain reverse import is
circular: `ActivityDomainModule` already imports
`ProjectDomainModule` (for `ProjectStore`/`ProjectDb`). Recommended
non-circular fix — make the activity module global (the tier precedent
is `DatabasePortModule`, already `createGlobalModule` in
`…/project/src/core/database/database.module.ts`; `EffectRuntime`
adds every global module's exports to each controller's scope):

```ts
// apps/api/tier/project/src/modules/activity/activity.module.ts L1 (was createModuleContext)
import { createGlobalModule, effectHostProvider } from '@deployer/nest-effect'
```

```ts
// same file, L23 — metadata and exports ([ActivityStore, ActivityRecorder, ActivityService]) unchanged
export class ActivityDomainModule extends createGlobalModule(
```

If the type audit still flags `ProjectController`, also declare the two
services on the owning module (`…/project/project.module.ts` ~L203–204,
currently `DatabasePort, ApprovalGuard`):

```ts
    DatabasePort,
    ApprovalGuard,
    ActivityRecorder,
    ActivityStore
) {}
```

Rejected alternatives: duplicating the recorder+store providers inside
`ProjectDomainModule` (two registrations of the one writer door) and a
Nest `forwardRef` cycle (the `createModuleContext` metadata typing is
not built for it). **Not done** — primary to land and re-run the audit.

### (g).3 `ConfigRepoModule` needs the activity import — PENDING PRIMARY

Non-circular (`ActivityDomainModule` imports only `DatabaseModule` +
`ProjectDomainModule`). In
`…/config-repo/config-repo.module.ts`:

```ts
// with the other @/ imports (~L5)
import { ActivityDomainModule } from '@/modules/activity/activity.module'
```

```ts
// imports array (after ConfigHistoryModule, ~L30)
        imports: [
            // …
            ConfigHistoryModule,
            ActivityDomainModule,
        ],
```

Also in the tree already (uncommitted, one line, outside the writer
owners' files): `deployment-cascade.policy.ts` had a stale import path
fixed by W3 — primary to keep/fold it into the integration commit.

## (h) Project-tier neighbour import breakage at HEAD

The real errors module is
`apps/api/tier/project/src/modules/project/domain/project/project.errors.ts`
(double `project`), but dozens of neighbour files import
`../project/domain/project.errors` (single) — e.g.
`modules/project-transfer/service.ts`, `modules/group/controllers/group.controller.ts`
— which does not resolve. This predates D05 (the brief counts 383 baseline
errors from it in the project tier) and breaks the tier's typecheck
independent of this bundle. D05 code uses the real double-`project` path
(`@/modules/project/domain/project/project.errors`). Primary: fix the
neighbour imports or shim the single-`project` path, then re-run the
project tier's check.

## (i) Dashboard: routes, nav, i18n

Route registration: the lane created
`apps/dashboard/src/app/(app)/projects/route.info.ts` (segment, no page)
and `apps/dashboard/src/app/(app)/projects/[projectId]/route.info.ts`
(params `projectId`; search keys `kind/actor/from/to/page` hand-declared).
The primary must regenerate the route registry (primary-owned,
`apps/dashboard/src/routes/index.ts`):

```sh
cd apps/dashboard && bun --bun scripts/run-declarative-routing.ts build
```

which produces the `ProjectsProjectId({ projectId })` builder. No page in
this lane imports that builder yet, so the app typechecks before and after.

Nav: there is deliberately **no static WORK entry** — the surface is
per-project, like a service detail, and no static href can name it. The
reachability snippet for the primary (on the groups project surface,
wherever a project row/link is rendered):

```tsx
import { ProjectsProjectId } from '@/routes'

;<AppLink
    href={ProjectsProjectId({ projectId })}
    className="text-primary font-medium hover:underline"
>
    Activity and comments
</AppLink>
```

i18n: neighbouring domains (inbox, saved-views, dev-sessions) hardcode
English literals; the literal-allowlist ratchet
(`apps/dashboard/src/i18n/messages/literal-allowlist.ts`, primary-owned)
absorbs residuals by regeneration. The primary should regenerate that
allowlist for the new files and shrink it by extraction later; no
catalogue keys were added by this lane, and no `nav.*`/`projects.*`
MessageKey exists yet for the snippet above (use the literal link text
until one is catalogued, or add:

```ts
// apps/dashboard/src/i18n/messages/en.ts (+ de.ts)
'nav.project.activity': 'Activity and comments',
```

with the matching nav-config entry — not added here because the shell is
primary-owned).

## (j) Tables, migrations, degraded paths

Migrations (already in the worktree, unrun):

- `20261214190000_0191_resource_comments` — `resource_comments`,
  `resource_comment_mentions`, `resource_comment_revisions`
- `20261214191000_0192_project_activity` — `project_activity_events`
- `20261214192000_0193_watch_subscriptions` — `watch_subscriptions`

Degraded paths, all rendered honestly (never fabricated):

- **Project-less incidents**: the BFF gates `list`/`create` only;
  `update`/`remove`/`history` are ungated pre-load by design (the row's
  own checks still apply server-side). No incident surface ships in this
  bundle, so the dashboard never exercises the project-less shape yet.
- **Unknown mentions**: a `@token` or explicit id that is not a project
  member is refused with the typed `comment_mention_unknown` carrying
  `mentionUserIds`; the panel keeps the draft and names every offender
  inline. There is no BFF member-list procedure yet (the
  `projectMembersViewSchema` exists in
  `packages/contracts/bff/modules/service-schemas.ts` but no procedure
  serves it), so `CommentPanel`'s `members` prop is optional and hosts
  currently degrade to free text. When the primary exposes a members read,
  pass `members={[{ userId, label }…]}` and the picker appears with no
  panel change.
- **Watch refusals**: `watch_not_visible` (403) shows its typed sentence
  naming the object; exposure is not leaked beyond that sentence.
- **Null display facts**: `actorName` null (system row, deleted account,
  unresolved profile) renders `System`/`Someone`, never an invented name;
  a watch's `resourceLabel` null renders its id; a feed row's
  `resourceLabel` null renders kind + id. Comment authors deleted from
  the platform render as "Former member".
- **Quiet hours** govern the push dispatcher only; they are not applied
  to in-app pull rows (watch deliveries already in the inbox).
- **Master notification preference off** skips watch delivery entirely
  (the consumer's existing rule) — the subscription still exists and the
  button still says "Watching".
- **History of a soft-deleted comment** answers 404; the dashboard only
  offers history on live rows (`editedAt !== null`), and a delete
  invalidates the history key.
- **Writers** (§g): every kind now has a writer in code (runtime kinds
  live; project-tier kinds live-in-code). Until the primary lands the
  §(g).1–3 module wiring, those project-tier writers warn-log and skip,
  so service/member/config kinds are legitimately absent from the feed
  — never fabricated rows.

## Validation (this lane)

- `bun check --no-script` in `apps/dashboard` — **pass**, 2,264 files, no
  errors. Scoped runs over the new dirs and both mount pages pass
  separately (1,529 files). The domain-owned subpath clients resolve
  without the barrel wiring, so no error in this lane is of the
  "unregistered namespace" class; the only errors seen during development
  were three body-only `call` unwrappings and the URL-union cast, all
  fixed and re-verified.
- `bunx vitest run src/domains/comments/models.spec.ts src/domains/activity/models.spec.ts`
  in `apps/dashboard` — **42 passed** (mention insertion at
  cursor/selection, tokenizer grammar and markup safety, unknown-mention
  extraction, filter→input mapping incl. window edges, watch-state
  derivation, refusal extraction).
- `grep -rn "refetchInterval|setInterval"` over the new dirs and the
  project route — **no matches**. `dangerouslySetInnerHTML` — none.
- `bun fmt` over every touched file — formatted; the only unrelated
  change is one pre-existing import line in the service page that the
  formatter normalised.
