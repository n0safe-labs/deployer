# E09 — data surfaces: integration

Bundle E09: server-filtered paged lists, analytics group-by/compare/export, and
deploy/rollback markers on the release chart. This file is the primary's wiring
list plus the degraded paths this bundle accepts. Everything below was run in
worktree `/Users/mathis/.local/share/opencode/worktree/dwave` (branch `dwave`);
nothing here was committed by the bundle.

## Shared-file wiring required from the primary

**None.** E09 adds no table, no module registration, no contract-barrel export,
no nav entry and no route: it extends the existing deployment/releases surfaces.
The only cross-cutting items are:

1. Rebuild the built type surface after the contract edits (workspace-local, one
   at a time — never root `build:types`/turbo):

    ```sh
    (cd packages/contracts/runtime && bun --bun pkg-build --types)
    (cd packages/contracts/bff && bun --bun pkg-build --types)
    ```

2. Renumber/keep migration slot **0233** in the one monotonic E sequence
   (directory order must equal slot order):
   `packages/schema/migrations/global/20261218000000_0233_deployment_window_indexes/`.

3. `dist/types` in `packages/contracts/runtime` and `packages/contracts/bff` must
   be regenerated before the SDK snapshot/reference regeneration, because the
   procedures below are new leaves.

> Heads-up: commit `0ca9294d8` (the replica-scale commit) captured an in-progress
> version of `packages/contracts/runtime/modules/deployment/index.ts` that imports
> `./window` and routes `deploymentWindowContract`, while `window.ts` itself is
> still untracked in the worktree. That commit does not build on its own; the
> file must be added before the next build.

## Contract additions

### Runtime — `packages/contracts/runtime/modules/deployment/window.ts` (new)

`deploymentContract.windowSummary` → `GET /deployments/window-summary`.

- Input `deploymentWindowQuerySchema`: `from`, `to` (coerced dates),
  `groupBy: 'service'|'environment'|'status'|'day'` (default `status`),
  `serviceIds?: uuid[]` (**min 1** when present, max 200), `projectId?: uuid`,
  `markerLimit` (1–1000, default 300).
- Output `deploymentWindowSummarySchema`: `from`, `to`, `groupBy`,
  `breakdown[{ key, deployments, rollbacks }]`, `events[{ id, kind:
'deploy'|'rollback', at, outcome, deploymentId, serviceId, environment }]`,
  `eventsTruncated`.
- Attribution: deployments by their own service/environment/status and their own
  UTC day; rollbacks through the deployment they reverted for
  service/environment/status and by their **own** UTC day. Exact counts are SQL
  `GROUP BY`; markers are `ORDER BY … LIMIT` in SQL. Neither recomputes the
  series identity owns.
- Access: `requireAuth()` + exactly one `accessDeferred(...)`; the controller
  calls `DeploymentService.assertReadAccess({ projectId, serviceIds }, …)` for
  every caller except the `viewer` role, which is the read-only platform role
  whose `platform-read` bundle already holds identity's `analytics:read` — the
  series this lane annotates. Without that allowance the marker lane would 403 for
  the one role that can already read the bars. `serviceIds: []` is rejected by
  the schema because the read would otherwise widen to every service while
  `assertReadAccess` treats an empty scope as resolved.

### BFF — `packages/contracts/bff/modules/releases.ts` (extended in place)

- `releases.insights` input gains `groupBy: 'service'|'project'|'environment'|'status'|'day'`
  (default `service`); output replaces `byService` with
  `grouping`, `breakdown[{ key, label, releases, rollbacks }]`,
  `events[{ id, kind, at, outcome, deploymentId, serviceId, environment, label }]`,
  `eventsTruncated`, and `notChecked: ('analytics'|'events')[]`.
- New `releases.insightsCsv` → `GET /releases/insights/csv`, input `{ range }`,
  output `{ filename, contentType: 'text/csv; charset=utf-8', content, rows }`.
  The CSV is a formatting of the same `ReleaseInsights` object the screen read
  returned (`at,releases,rollbacks,successRate`), never a second query.

## Lists: what now pages on the server

| Screen                                   | Server filter/sort/page                                                                                                                                        | Real total                              | Row 101                          | Notes                                                                                      |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------ |
| Releases (`/releases`)                   | yes (q/status/env/service, createdAt/status sort, offset/limit in SQL + COUNT)                                                                                 | `total`                                 | yes (`limit` 20, offset control) | Multi-`status` CLI path is capped at 100 and merged in memory; the screen does not use it. |
| Services (`/services`)                   | yes after this bundle: `services.list` with `name ilike`, `type`, `isActive`, `id in` (group subtree), server sort `name/type/updatedAt`, offset/limit + COUNT | `meta.total`                            | yes                              | See "degraded paths" for the semantics this narrows.                                       |
| Databases (`/databases`)                 | yes (name/engine/status/project, createdAt/updatedAt/name/engine sort, SQL page + COUNT)                                                                       | `meta.total`                            | yes                              | Unchanged, verified.                                                                       |
| Incidents (`/inbox/incidents`)           | filters/offset in SQL over a capped read; derived state/severity filter in the BFF; sort added (openedAt/severity/state) before the page slice                 | `meta.total` (within the 2 000-row cap) | yes                              | See "degraded paths".                                                                      |
| Domains (network provider → Domains tab) | **no server list exists**                                                                                                                                      | n/a                                     | no pages                         | Refused, see below.                                                                        |

## Degraded paths (accepted, named)

1. **Domains** — there is no domain list endpoint. The tab is a projection of the
   client-side group tree (who uses which domain) assessed against the provider's
   zones; rows are filtered in the browser. A server list would be a new
   project-tier read (`domain.list` with group ownership + provider sync state)
   and is outside this bundle's paths. The screen keeps working as a projection;
   it is not presented as a stored list.
2. **Incidents** — the read groups raw notification rows into incidents and
   derives `state`/`severity` from the event window, so the ledger is capped at
   `LIST_ROW_CAP = 2_000` before grouping; `truncated` is surfaced by the
   contract and the page. Sorting (`openedAt`/`severity`/`state`) happens in the
   BFF before the page slice, so a page always matches the requested order; the
   offset is a real server offset within that capped read. An exact unbounded page
   needs a grouped SQL read (a later change). The incident controller now forwards
   `sortBy`/`sortDirection` from the contract to the service — without that two-line
   pass-through the sort was inert over HTTP.
3. **Services** — moving to the server list narrows three things the old
   fetch-all read could do:
    - the `failed` status filter is removed: "latest release failed" is a release
      fact the project service's list cannot filter on, and keeping it would filter
      only the current page while `total` lied (a stored saved-view `failed` reads
      back as `all`);
    - search (`q`) matches the service **name** server-side (the old client match
      also covered project name and type; type has its own filter);
    - the group path column and grouping are computed from the tree for the rows
      **on the page**, and bulk selection acts on the page, not the whole result
      set; sorting by group path/release/state is no longer offered (server sorts:
      name, type, updatedAt). The archived-project badge is gone because the server
      row does not carry it; a bulk action on a service whose tree node is unknown
      has no project id to address and fails with the server's typed error rather
      than being silently skipped.
      A group filter sends its subtree ids (`filter.id in`); a subtree over 500 ids
      is refused with a "narrow the group" notice rather than a partial filter, and an
      empty subtree draws the empty state without a request.
4. **Marker window alignment** — identity resolves its range preset from its own
   `now`; the runtime window is computed once by the BFF. The skew is
   milliseconds, and the marker lane's axis is the identity bucket timestamps, so
   a marker can only fall outside it by that skew.
5. **Rollback attribution** — a rollback is grouped under the deployment it
   reverted, while identity's series counts rollbacks per bucket by their own
   time; a rollback and its bucket can therefore sit in different keys only when
   the reverted deployment's service/env/status differs from the event's day view
   (`day` grouping is the rollback's own day, documented in the contract).

## The chart's axis and the marker lane

Bars, axis labels and markers share one slot grid: bucket `i` owns slot `i` and
its stored timestamp is the slot's start, so a marker at 14:03 sits under the
14:00 bar. The lane's placement window therefore extends half a slot past the
first/last bucket (`laneFrom`/`laneTo` in `release-window-chart.tsx`); a single
bucket pins every marker to the middle. The lane says which of the three states it
is in — marker source not checked (runtime did not answer), no events in the range,
or showing only the newest events (server truncated at 300) — and the event table
below repeats every marker as Time / Kind / Service / Outcome so the lane is not
the only way to read it.

## Validation

Commands actually run in this worktree (branch `dwave`):

| Command                                                                                                                                                                                                                                        | Result                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `(cd packages/contracts/runtime && bun check --no-script)`                                                                                                                                                                                     | ✓ 134 files, no type errors                                                                                                                                     |
| `(cd packages/contracts/bff && bun check --no-script)`                                                                                                                                                                                         | ✓ 98 files, no type errors                                                                                                                                      |
| `(cd apps/api/tier/runtime && bun --bun vitest run src/modules/deployment/services/deployment-window)`                                                                                                                                         | ✓ 2 files, 11 tests                                                                                                                                             |
| `(cd apps/api/tier/runtime && bun check src/modules/deployment/controllers/deployment-window.controller.ts src/modules/deployment/repositories/deployment-window.repository.ts src/modules/deployment/services/deployment-window --no-script)` | ✓ no diagnostics in the E09 files (the tree at the time carried ~189 errors in `services/deployment/deployment.service.ts`, another agent's in-flight refactor) |
| `(cd apps/api/tier/bff && bun check src/modules/releases --no-script)`                                                                                                                                                                         | ✓ 98 files                                                                                                                                                      |
| `(cd apps/api/tier/bff && bun --bun vitest run src/modules/releases)`                                                                                                                                                                          | ✓ 11 files, 157 tests                                                                                                                                           |
| `(cd apps/dashboard && bun check src/domains/releases src/domains/insights "src/app/(app)/releases/insights" --no-script)`                                                                                                                     | ✓ 312 files                                                                                                                                                     |
| `(cd apps/dashboard && bun check src/domains/services-index "src/app/(app)/services" --no-script)`                                                                                                                                             | ✓ 561 files                                                                                                                                                     |
| `(cd apps/dashboard && bun --bun vitest run src/domains/releases)`                                                                                                                                                                             | ✓ 5 files, 88 tests                                                                                                                                             |
| `(cd apps/dashboard && bun --bun vitest run src/domains/services-index)`                                                                                                                                                                       | ✓ 2 files, 43 tests                                                                                                                                             |
| `(cd apps/api/tier/bff && bun check src/modules/inbox --no-script)`                                                                                                                                                                            | ✓ 182 files                                                                                                                                                     |
| `(cd apps/api/tier/bff && bun --bun vitest run src/modules/inbox/services/incident.service.spec.ts)`                                                                                                                                           | ✓ 12 tests                                                                                                                                                      |
| `(cd apps/dashboard && bun check "src/app/(app)/inbox/incidents" src/domains/inbox --no-script)`                                                                                                                                               | ✓ 281 files                                                                                                                                                     |
| `(cd apps/dashboard && bun --bun vitest run "src/app/(app)/inbox/incidents/_components/incident-list-query.spec.ts")`                                                                                                                          | ✓ 4 tests                                                                                                                                                       |
| `bun fmt` on every touched file                                                                                                                                                                                                                | formatted / unchanged                                                                                                                                           |

Repo-wide `bun check` is RED in this tree from concurrent bundles' in-flight edits
(`deployment.service.ts` refactor, access-review/notifications/attention models
and more). None of the reported errors were in E09 files; the per-path gates above
are the ones this bundle stands behind.

Final rerun after the last edits (the numbers the bundle stands behind):

- contracts: runtime ✓ 134 files, bff ✓ 97 files, no type errors.
- runtime E09 files ✓ no diagnostics; the only failing file in that project is
  `services/deployment/deployment.service.ts` (189 errors, another agent's
  in-flight refactor), never an E09 file.
- bff `src/modules/releases` + `src/modules/inbox` ✓ 244 files; 170 tests pass.
- dashboard `src/domains/{releases,insights,services-index,inbox}` +
  `src/app/(app)/{releases/insights,services,inbox/incidents}` ✓ 605 files;
  88 releases tests, 43 services-index tests, 18 chart tests, 4 incident-query
  tests, 12 incident-service tests pass.
