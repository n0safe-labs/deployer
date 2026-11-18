# DEPLOY-088

Status: done

Files:
- packages/contracts/runtime/modules/deployment/crud.ts — `deployment.getLogs` query gains `tail` (boolean, also accepts `"true"`/`"false"`), so "give me the newest N lines" is one request instead of a page-and-discard.
- apps/api/tier/runtime/src/modules/deployment/services/deployment.service.ts — `getDeploymentLogs(..., { tail })` reads the row count first and windows from `max(total - limit, 0)`; `hasMore` is computed from the window actually served.
- apps/api/tier/runtime/src/modules/deployment/controllers/deployment.controller.ts — forwards `tail` to the service.
- apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts — `findLogs` orders by `(timestamp, id)`, so a paged window lands on the same total order twice in a row.
- apps/api/tier/runtime/src/modules/deployment/services/deployment.service.spec.ts — tail offset maths (1200 rows → offset 700; 120 rows → offset 0, `hasMore` false).
- apps/api/tier/runtime/src/modules/deployment/controllers/deployment.controller.spec.ts — asserts `tail` is forwarded.
- apps/web/src/domains/deployment/endpoints.ts — exposes `deployment.downloadLogs` to the app.
- apps/web/src/domains/deployment/hooks.ts — `useDeploymentLogs` accepts `{ enabled }` for the backwards page; `useDownloadDeploymentLogs` wraps `deployment.downloadLogs`; `useDeploymentStream` passes `isComplete` so a cut stream rejects and retries instead of ending as a successful, frozen pane.
- apps/web/.../deployments/_utils/deployment-logs.ts — deterministic `(timestamp, id)` merge, `trimDeploymentLogs` buffer cap, `stripAnsi`, `streamDiagnostics` (restarts, dropped events, lag).
- apps/web/.../deployments/_utils/deployment-logs.test.ts — tie order, buffer trim, ANSI strip, gap/restart/lag diagnostics.
- apps/web/.../deployments/_components/deployment-logs-viewer.tsx — opens on the newest page, "Load earlier lines" pages backwards, lag/drop/reconnect notes in the status line, Download calls the server export, ANSI-stripped rendering (and copy).
- apps/web/.../deployments/_components/deployment-logs-viewer.states.test.tsx — newest-window copy, paging button shown/hidden, dropped-event note.
- apps/web/.../deployments/_components/deployment-detail.tsx — same `tail` query key as the viewer, so the page still makes one `getLogs` fetch.

Behaviour:
- A build longer than one page now opens on its TAIL (newest 500 lines) instead of its first 500, and `deployment.stream` continues from there. Previously the newest lines were unreachable without paging forward by hand, and the detail page read the head.
- "Load earlier lines" pages backwards with `offset = total - loaded - 500`; the button disappears when the whole log is loaded and the status line says `showing the newest X of Y`.
- The viewer keeps at most 5000 lines; it says `N older lines not kept` instead of silently rendering or growing without bound. Copy exports exactly the retained buffer.
- Download now uses the server's `deployment.downloadLogs`: the WHOLE log, read in pages up to the 2 MB byte budget, with `truncated`/the marker line making a cut file honest. The previous button only wrote the lines the pane had loaded.
- Live diagnostics are visible as text, not implied: `stream lag N s` after 5 s of silence, `N events dropped` when the stream's own sequence skips, `N reconnects` when the sequence restarts at 1. A reconnect no longer looks like a healthy live pane.
- A torn SSE connection now re-subscribes and replays instead of resolving as "stream ended"; a run that reached a terminal status still stops cleanly, so the "Stream ended — output is final" copy remains true.
- ANSI colour codes in build output are stripped rather than shown as `[0;32m` noise.

Verification:
- Not run in this workspace (wave brief forbids build/test). Integrator:
  - `cd apps/web && bun run test -- deployment-logs` — covers `mergeDeploymentLogs` tie order, `trimDeploymentLogs`, `stripAnsi`, `streamDiagnostics` (4 cases) and the viewer's newest-window/paging-button/dropped-event states.
  - `cd apps/api/tier/runtime && bun check --no-script` — covers `getDeploymentLogs` tail (`should read the NEWEST lines when tail is requested`, `should clamp the tail window to the first line of a short log`) and the controller forwarding spec.
  - `cd packages/contracts/runtime` has no vitest config or `test` script, so the contract change is exercised through the API specs above. Its `dist/types` are gitignored, so the web type-check needs the usual dependency `build:types` first (the workspace gate does this via `dependsOn`).

Remaining:
- Paging is offset-based, not an opaque cursor. The log table is append-only and the contract already carries `limit`/`offset`/`total`, so offset windows stay put once the DB order is stable (the `(timestamp, id)` tie-break added here); a timestamp cursor would need a composite `(timestamp, id)` key because two lines can share a timestamp. If a log is ever rewritten in place, this needs a real cursor.
- Tail mode adds one sequential `countLogs` round-trip before the page read (only in tail mode; a normal page still counts and reads in parallel).
- Download is server-side (`deployment.downloadLogs`, delivered by DEPLOY-055 in the same module) and therefore whole-log; Copy remains client-side over the loaded buffer, capped at 5000 lines.
- ANSI is stripped, not colourised (no ANSI dependency in the repo, and adding one was out of scope).
- The `isComplete` reconnect predicate in `useDeploymentStream` has no direct spec: page specs mock the stream hook, and the event-level logic it depends on (terminal `statusChanged`) is covered by `streamedStatus`.
- Not compiled/tested together with the concurrent edits in `crud.ts`, `deployment.service.ts` and `deployment.repository.ts`; the gate above is the first combined run.
