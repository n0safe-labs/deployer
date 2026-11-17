# 13 — Services (wave 1)

## Done

- Deploy never defaults the target — `_components/service-actions.tsx`, `_utils/service-header.ts` — `resolveDeployTarget` returns `null` for `all`, empty and free-form names; the button is disabled and reads `Deploy to <env>`.
- Custom environment names are blocked with an inline reason — `_utils/service-header.ts`, `_components/service-actions.tsx` — the note names the selection and the contract's accepted values; no cast to a legacy enum remains.
- Services list filters by project server-side — `services-view.tsx`, `services/page.tsx` — both the hook and the prefetch now send `filter: { projectId: { operator: 'eq' } }`; the API repository applies it in SQL.
- Removed the top `StatStrip` — `services-view.tsx` — drops the KPI strip and its unused `activeCount`.
- Write controls are gated on `service:update` — `service-section-nav.tsx`, `service-detail-layout-inner.tsx` — Configuration is not linked for readers and the switch is replaced by a read-only note; the existing `ProjectViewerNote` also stays.
- `?env=` survives section switches — `service-section-nav.tsx` — one `withEnv` helper passed to every `Route.Link`; `aria-current` is preserved from `ScopedSectionNav`.

## Skipped

- Hiding `ServiceEnvSwitcher` on tabs that do not read `env` — not in task 13's list (S8-08 copy), and the switcher lives outside the owned files.
- Pagination / “first 100 of N” — the list input supports `projectId`, so the server filter is the fix; the 100-row cap still needs a cursor and API paging.

## Risks

- `withEnv` merges `env` into the route's search object after type inference; verify central type-check accepts it for the `logs` route, whose search schema omits `env`.
- The API must honour the `projectId` filter for sub-service rows too; the client still applies `filterProjectTopLevelServices`, so a missing server filter cannot leak other projects into the table.
- Configuration is hidden from project members without `service:update`, so a reader cannot reach the read-only config pages from the section nav.
