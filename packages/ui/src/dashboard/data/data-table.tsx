'use client'

import {
    tableFeatures,
    useTable,
    type ColumnDef,
    type RowData,
} from '@tanstack/react-table'
import { useTanStackTableDevtools } from '@tanstack/react-table-devtools'
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'

import { useDeferredBusy } from '../feedback/deferred'
import { EmptyState } from '../feedback/empty-state'
import { Skeleton } from '../feedback/skeleton'
import { Button } from '../input/button'
import { Checkbox } from '../input/checkbox'
import { cn } from '../lib/cn'
import { ActionMenu, type ActionMenuItem } from '../overlay/dropdown-menu'

import {
    ariaSort,
    nextSort,
    selectionState,
    toggleAll,
    toggleId,
    type SortState,
} from './data-table-model/data-table-model'

import type { LinkComponent } from '../lib/types'

export interface DataTableColumn<Row> {
    /** Stable id; for sortable columns it is also the sort key you send to the API. */
    id: string
    header: string
    cell: (row: Row, index: number) => ReactNode
    /** `end` for numbers, sizes and durations: end-aligned so digits line up. */
    align?: 'start' | 'end'
    /**
     * The one column that identifies the row (name, title). It is bold, stays visible while the
     * table scrolls sideways, and should contain the row's main link. Mark exactly one.
     */
    primary?: boolean
    sortable?: boolean
    /** CSS width of the column (`'8rem'`); omit to share the remaining space. */
    width?: string
    /** Hide the column below this breakpoint (secondary columns on a phone). */
    hideBelow?: 'sm' | 'md' | 'lg'
    className?: string
}

export interface DataTableSelection<Row> {
    selected: ReadonlySet<string>
    onSelectedChange: (next: Set<string>) => void
    /** Accessible name of a row's checkbox: "Select api-gateway". */
    rowLabel?: (row: Row) => string
    isSelectable?: (row: Row) => boolean
}

export interface DataTableProps<Row> {
    columns: readonly DataTableColumn<Row>[]
    rows: readonly Row[]
    getRowId: (row: Row) => string
    /** Names the table for assistive tech ("Releases"). Required. */
    caption: string
    /** Controlled sort state; the table never sorts rows itself (the API does). */
    sort?: SortState | null
    onSortChange?: (next: SortState | null) => void
    loading?: boolean
    /**
     * A read is in flight, first load or refetch. Existing rows stay mounted and dim to 0.6,
     * the empty state is suppressed, and first-load bones wait `DEFERRED_BUSY_MS` (180 ms).
     * Takes precedence over `loading` when both are set.
     */
    pending?: boolean
    skeletonRows?: number
    /** Shown instead of the rows when the read failed: pass a `ReadError`. Wins over everything. */
    error?: ReactNode
    /** Shown instead of the rows when the source was not checked: pass a `NotChecked`. */
    notChecked?: ReactNode
    /** Shown when there are no rows: pass an `EmptyState`. */
    empty?: ReactNode
    /** The kebab menu items for a row; rendered in a fixed last column. */
    rowActions?: (row: Row) => readonly ActionMenuItem[]
    /** Names the kebab trigger: "Actions for api-gateway". */
    rowActionsLabel?: (row: Row) => string
    /** Link component for `href` items in the row menu. */
    link?: LinkComponent
    /** Convenience for pointer users only; the primary column's link is the keyboard route. */
    onRowClick?: (row: Row) => void
    selection?: DataTableSelection<Row>
    /** Buttons shown in the bar that replaces the toolbar while rows are selected. */
    bulkActions?: ReactNode
    /** Search and filters, above the header. */
    toolbar?: ReactNode
    /** Usually a `Pagination`. */
    footer?: ReactNode
    /**
     * Height at which the table scrolls vertically inside itself (so the header can stick).
     * Default `70dvh`; use `'none'` to let the page scroll instead (the header then won't stick).
     */
    maxHeight?: string
    /** Minimum table width in px before it scrolls sideways inside its own region. */
    minWidth?: number
    className?: string
}

const HIDE = {
    sm: 'max-sm:hidden',
    md: 'max-md:hidden',
    lg: 'max-lg:hidden',
} as const

/** Width of the selection column, and the inline-start offset of the sticky primary column behind it. */
const SELECT_COL = 44

const CELL =
    'border-border bg-card group-hover:bg-muted group-aria-selected:bg-live-soft h-11 border-b px-4 py-2 align-middle group-last:border-b-0'

const SKELETON_WIDTHS = ['w-24', 'w-16', 'w-20'] as const

function isInteractive(target: EventTarget): boolean {
    return (
        target instanceof Element &&
        target.closest(
            'a,button,input,select,textarea,label,[role="checkbox"],[role="menuitem"],[role="switch"]'
        ) !== null
    )
}

/** Core-only table: the server owns sorting, filtering and paging; this is the row model. */
const features = tableFeatures({})

/**
 * The first slot that carries content. `false`, `null` and `undefined` mean "nothing to say" and
 * fall through, so `error={failed && <ReadError />}` cannot blank the table when `failed` is false.
 */
function firstSlot(...slots: ReactNode[]): ReactNode {
    for (const slot of slots) {
        if (slot !== null && slot !== undefined && slot !== false) return slot
    }
    return null
}

/**
 * The table every list in the dashboard uses.
 *
 * Rows and cells are produced by TanStack Table (React Table v9); the semantic markup stays
 * ours so the sticky primary column, skeleton state and keyboard route are unchanged. Sorting
 * remains controlled: the table shows `sort` and reports `onSortChange`, and the API does the
 * sorting. Each table registers itself with TanStack Devtools under its caption.
 *
 * - **One primary column**, at the start, bold; **numbers end-aligned**; the **row menu** always last.
 * - **Sticky header**; the table scrolls INSIDE its own bordered region (both ways), so a wide
 *   table never widens the page at 375px.
 * - **Sorting is controlled**: it shows `sort` and reports `onSortChange`; you re-query.
 * - **States replace the rows**: `error` > `notChecked` > `pending` (rows kept and dimmed, or
 *   bones only after 180 ms) > `loading` skeleton (same columns and row height as real rows) >
 *   `empty`. A failed read is never an empty list.
 * - **Selection** is opt-in: a checkbox column, a select-all for the page, and a bulk bar.
 *
 * ```tsx
 * <DataTable caption="Releases" rows={items} getRowId={(r) => r.id}
 *   columns={[
 *     { id: 'name', header: 'Name', primary: true, sortable: true, cell: (r) => <AppLink href={`/releases/${r.id}`}>{r.name}</AppLink> },
 *     { id: 'status', header: 'Status', cell: (r) => <DeploymentStatusMark status={r.status} /> },
 *     { id: 'size', header: 'Size', align: 'end', cell: (r) => <Bytes value={r.size} /> },
 *   ]}
 *   sort={url.sort} onSortChange={(sort) => url.set({ sort })}
 *   pending={query.isPending || query.isFetching} footer={<Pagination … />} />
 * ```
 */
export function DataTable<Row extends RowData>({
    columns,
    rows,
    getRowId,
    caption,
    sort,
    onSortChange,
    loading = false,
    pending = false,
    skeletonRows = 5,
    error,
    notChecked,
    empty,
    rowActions,
    rowActionsLabel,
    link,
    onRowClick,
    selection,
    bulkActions,
    toolbar,
    footer,
    maxHeight = '70dvh',
    minWidth = 640,
    className,
}: DataTableProps<Row>) {
    const selectableIds = selection
        ? rows
              .filter((row) => selection.isSelectable?.(row) ?? true)
              .map((row) => getRowId(row))
        : []
    const headerState = selection
        ? selectionState(selection.selected, selectableIds)
        : 'none'
    const bulkOpen = selection !== undefined && selection.selected.size > 0
    const stickyLeft = selection ? SELECT_COL : 0

    const tableColumns = useMemo<ColumnDef<typeof features, Row>[]>(
        () =>
            columns.map((column) => ({
                id: column.id,
                header: column.header,
                cell: (context) =>
                    column.cell(context.row.original, context.row.index),
            })),
        [columns]
    )
    const table = useTable<typeof features, Row>({
        key: `dashboard:${caption}`,
        features,
        columns: tableColumns,
        data: rows,
        getRowId: (row) => getRowId(row),
    })
    useTanStackTableDevtools(table)
    const modelRows = table.getRowModel().rows

    // `pending` wins over `loading`: a refetch keeps the rows it already has. Only a read with
    // nothing to keep may paint bones, and never before the deferral window has elapsed.
    const busy = pending || loading
    const deferred = useDeferredBusy(busy)
    const keepRows = pending && modelRows.length > 0
    // `loading` on its own is the old contract: an immediate skeleton, never deferred, because
    // such a caller has no rows to keep. Only `pending` gets the 180 ms window.
    const showBones = pending ? deferred : loading
    const showSkeleton = busy && !keepRows
    const bonesHidden = showSkeleton && !showBones

    // First non-slot wins. Callers write `error={failed && <ReadError … />}`, so `false` must
    // fall through to the next state rather than count as content.
    const stateSlot = firstSlot(
        error,
        notChecked,
        !busy && rows.length === 0
            ? (empty ?? <EmptyState title="Nothing to show" />)
            : null
    )

    let top: ReactNode = null
    if (bulkOpen) {
        top = (
            <div
                role="region"
                aria-label="Bulk actions"
                className="bg-live-soft border-border flex flex-wrap items-center gap-3 border-b px-4 py-2"
            >
                <p aria-live="polite" className="font-medium">
                    {selection.selected.size} selected
                </p>
                <div className="flex flex-wrap items-center gap-2">
                    {bulkActions}
                </div>
                <Button
                    variant="quiet"
                    size="sm"
                    className="ms-auto"
                    onClick={() => {
                        selection.onSelectedChange(new Set())
                    }}
                >
                    Clear selection
                </Button>
            </div>
        )
    } else if (toolbar) {
        top = <div className="border-border border-b px-4 py-3">{toolbar}</div>
    }

    return (
        <div
            className={cn(
                'border-border bg-card overflow-hidden rounded-lg border',
                className
            )}
        >
            {top}
            {stateSlot ?? (
                <div
                    role="region"
                    aria-label={caption}
                    aria-busy={busy || undefined}
                    data-pending={keepRows ? '' : undefined}
                    tabIndex={0}
                    className={cn(
                        'overflow-auto transition-opacity duration-150',
                        keepRows && 'opacity-60'
                    )}
                    style={{ maxHeight }}
                >
                    <table
                        aria-busy={busy || undefined}
                        className="w-full border-separate border-spacing-0 text-start"
                        style={{ minWidth }}
                    >
                        <caption className="sr-only">{caption}</caption>
                        <thead>
                            <tr>
                                {selection ? (
                                    <th
                                        scope="col"
                                        style={{
                                            width: SELECT_COL,
                                            minWidth: SELECT_COL,
                                        }}
                                        className="border-border bg-card sticky top-0 start-0 z-20 h-10 border-b ps-4"
                                    >
                                        <Checkbox
                                            aria-label="Select all rows on this page"
                                            checked={
                                                headerState === 'all'
                                                    ? true
                                                    : headerState === 'some'
                                                      ? 'indeterminate'
                                                      : false
                                            }
                                            disabled={
                                                busy ||
                                                selectableIds.length === 0
                                            }
                                            onCheckedChange={() => {
                                                selection.onSelectedChange(
                                                    toggleAll(
                                                        selection.selected,
                                                        selectableIds
                                                    )
                                                )
                                            }}
                                        />
                                    </th>
                                ) : null}
                                {columns.map((column) => (
                                    <th
                                        key={column.id}
                                        scope="col"
                                        aria-sort={
                                            column.sortable
                                                ? ariaSort(sort, column.id)
                                                : undefined
                                        }
                                        style={{
                                            width: column.width,
                                            insetInlineStart: column.primary
                                                ? stickyLeft
                                                : undefined,
                                        }}
                                        className={cn(
                                            'border-border bg-card text-muted-foreground sticky top-0 h-10 border-b px-4 text-sm font-medium whitespace-nowrap',
                                            column.primary
                                                ? 'z-20 start-0'
                                                : 'z-10',
                                            column.align === 'end' &&
                                                'text-end',
                                            column.hideBelow &&
                                                HIDE[column.hideBelow],
                                            column.className
                                        )}
                                    >
                                        {column.sortable && onSortChange ? (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    onSortChange(
                                                        nextSort(
                                                            sort,
                                                            column.id
                                                        )
                                                    )
                                                }}
                                                className="hover:bg-muted hover:text-foreground -mx-2 inline-flex h-8 items-center gap-1.5 rounded-md px-2 [&_svg]:size-4"
                                            >
                                                {column.header}
                                                {sort?.id === column.id ? (
                                                    sort.direction === 'asc' ? (
                                                        <ArrowUp aria-hidden />
                                                    ) : (
                                                        <ArrowDown
                                                            aria-hidden
                                                        />
                                                    )
                                                ) : (
                                                    <ChevronsUpDown
                                                        aria-hidden
                                                        className="opacity-60"
                                                    />
                                                )}
                                            </button>
                                        ) : (
                                            column.header
                                        )}
                                    </th>
                                ))}
                                {rowActions ? (
                                    <th
                                        scope="col"
                                        style={{ width: 56, minWidth: 56 }}
                                        className="border-border bg-card sticky top-0 z-10 h-10 border-b px-2"
                                    >
                                        <span className="sr-only">Actions</span>
                                    </th>
                                ) : null}
                            </tr>
                        </thead>
                        <tbody
                            aria-hidden={bonesHidden || undefined}
                            className={cn(bonesHidden && 'opacity-0')}
                        >
                            {showSkeleton
                                ? Array.from(
                                      { length: skeletonRows },
                                      (_, rowIndex) => (
                                          <tr
                                              key={rowIndex}
                                              aria-hidden
                                              className="group"
                                          >
                                              {selection ? (
                                                  <td
                                                      className={cn(
                                                          CELL,
                                                          'sticky start-0 z-[1]'
                                                      )}
                                                      style={{
                                                          width: SELECT_COL,
                                                      }}
                                                  >
                                                      <Skeleton className="size-4" />
                                                  </td>
                                              ) : null}
                                              {columns.map(
                                                  (column, columnIndex) => (
                                                      <td
                                                          key={column.id}
                                                          style={{
                                                              insetInlineStart:
                                                                  column.primary
                                                                      ? stickyLeft
                                                                      : undefined,
                                                          }}
                                                          className={cn(
                                                              CELL,
                                                              column.primary &&
                                                                  'sticky z-[1]',
                                                              column.hideBelow &&
                                                                  HIDE[
                                                                      column
                                                                          .hideBelow
                                                                  ]
                                                          )}
                                                      >
                                                          <Skeleton
                                                              className={cn(
                                                                  column.primary
                                                                      ? 'w-40'
                                                                      : (SKELETON_WIDTHS[
                                                                            (rowIndex +
                                                                                columnIndex) %
                                                                                3
                                                                        ] ??
                                                                            'w-20'),
                                                                  column.align ===
                                                                      'end' &&
                                                                      'ms-auto'
                                                              )}
                                                          />
                                                      </td>
                                                  )
                                              )}
                                              {rowActions ? (
                                                  <td
                                                      className={cn(
                                                          CELL,
                                                          'px-2'
                                                      )}
                                                  >
                                                      <Skeleton className="ms-auto size-6" />
                                                  </td>
                                              ) : null}
                                          </tr>
                                      )
                                  )
                                : modelRows.map((tableRow) => {
                                      const row = tableRow.original
                                      const rowIndex = tableRow.index
                                      const id = tableRow.id
                                      const selected =
                                          selection?.selected.has(id) ?? false
                                      const selectable =
                                          selection?.isSelectable?.(row) ?? true
                                      const items = rowActions?.(row) ?? []
                                      return (
                                          <tr
                                              key={id}
                                              aria-selected={
                                                  selection
                                                      ? selected
                                                      : undefined
                                              }
                                              onClick={
                                                  onRowClick
                                                      ? (event) => {
                                                            if (
                                                                isInteractive(
                                                                    event.target
                                                                )
                                                            )
                                                                return
                                                            onRowClick(row)
                                                        }
                                                      : undefined
                                              }
                                              className={cn(
                                                  'group',
                                                  onRowClick && 'cursor-pointer'
                                              )}
                                          >
                                              {selection ? (
                                                  <td
                                                      className={cn(
                                                          CELL,
                                                          'sticky start-0 z-[1] ps-4'
                                                      )}
                                                      style={{
                                                          width: SELECT_COL,
                                                      }}
                                                  >
                                                      <Checkbox
                                                          aria-label={
                                                              selection.rowLabel?.(
                                                                  row
                                                              ) ?? 'Select row'
                                                          }
                                                          checked={selected}
                                                          disabled={!selectable}
                                                          onCheckedChange={() => {
                                                              selection.onSelectedChange(
                                                                  toggleId(
                                                                      selection.selected,
                                                                      id
                                                                  )
                                                              )
                                                          }}
                                                      />
                                                  </td>
                                              ) : null}
                                              {columns.map((column) => (
                                                  <td
                                                      key={column.id}
                                                      style={{
                                                          insetInlineStart:
                                                              column.primary
                                                                  ? stickyLeft
                                                                  : undefined,
                                                      }}
                                                      className={cn(
                                                          CELL,
                                                          column.primary &&
                                                              'sticky z-[1] min-w-48 font-medium',
                                                          column.align ===
                                                              'end' &&
                                                              'text-end',
                                                          column.hideBelow &&
                                                              HIDE[
                                                                  column
                                                                      .hideBelow
                                                              ],
                                                          column.className
                                                      )}
                                                  >
                                                      {column.cell(
                                                          row,
                                                          rowIndex
                                                      )}
                                                  </td>
                                              ))}
                                              {rowActions ? (
                                                  <td
                                                      className={cn(
                                                          CELL,
                                                          'px-2 text-end'
                                                      )}
                                                  >
                                                      <ActionMenu
                                                          items={items}
                                                          link={link}
                                                          label={
                                                              rowActionsLabel?.(
                                                                  row
                                                              ) ?? 'Row actions'
                                                          }
                                                      />
                                                  </td>
                                              ) : null}
                                          </tr>
                                      )
                                  })}
                        </tbody>
                    </table>
                </div>
            )}
            {footer ? (
                <div className="border-border border-t">{footer}</div>
            ) : null}
        </div>
    )
}
