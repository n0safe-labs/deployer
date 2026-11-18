# F15 — one formatter, honest copy (wave 2b)

Scope: `lib/format/**`, `app/dashboard/network/**`,
`components/dashboard/{relative-time,freshness}.tsx`, plus `MeshPulse.tsx` and
`mesh-pulse-model.ts` (the task names mesh pulse; no other task owns them).

## Created

- `lib/format/relative.ts` — `formatRelative(value, now)`: `just now` · `45s ago` ·
  `3 min ago` · `2 h ago` · `5 d ago`. `now` is required, so no render path reads
  the clock (the `useNow` rule).
- `lib/format/quantity.ts` — `formatBytes` (IEC, never "KB"), `formatDuration`
  (`45s` / `3m 05s` / `2h 10m` / `1d 4h`), `formatPercent` / `formatPercentWhole`.
- `components/dashboard/relative-time.tsx` — the canonical `<RelativeTime>`:
  absolute UTC on server and first paint, relative after mount, absolute in
  `title`, 30 s tick through `useNow`.
- `lib/format/format.test.ts` — asserts the four formatters.

## Rewritten in place

- `lib/format/date.ts` — `toDate` exported; one parser for date, relative, component.
- `components/dashboard/freshness.tsx` — `formatTimeAgo` delegates to
  `formatRelative`; wording is now `12s ago` (was `12 s ago`). API unchanged.
- `components/dashboard/mesh-pulse-model.ts` — `formatAgo` deleted; node reasons
  call `formatRelative`.
- `components/dashboard/MeshPulse.tsx` — memory through `formatBytes` (was
  `(bytes / 1e9).toFixed(1) GB`); `swarmRole` slug → Manager / Worker / No role.
- `network/_components/network-copy.tsx` — `Age` deleted (and `date-fns`);
  `EdgeHealthBadge` prints labels, not `healthy`/`down`; "door" jargon dropped
  from the lane blurbs.
- `network/_components/node-network-card.tsx` — `<RelativeTime>`; `none` → `—`.
- `network/_components/exposure-card.tsx` — cells answer Yes/No instead of
  `public` / `local` / `none`.
- `network/_components/dns-records-table.tsx` — lane label from `LANE_COPY`;
  `error` → `failed`.

## Tests edited (they cover the files above)

- `components/dashboard/__tests__/freshness.test.ts` — one expectation.
- `components/dashboard/__tests__/models.test.ts` — dropped the `formatAgo` case.

## Not done

- `app/dashboard/_components/relative-time.tsx`, `docker/_components/
  docker-relative-time.tsx` and `projects/_components/workload/RelativeTime.tsx`
  are still separate renderers — outside the owned paths, and ~12 importers
  would have to change.
- Docker/settings `formatBytes`, `formatDurationSeconds`, percent `toFixed()`
  sites: also outside this scope. `formatDuration` / `formatPercent` have no call
  site here yet; they land when docker/analytics migrate.
- No `Production`-for-missing-env copy in this scope (it lives in
  `deployments/deployments-view.tsx`); audit/approvals untouched.
- No builds, `tsc`, tests or `dr:build` run (rule 5).

## For the coordinator

- Delete the three duplicate renderers and repoint their importers at
  `@/components/dashboard/relative-time`.
- No routes, links or route files changed; nothing to regenerate or redirect.
