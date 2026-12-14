# Dashboard TanStack integrations

The dashboard (`apps/dashboard`) and its design system (`packages/ui/src/dashboard`) use TanStack
libraries for every interactive primitive they can replace without changing a page's contract.

| Concern | Library | Entry point |
|---|---|---|
| Table model | `@tanstack/react-table` v9 | `packages/ui/src/dashboard/data/data-table.tsx` |
| Forms | `@tanstack/react-form` | `packages/ui/src/dashboard/input/use-form-state.ts` |
| Debouncing | `@tanstack/react-pacer` | `packages/ui/src/dashboard/input/search-input.tsx`, `apps/dashboard/src/domains/network/zones/sheets/record-sheet.tsx` |
| Row windowing | `@tanstack/react-virtual` | `packages/ui/src/dashboard/data/log-viewer.tsx` |
| Syntax highlighting | `@tanstack/highlight` | `packages/ui/src/dashboard/data/code-block.tsx` |
| Charts | `@tanstack/charts` | `apps/dashboard/src/components/charts/metric-chart.tsx` |
| Keyboard shortcuts | `@tanstack/react-hotkeys` | `apps/dashboard/src/components/shell/use-go-to-keys.ts`, `apps/dashboard/src/domains/tree/core/store.ts` |

## Contracts kept stable

`DataTable`, `useFormState`, `SearchInput`, `LogViewer` and `CodeBlock` keep their public props. A
page does not opt in per call site; replacing the implementation upgrades every list, form, search
box, log view and code block at once. `DataTable` remains server-sorted and server-paged: TanStack
Table supplies the row/cell model, not the API semantics.

`MetricChart` keeps `series`, `times`, `format`, `min`, `max` and `filled`; TanStack Charts draws
the marks, scales, axes and focus interaction, while the legend and accessible summary remain the
component's own text.

## Devtools

`apps/dashboard/src/components/providers/devtools.tsx` mounts the unified `@tanstack/react-devtools` shell in
development with:

- Table (`tableDevtoolsPlugin`, registered per `DataTable` through `useTanStackTableDevtools`)
- Form (`formDevtoolsPlugin`)
- Pacer (`pacerDevtoolsPlugin`)
- Hotkeys (`hotkeysDevtoolsPlugin`)
- Query's inline cache panel, embedded as a plugin (`ReactQueryDevtoolsPanel`) so it has no second
  floating trigger
- Charts, Virtual and Highlight: local panels fed by
  `packages/ui/src/dashboard/lib/devtools-registry/devtools-registry.ts`, because those
  libraries publish no devtools package. `MetricChart`, `LogViewer` and `CodeBlock` register a
  record while mounted (development only).

The devtools component is a production no-op.

## Not migrated on purpose

- `Sparkline` is a plain SVG: no axes, scales, tooltip or interaction, so a chart engine adds
  weight without changing behaviour.
- `reach-matrix` is a semantic matrix table, not a list; `DataTable`'s sticky/selection chrome does
  not apply.
- Markdown rendering does not exist in the dashboard today, so no Markdown renderer is installed.
