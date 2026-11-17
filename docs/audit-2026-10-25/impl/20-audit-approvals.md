# 20 — Audit log + approvals

## Done
- Export now sends every visible filter, including `targetId`, from one payload shared with the list — `apps/web/src/app/dashboard/settings/audit/audit-view.tsx:78,106` + `_utils/audit-filter.ts` — the CSV cannot disagree with the table again (09-02 / F-01).
- Blank filter fields are omitted rather than sent as `""`; the API treats a present value as an exact match, so `targetId=` previously matched nothing. The list hook already did this; export now shares it — `_utils/audit-filter.ts` — list and export select the same rows.
- Audit "Limit" renamed to "Events shown", filter help states that export covers all matching rows (up to 5000), and a window notice appears while `hasNextPage` — `audit-view.tsx:148-152,210,255-264` — the control no longer reads as a total-row count.
- `toLocaleString()` replaced with UTC-pinned `formatDateTime()` in both pages — `audit-view.tsx:297`, `approvals-view.tsx:157` — timestamps are labelled UTC and hydration-stable (09-08 / F-11).
- Approve and Deny now open an `AlertDialog` naming the requester, the capability, the action hash and the scope when present — `approvals-view.tsx:211-265` — a single click cannot decide a request (09-09 / 46 P3).
- Deny dialog states that no reason is recorded, matching the contract's `{ decision }`-only body — `approvals-view.tsx:236`; no fake reason field was added.
- Added `auditFilters` unit test asserting the list and export payloads carry the same filters — `_utils/__tests__/audit-filter.test.ts` — 2 tests pass.

## Skipped
- Deny reason input — `approvalDecideContract` accepts `{ decision }` only (`packages/contracts/identity/modules/approval/index.ts:98-102`); the UI states no reason is recorded instead.
- "Decided" tab and approver names on multi-approval rows — needs a decided-list query shape and approver identity not exposed by `approval.list`; route/tab changes are out of this wave.
- `<RelativeTime>` beside the absolute value — only the `toLocaleString()` replacement was in scope for this task.
- 09-04 deployment polling — `deployments-view.tsx` is outside the owned paths.

## Risks
- Reviewer: confirm the export cap (5000) is the intended ceiling and that omitting blank filters matches the API contract on the server side.
- Reviewer: dialog closes on confirm before the mutation settles; success/error is reported by the existing toast, and the row is refetched only on success.
- Route moves to `/dashboard/operations` and settings redirects remain wave 2; both pages stay at their current paths.
