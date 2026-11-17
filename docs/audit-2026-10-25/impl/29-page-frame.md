# 29 — PageFrame v2 + skeleton live regions

## Done
- `PageFrame` accepts `badge` and `actions` and forwards them to the same `PageHeader` it already rendered, so a page frame matches its real header — `apps/web/src/components/dashboard/PageHeader.tsx`.
- `PageFrame` accepts optional `shape: 'table' | 'cards' | 'form'`; each renders a first content block with that silhouette (table rows inside a card, a card grid, or stacked form fields). Omitting `shape` keeps the previous single `h-96` block, so existing call sites are unchanged — `PageHeader.tsx` (`FrameContent`).
- `PageFrame` keeps `contentClassName` as the per-route size escape on both the shaped and generic paths — `PageHeader.tsx`.
- Removed `role="status"` from `PageSkeleton`, `TableSkeleton` and `LineSkeleton`; the containers keep `aria-busy`/`aria-label` and the `sr-only` label. `PageFrame` remains the page's one live region — `apps/web/src/components/dashboard/Skeletons.tsx`.
- `bun lint --no-script` on both files: no problems.

## Skipped
- Making `fallback` required in `PageOptions` — explicitly deferred to a later wave (it would force 26 routes to be edited now); `lib/server/loader.tsx` is not owned by this task.
- Removing `PageSkeleton`'s header bones / renaming it `ContentSkeleton` — S-03 requires editing ~20 views, none owned here.
- Passing `badge`/`actions`/`shape` from individual routes — every route is another slice; this task only makes the props available.
- `inert` on interactive frame actions — not requested; a later route can pass non-interactive placeholders.

## Risks
- A page that passes `shape="cards"` gets a 3-up grid; a real 4-up grid will still differ in height until that route passes `contentClassName`.
- `aria-label` on a plain `div` is inert without a role; the label is still exposed through the inner `sr-only` text, and `PageFrame` owns the announcement.
- Verify no page relied on `PageSkeleton`/`TableSkeleton`/`LineSkeleton` being the page's only live region (audit says the frame/banner owns it).
