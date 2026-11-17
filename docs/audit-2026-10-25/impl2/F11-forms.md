# F11 — service configuration forms

Slice: `apps/web/src/app/dashboard/projects/[projectId]/services/[serviceId]/configuration/**`.
Primitives: `apps/web/src/components/forms` (`FormField`, `FormSaveBar`, `useDirtyGuard`).

## Pages migrated

Four editable pages (the fifth, `configuration/preview/**`, was deleted in wave 2a;
`configuration/page.tsx` is still a redirect and has no form):

| Page | One bar | Dirty guard | Inline errors | Read-only |
|---|---|---|---|---|
| `general/general-view.tsx` | `FormSaveBar` "Save general" | yes | name, port, path, interval/timeout/retries, retention | `ConfigurationReadOnlyNote`, disabled fieldset, no bar |
| `environment/environment-view.tsx` | `FormSaveBar` "Save variables" | yes | per-row key format / duplicate / missing key; Save blocked | same |
| `network/network-view.tsx` | `FormSaveBar` "Save network settings" | yes | surface error only; Save blocked on failed mutation | same |
| `provider/provider-view.tsx` | `FormSaveBar` "Save source & build" | yes (TanStack `isDirty` per sub-form + ids) | schema errors block Save (kept), submit error inline | same |

## Removed in this slice

- Per-card / Edit-mode save controls: General/Lock-style sticky div, environment Edit/Cancel,
  provider Edit/Cancel + header Save. Each page now has exactly one bar.
- Raw `JSON.stringify` read mode on the provider page: viewers get the same schema
  fields, disabled, so secrets stay behind the same masked labels (S8-12).
- Local label/input wiring in these pages: plain `<Label>` + control pairs are now
  `FormField`; surroundings re-seeded from one `values` object per page.
- The duplicate-key warning block (now a per-row error), and `AutocompleteField` in
  these pages (replaced by `Input` + native `<datalist>` so the control keeps its id
  and accessible name).

Kept as-is: all queries/mutations, the provider/builder schema-failure block with
Retry, `ServiceDomainConfig` (immediate domain save), `DnsRecordsCard`,
`EnvEditorToolbar`, `.env` import/export and value reveal.

## Could not do (outside this slice's paths or its primitives)

- Link/tab navigation interception: `useDirtyGuard` covers `beforeunload`; wiring
  `confirmNavigation` needs `onClick` on `SVC/_components/service-config-subnav.tsx`
  links and the route `Link` components, which this slice does not own.
- `FormField` cannot own the id of a Radix `Select` root or `AutocompleteField`: it
  clones props onto one element and those components render a trigger deeper. Selects
  therefore use `Label htmlFor` + `SelectTrigger id` (association correct, aria only
  on the trigger).
- `PageFrame`/PPR fallback and `loading.tsx` bones (slice 41 item 6): coordinator.

## Deviations to note

- Variables key rule is the `.env` parser's `^[A-Za-z_][A-Za-z0-9_]*$`, not the
  uppercase-only rule in proposal 41, so an existing key cannot become unsavable.
- Variables keep ONE bar over membership + values (slice 41) instead of proposal 21's
  two forms.
- Provider dirty count counts a changed config as one change, not one per field.

## Coordinator

No route changes, so no `dr:build` and no redirect needed. Nothing else is required.
