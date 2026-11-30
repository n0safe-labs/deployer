# Web UI principles

The bar every dashboard page is reviewed against. These came from walking the live
app, not from taste — each rule exists because a page broke it.

## 1. State must be TRUE before it is pretty

- **Never show a good state you have not earned.** "Healthy — nothing waiting" with
  0 nodes, or 34 nodes "Active / Healthy" that were last seen days ago, is worse
  than an ugly page: it hides the problem. Derive status from evidence (last seen,
  live connection), and say "no data yet" when there is none.
- **Empty is not filtered.** "No results match these filters" is only for a view
  with filters applied. A list that is simply empty says what it would hold and the
  next action ("No deployments yet — deploy a service").
- **Loading is the page's real shape, not a bare spinner.** `PageFrame`'s
  fallback reserves the body, so data lands without a shift; a read under 180 ms
  paints no skeleton at all, and a refetch dims the rows it keeps. If it can take
  > 3 s, say what it is waiting on. Every query has an error state with a retry
  and a readable reason. A live connection that is "Connecting…" says what it is
  and what it affects.
- **Counts, times and statuses agree with each other on the same screen.**

## 2. One page anatomy

`PageFrame` with one of four templates — `overview` (1200), `list` (1536),
`detail` (1200), `form` (880) — renders the real `PageHeader` (eyebrow = the
section, title = the thing, description = what it is for and what it affects) and
the body. One `h1` per route, never a raw `<h1>`, never a root `max-w-*` on a view.
A `StatStrip` is a reading, not decoration: use it where the page's job is a
verdict, never as a KPI strip above a list. Section tabs are routes
(`SectionNav`); a page that is the overview of a section links to the pages that
change things.

## 3. Naming is the product

- Name the thing in the operator's words: "Capacity & admissions", not "Fleet".
- One concept, one name, everywhere: **Lanes** are the public ingress lanes
  (`/network`), **Mesh** is cluster membership (`/nodes?tab=membership`), and
  **Peer diagnostics** is the platform's peer sessions. Never the same word for
  two things.
- No duplicate navigation labels (a nav entry and a tree entry both called
  "Projects"), no jargon without a hint, no internal ids as titles when a name exists.
- Buttons say what they do ("Revoke member", not "Confirm"). Destructive actions
  name their object and their consequence, and are confirmed.

## 4. Settings live with the thing they configure

See `/settings`: the account, Access, Integrations, This node and Secrets are
Settings; network lanes live in Network; capacity in Nodes; a service's config on
the service. A setting editable in two places is a bug — keep the better one and link.

## 5. Density, type and contrast

- Body text is 14/20. 12 px is the floor and only for labels — never content, and
  never low-contrast (WCAG AA: 4.5:1 text, 3:1 large/UI).
- `font-mono` for ids, addresses, hostnames, commands — and every id has a copy button.
- Times go through `Time`: relative in the row, absolute UTC in the `title`.
  Never a past-only formatter on a future expiry ("expires just now").
  Durations and sizes are human-formatted, numbers right-aligned in tables.
- Tables use `DataTableShell`: sticky header, row hover, a clear primary column,
  status as a badge (colour + word, never colour alone), row actions in one
  consistent place.

## 6. Responsive and accessible

- Works at 375 px: tables scroll inside their own region (never the page), actions
  wrap, the section nav scrolls horizontally, dialogs fit or become a `FormSheet`.
- Everything reachable by keyboard; visible focus; `aria-label` on icon-only
  buttons; updates speak through the one `PageAnnouncer` live region
  (`useAnnounce`), never `role="status"` on chrome. No information by colour alone.
- Respect `prefers-reduced-motion`.

## 7. Safe by default in the UI

- Secrets masked with an explicit reveal and copy. Demo/dev conveniences (demo
  credentials, sign-up links, devtools) never render outside development.
- Auth and permission-gated controls are hidden or disabled with a reason — never
  shown and then rejected.

## 8. Mechanics (the repo rules)

Typed routes only (`@/routes` builders, never a hardcoded `href`); data through the
`domains/*` hooks; shared UI from `@n0safe-labs/ui`; no `any`; no new file over ~400 lines;
move code, don't copy it. Update docs in the same change.

List state lives in the URL (`useListQuery`, `FilterBar`); modals are decisions
(`DecisionDialog`) and forms are sheets (`FormSheet`); access is a capability
(`useCan`), never a role name. The contracts are in
[`docs/architecture/17-console-contracts.md`](../../docs/architecture/17-console-contracts.md).
