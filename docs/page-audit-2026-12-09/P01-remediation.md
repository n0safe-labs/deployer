# P01 remediation — Board, Platform health, activity chart

Bounded implementation of the verified P01 findings that do not collide with B01's
shell/nav/tenancy work. Branch `rewrite-v3`. **Nothing committed or staged.** Other
agents' concurrent edits remain untouched.

## Status

Implemented, validated, uncommitted. Four must-fix items landed; the two navigation
removals (`/infrastructure` merge, `/notifications` deletion) are explicitly deferred
because B01 owns `lib/nav.ts` and the shell.

## What changed

| Fix | Behaviour now | Regression test |
|---|---|---|
| Board approval rows | `NeedsYou.to` for an approval is `/inbox?approval=<encoded id>`; the payload carries `approvalId`; a legacy `/dashboard/operations…` href falls back to `/inbox`, never `/`. | `board-items.spec.ts` → "opens an approval row's decision sheet instead of the board root" (`to !== '/'`), plus encoding and malformed-id cases. `dashboard-routes.spec.ts` covers the operations mapping. |
| Platform-health optional sources | `PlatformServiceHealth.required` tells the client which services the verdict was computed from. Server verdict uses required services only, `unreachable` uses required reachability, and an empty required set is `degraded` (not vacuously healthy). Client keeps an optional service's real state but excludes it from counts and marks it "optional, not counted". | `platform-health.service.spec.ts` → all-required-down + node-agent-up is `unreachable`; node-agent is `required: false`. `platform-health.model.spec.ts` → optional down does not change counts or verdict. |
| Dead platform-health links | A service's internal probe address renders as `<code>` text (sr-only "Internal address"), never an `<a>`. Engine links to `/fleet` (fixes the 404), ingress to `/network/routes`, artifacts to `/releases`. Uncomposed sources appear in a "Not part of this roll-up" block. | Model spec asserts service `href === null` + `address === url`, engine `href === '/fleet'`, ingress `configured` and outside the verdict, and omissions for absent sources. |
| Board activity chart | `ActivityDay` is `{ day, total }` only. No per-day success/failure is derived from the window-wide rate. Bars are a neutral fill (count, not outcome). The rate is stated once: "Success rate over the 30-day window: N%". | New `insights/model.spec.ts` → a bucket with `successRate: 50` yields only `{ day, total: 3 }` and no `succeeded`/`failed`/`open`; window helper reads totals only. |

### Deliberate compatibility detail

`approvalIdOf` moved to `apps/api/tier/bff/src/modules/attention/approval-id.ts` and is
re-exported from `inbox/inbox-items.ts`, because the existing `inbox-items.spec.ts`
imports it from there. Behaviour is unchanged and that spec still passes.

## Files

Modified (11):

- `packages/contracts/bff/modules/board.ts` — `NeedsYou.approvalId: string | null`
- `packages/contracts/bff/modules/platform-health.ts` — `PlatformServiceHealth.required: boolean`
- `apps/api/tier/bff/src/modules/board/services/board.service.ts` — uses the pure mapper
- `apps/api/tier/bff/src/modules/dashboard-routes.ts` — `/dashboard/operations` → `/inbox`, query-bearing legacy hrefs
- `apps/api/tier/bff/src/modules/health/services/platform-health.service.ts` — required-only verdict, exported impl for the spec
- `apps/api/tier/bff/src/modules/inbox/inbox-items.ts` — imports the moved helper, re-exports it
- `apps/dashboard/src/domains/insights/model.ts` — totals-only `ActivityDay`, `windowSuccessRate`
- `apps/dashboard/src/domains/insights/components/release-activity-panel.tsx` — neutral total bars, one labelled window rate
- `apps/dashboard/src/domains/platform-metrics/platform-health.model.ts` — verdict/source model
- `apps/dashboard/src/domains/platform-metrics/platform-health.model.spec.ts` — 15 tests
- `apps/dashboard/src/app/(app)/platform-health/page.tsx` — three counts, text addresses, omissions, no external probe links

New (6):

- `apps/api/tier/bff/src/modules/attention/approval-id.ts`
- `apps/api/tier/bff/src/modules/board/board-items.ts`
- `apps/api/tier/bff/src/modules/board/board-items.spec.ts`
- `apps/api/tier/bff/src/modules/dashboard-routes.spec.ts`
- `apps/api/tier/bff/src/modules/health/services/platform-health.service.spec.ts`
- `apps/dashboard/src/domains/insights/model.spec.ts`

`packages/contracts/bff/dist/types` was rebuilt with `build:types` (gitignored generated
artifact) so both workspaces type-check against the new fields.

## Validation

Run sequentially, one command at a time.

| Command | Result |
|---|---|
| `apps/dashboard`: `bun --bun vitest run src/domains/insights/model.spec.ts src/domains/platform-metrics/platform-health.model.spec.ts` | 20/20 tests pass (JSON reporter: `success: true`) |
| `apps/dashboard`: `bun run type-check` | `✓ No type errors in 1,181 files [4.19s]` |
| `apps/dashboard`: `bun fmt --check <6 owned paths>` | All matched files use Prettier style |
| `apps/api/tier/bff`: `bun --bun vitest run board-items.spec.ts dashboard-routes.spec.ts platform-health.service.spec.ts inbox-items.spec.ts` | 17/17 tests pass (12 new + 5 existing inbox) |
| `apps/api/tier/bff`: `bun run type-check` | `✓ No type errors in 673 files [3.11s]` |
| `apps/api/tier/bff`: `bun fmt --check <9 owned paths>` | All matched files use Prettier style |
| `packages/contracts/bff`: `bun fmt --check modules/board.ts modules/platform-health.ts` | All matched files use Prettier style |

Not run: lint, repo-wide tests, turbo, the dev stack. Per the remediation constraints
(targeted tests/type-checks only) and the memory rule (one workspace at a time).

## Remaining IA items (deferred to after B01)

### 1. `/infrastructure` — merge into the group Graph tab

B01 owns `lib/nav.ts`; the page also needs backend reads before its findings are
trustworthy. Plan, in order:

1. Backend first: expose real service `active`/health and `envKind` (catalog health
   already exists at `packages/contracts/bff/modules/services.ts:888-922`) so the map
   stops rendering unread topology as "Stopped".
2. Mount `InfraFindingsPanel` beside `InfraCanvas` in
   `apps/dashboard/src/domains/tree/components/graph/group-graph.tsx:288`.
3. Remove the WORK item `apps/dashboard/src/lib/nav.ts:72-78` and the palette entry
   `:244-257` (B01).
4. Replace the page body with a server-component redirect to the root group graph,
   translating `?focus=`; repoint `components/graph-link.tsx:22` and
   `app/(app)/shared/page.tsx:217`.
5. Delete the Events tab/rail — `tree.ts` returns `events: []`; there is no node event
   feed.

### 2. `/notifications` — delete the alias

Delete `apps/dashboard/src/app/(app)/notifications/` (`page.tsx:1-6`, `loading.tsx`,
`error.tsx`). No inbound links exist. Optional: a `permanent: true` redirect in
`apps/dashboard/next.config.ts` for bookmarks. B01 owns the nav surface, so the route
removal waits.

### 3. Nav copy now slightly stale (B01)

`lib/nav.ts:169-170` still describes Platform health as "services, ingress, engine and
artifacts". The endpoint does not compose engine/artifacts; the page now names them as
omissions. Suggested: "The overall verdict: required services and ingress".

## Integration snippets

Board consumers need no change: the server-built `to` is already the approval route.

```tsx
// Available if a row should open the decision sheet without navigating:
<AppLink
    href={
        item.approvalId === null
            ? item.to
            : `/inbox?approval=${encodeURIComponent(item.approvalId)}`
    }
>
```

Platform-health rows carry their own rendering rules:

```ts
const { href, address, partOfVerdict, note } = row
// href !== null   → a dashboard route (AppLink)
// address !== null → the internal probe URL, rendered as text, never a link
// partOfVerdict    → only these rows feed subsystemCounts and the verdict tallies
// note             → "optional, not counted" | "configuration only" | "not in the verdict"
```

Chart consumers must use the single window rate, not a daily derivation:

```ts
const rate = windowSuccessRate(query.data?.totals) // number | null
// `activityDays()` returns daily totals only; it intentionally carries no split.
```

## Known remaining (outside the four must-fix items)

- The insights series buckets are still anchored at request time
  (`analytics.entity.ts` `bucketPlan`), so calendar-day totals are approximate. The chart
  no longer fabricates a split, but aligning buckets to UTC midnight remains a backend
  follow-up.
- Ingress is reported as "Configured", not probed; engine/artifacts remain uncomposed by
  the public roll-up. The page now says so rather than counting them as Unknown.
- SLO alert hrefs still point at `/platform-health` although SLO content lives on
  `/metrics` (`domains/platform-metrics/model.ts:39,43`).
- `/health/platform` is still registered twice (ORPC + plain probe controller).
- CLI `health` exit codes still disagree with the contract for unreachable (4 vs 5).
