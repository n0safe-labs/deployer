'use client'

import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { useRouter } from 'next/navigation'
import {
    Fragment,
    useCallback,
    type KeyboardEvent,
    type ReactNode,
} from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Checkbox } from '@n0safe-labs/ui/components/shadcn/checkbox'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { useDeferredBusy } from '@/components/dashboard/DeferredLoading'
import { FilteredEmptyState } from '@/components/dashboard/EmptyState'
import { PageError, StaleMarker } from '@/components/dashboard/PageStates'
import { failureCopy, isRecoverable } from '@/lib/orpc/failure'
import { cn } from '@/lib/utils'

import { useListCursor } from './use-list-cursor'
import { TABLE_WINDOW_ABOVE, useTableWindow } from './use-table-window'

/** Sort state owned by the caller (the URL); the shell only renders it. */
export interface DataTableSort {
    key: string
    dir: 'asc' | 'desc'
}

/**
 * One column of a `DataTableShell`. Values are rendered by the caller; the shell
 * owns the chrome (sorting, filtering and URL state are the caller's business,
 * so this file never reads the router).
 */
export interface DataTableColumn<T> {
    /** Stable id — the header cell's React key and the column's identity. */
    id: string
    header: ReactNode
    /** Rendered inside a wrapping cell unless `nowrap` is set. */
    cell: (row: T) => ReactNode
    /** Right-align the column (numbers, action buttons). */
    align?: 'end'
    /** Opt out of wrapping: the column keeps one line and the region scrolls. */
    nowrap?: boolean
    /** Additional body-cell classes. */
    className?: string
    headerClassName?: string
    /**
     * Reading priority, 1..7: 1 is the name, 2 the status, 3–5 the facts shown
     * at `md`, 6–7 the ones kept for `lg`. Columns above `maxColumns` are
     * dropped, so a 12-column table becomes two.
     */
    priority?: number
    /** Makes the header a sort button; the shell derives `aria-sort` from it. */
    sortKey?: string
}

export interface DataTableSelection<T> {
    selected: ReadonlySet<string>
    onChange: (next: ReadonlySet<string>) => void
    /** Rows the actor may act on. Unselectable rows get a disabled checkbox. */
    isSelectable?: (row: T) => boolean
    /** Accessible name of a row checkbox; defaults to the row key. */
    rowLabel?: (row: T) => string
}

/** Offset pager. `total` is `meta.total` from the API — never `rows.length`. */
export interface DataTablePager {
    page: number
    pageSize: number
    total: number
    onPageChange: (page: number) => void
}

/** Card projection below `md`, declared at the call site, never inferred. */
export type DataTableMobileFamily = 'A' | 'B' | 'C' | 'E'

export interface DataTableShellProps<T> {
    /** Accessible name of the scroll region; also the table caption. */
    label: string
    /** Caption text. Defaults to `label`. */
    caption?: ReactNode
    /** `false` renders the caption above the table instead of hiding it. */
    captionHidden?: boolean
    rows: readonly T[]
    columns: readonly DataTableColumn<T>[]
    rowKey: (row: T) => string
    /** Row height: `compact` is 32px, `default` 40px. */
    density?: 'compact' | 'default'
    /** Sort order to render. Omit to keep headers plain even with `sortKey`. */
    sort?: DataTableSort
    onSortChange?: (next: DataTableSort) => void
    /**
     * Selection on `<tr>` renders a checkbox column and marks the row with
     * `data-state="selected"`. `aria-selected` is not used: it is prohibited on
     * a `row` inside a plain `table`, and the checkbox is the state.
     */
    selection?: DataTableSelection<T>
    /** Column budget, clamped to 7. Crossing it drops the lowest priority. */
    maxColumns?: number
    /** Offset pager. The shell never slices `rows`. */
    pager?: DataTablePager
    /** Card projection below `md`. `C` keeps one scroll region instead. */
    mobileFamily?: DataTableMobileFamily
    /** First load with no rows yet — renders the skeleton with the real column count. */
    isLoading?: boolean
    /** Background refetch with rows kept — marks the region busy, no skeleton. */
    isFetching?: boolean
    /** Unknown on purpose: ORPC hooks type it as `unknown`. */
    error?: unknown
    onRetry?: () => void
    /** "Nothing exists yet" — an `EmptyState`, not a sentence in a stretched cell. */
    empty: ReactNode
    /** When filters are on and hide every row, `empty` is swapped for `FilteredEmptyState`. */
    filtered?: { active: boolean; onClear: () => void; label?: string }
    /** Trailing cell content per row (detail/history buttons, menus). */
    rowActions?: (row: T) => ReactNode
    /** Header of the trailing cell. */
    rowActionsHeader?: ReactNode
    /** Extra full-width row under a row (expanded detail). Return null for none. */
    subRow?: (row: T) => ReactNode
    /** Cap the region and pin the header while the body scrolls. */
    stickyHeader?: boolean
    /**
     * Mount only the rows inside the scrollport once the list is long
     * (`wave-3/17`). On by default; a caller that needs every row in the DOM
     * (print, a test harness) turns it off. Windowing caps the region.
     */
    virtualize?: boolean
    /** `↵` opens this row. Rows stay one tab stop; the cursor is the way in. */
    rowHref?: (row: T) => string | undefined
    /** Layer-2 list cursor on the region. Default on: a list is one stop. */
    cursor?: boolean
    skeletonRows?: number
    className?: string
}

const MAX_COLUMNS = 7
/** Below `md` only priorities 1–5 survive; 6–7 appear from `lg`. */
const MD_COLUMNS = 5

/** `1284` → `1 284`. Narrow no-break space, matching `Intl`'s fr-FR grouping. */
function formatCount(value: number): string {
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f')
}

function Pager({ pager }: { pager: DataTablePager }) {
    const pageSize = Math.max(1, Math.floor(pager.pageSize))
    const total = Math.max(0, Math.floor(pager.total))
    const pages = Math.max(1, Math.ceil(total / pageSize))
    const page = Math.min(pages, Math.max(1, Math.floor(pager.page)))
    const start = total === 0 ? 0 : (page - 1) * pageSize + 1
    const end = Math.min(page * pageSize, total)

    return (
        <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground text-sm tabular-nums">
                {total === 0
                    ? '0 of 0'
                    : `${formatCount(start)}–${formatCount(end)} of ${formatCount(total)}`}
            </p>
            <div className="flex items-center gap-1">
                <Button
                    size="sm"
                    variant="outline"
                    aria-label="Previous page"
                    disabled={page <= 1}
                    onClick={() => {
                        pager.onPageChange(page - 1)
                    }}
                >
                    Previous
                </Button>
                <Button
                    size="sm"
                    variant="outline"
                    aria-label="Next page"
                    disabled={page >= pages}
                    onClick={() => {
                        pager.onPageChange(page + 1)
                    }}
                >
                    Next
                </Button>
            </div>
        </div>
    )
}

function sortIcon(
    active: boolean,
    dir: 'asc' | 'desc' | undefined
): typeof ArrowUp {
    if (!active) return ArrowUpDown
    return dir === 'asc' ? ArrowUp : ArrowDown
}

/**
 * The one table renderer for list pages: caption, `scope="col"`, `aria-sort`,
 * labelled focusable scroll region, density, selection, offset pager, card
 * projection below `md`, and the six states declared once instead of
 * re-invented per route (first load, empty, filtered-empty, first-load failure,
 * stale-after-failed-refresh, rows). Header survives every state, so the page
 * never jumps, and a failed refetch over existing rows says so instead of
 * reading as fresh data.
 *
 * A long list is windowed (`useTableWindow`): the shell is handed the whole set
 * and mounts the rows near the scrollport, so a 5 000-event ledger costs the
 * same as a 50-event one without a second read.
 */
export function DataTableShell<T>({
    label,
    caption,
    captionHidden = true,
    rows,
    columns,
    rowKey,
    density = 'compact',
    sort,
    onSortChange,
    selection,
    maxColumns = MAX_COLUMNS,
    pager,
    mobileFamily,
    isLoading = false,
    isFetching = false,
    error,
    onRetry,
    empty,
    filtered,
    rowActions,
    rowActionsHeader = 'Actions',
    subRow,
    stickyHeader = false,
    virtualize = true,
    rowHref,
    cursor = true,
    skeletonRows = 6,
    className,
}: DataTableShellProps<T>) {
    const router = useRouter()
    const budget = Math.min(MAX_COLUMNS, Math.max(1, maxColumns))
    const visible = columns
        .map((column, index) => ({
            column,
            priority: column.priority ?? index + 1,
        }))
        .filter((entry) => entry.priority <= budget)
        .slice(0, budget)

    const isEmpty = rows.length === 0
    const showError = Boolean(error) && isEmpty
    /**
     * Rows on screen whose last refresh failed. They stay (they are still the
     * newest successful read) but must stop reading as current data
     * (wave-4/27 §4 defect 2, §6 acceptance 4).
     */
    const showStale = Boolean(error) && !isEmpty
    const copy = error ? failureCopy(error, label.toLowerCase()) : null
    const errorCopy = showError ? copy : null
    /** A 403 needs a capability, not another click; every other failure retries. */
    const canRetry = copy === null || isRecoverable(copy.action)
    const showSkeleton = isLoading && isEmpty
    // A read that settles inside 180 ms paints rows with no skeleton flash; the
    // reserve keeps its exact height meanwhile (wave-4/26 §3 D15).
    const skeletonVisible = useDeferredBusy(showSkeleton)
    const showEmpty = isEmpty && !showError && !showSkeleton

    const windowed = virtualize && rows.length > TABLE_WINDOW_ABOVE
    const tableWindow = useTableWindow({
        count: rows.length,
        enabled: windowed,
        rowHeight: density === 'compact' ? 32 : 40,
        rowKey: (index) => {
            const row = rows[index]
            return row === undefined ? `row-${String(index)}` : rowKey(row)
        },
    })

    const {
        activeIndex: cursorIndex,
        registerRegion,
        onKeyDown: onCursorKeyDown,
    } = useListCursor({
        keys: rows.map(rowKey),
        enabled: cursor && rows.length > 0,
        rowActions: rowActions !== undefined,
        // A windowed table mounts a row only when it is near the scrollport, so
        // the cursor moves the window before `↵`/`a` can reach the row.
        onReveal: tableWindow.reveal,
        onActivate:
            rowHref === undefined
                ? undefined
                : (index) => {
                      const row = rows[index]
                      const href = row === undefined ? undefined : rowHref(row)
                      if (href !== undefined) router.push(href)
                  },
        onToggleSelect:
            selection === undefined
                ? undefined
                : (index) => {
                      const row = rows[index]
                      if (row === undefined) return
                      if (selection.isSelectable?.(row) === false) return
                      const next = new Set(selection.selected)
                      const key = rowKey(row)
                      if (next.has(key)) next.delete(key)
                      else next.add(key)
                      selection.onChange(next)
                  },
    })
    // The region is both the shell's scrollport and the virtualizer's.
    const setScrollport = useCallback(
        (node: HTMLDivElement | null) => {
            registerRegion(node)
            tableWindow.registerScrollport(node)
        },
        [registerRegion, tableWindow.registerScrollport]
    )

    const selectable = selection
        ? rows.filter((row) => selection.isSelectable?.(row) ?? true)
        : []
    const selectedCount = selection
        ? selectable.filter((row) => selection.selected.has(rowKey(row))).length
        : 0
    const allSelected =
        selectable.length > 0 && selectedCount === selectable.length

    const dataCells = visible.length
    const columnCount = dataCells + (selection ? 1 : 0) + (rowActions ? 1 : 0)

    const familyFacts = mobileFamily === 'A' ? 3 : mobileFamily === 'B' ? 6 : 7
    const showCards = mobileFamily !== undefined && mobileFamily !== 'C'
    const titleColumn = visible[0]?.column
    const statusColumn = visible[1]?.column
    const factColumns = visible.slice(2, 2 + familyFacts)

    const toggleAll = (checked: boolean) => {
        if (!selection) return
        const next = new Set(selection.selected)
        for (const row of selectable) {
            const key = rowKey(row)
            if (checked) next.add(key)
            else next.delete(key)
        }
        selection.onChange(next)
    }

    const toggleRow = (row: T, checked: boolean) => {
        if (!selection) return
        const next = new Set(selection.selected)
        const key = rowKey(row)
        if (checked) next.add(key)
        else next.delete(key)
        selection.onChange(next)
    }

    const headCellClass = (priority: number) =>
        cn(
            'h-[var(--table-head-height)] whitespace-normal',
            priority > MD_COLUMNS && 'hidden lg:table-cell'
        )
    const bodyCellClass = (priority: number, nowrap?: boolean) =>
        cn(
            'h-[var(--table-row-height)] whitespace-normal',
            density === 'compact' ? 'py-1.5' : 'py-2',
            nowrap && 'whitespace-nowrap',
            priority > MD_COLUMNS && 'hidden lg:table-cell'
        )

    const stateCell = (
        <TableRow className="hover:bg-transparent">
            <TableCell colSpan={columnCount} className="whitespace-normal">
                <div className="flex min-h-64 items-center justify-center py-6">
                    {/* `empty` is a full panel (EmptyState); filtered swaps it. */}
                    {filtered?.active ? (
                        <FilteredEmptyState
                            onClear={filtered.onClear}
                            label={filtered.label}
                        />
                    ) : (
                        empty
                    )}
                </div>
            </TableCell>
        </TableRow>
    )

    const errorCell = (
        <TableRow className="hover:bg-transparent">
            <TableCell colSpan={columnCount} className="whitespace-normal">
                <div className="mx-auto max-w-xl px-4 py-6">
                    {errorCopy ? (
                        <PageError
                            register="blocked"
                            title={errorCopy.title}
                            message={errorCopy.message}
                            retryLabel={errorCopy.actionLabel}
                            onRetry={canRetry ? onRetry : undefined}
                        />
                    ) : null}
                </div>
            </TableCell>
        </TableRow>
    )

    const skeletonBody = (
        <>
            {Array.from({ length: skeletonRows }, (_, rowIndex) => (
                <TableRow
                    key={`skeleton-${String(rowIndex)}`}
                    className="hover:bg-transparent"
                >
                    {selection ? (
                        <TableCell className={bodyCellClass(1)} aria-hidden>
                            <Skeleton className="size-4 rounded" />
                        </TableCell>
                    ) : null}
                    {visible.map(({ column, priority }) => (
                        <TableCell
                            key={column.id}
                            className={bodyCellClass(priority)}
                        >
                            <Skeleton
                                className={cn(
                                    'h-3',
                                    priority === 1 ? 'w-2/3' : 'w-1/3'
                                )}
                            />
                        </TableCell>
                    ))}
                    {rowActions ? (
                        <TableCell className={bodyCellClass(1)}>
                            <Skeleton className="ml-auto h-3 w-12" />
                        </TableCell>
                    ) : null}
                </TableRow>
            ))}
        </>
    )

    const renderRow = (row: T, index: number) => {
        const detail = subRow?.(row)
        const selected = selection?.selected.has(rowKey(row)) ?? false
        const active = index === cursorIndex
        const selectableRow =
            selection?.isSelectable?.(row) ?? selection !== undefined
        const cells = visible.map(({ column, priority }) => {
            const priorityClass = bodyCellClass(priority, column.nowrap)
            return (
                <TableCell
                    key={column.id}
                    data-numeric={column.align === 'end' ? '' : undefined}
                    className={cn(priorityClass, column.className)}
                >
                    {column.cell(row)}
                </TableCell>
            )
        })

        return (
            <Fragment key={rowKey(row)}>
                <TableRow
                    ref={tableWindow.measureRow}
                    data-index={windowed ? index : undefined}
                    data-row-index={index}
                    data-cursor={active ? '' : undefined}
                    data-state={selected ? 'selected' : undefined}
                    className={
                        active
                            ? 'bg-muted/50 shadow-[inset_2px_0_0_0_var(--ring)]'
                            : undefined
                    }
                >
                    {selection ? (
                        <TableCell className={bodyCellClass(1)}>
                            <Checkbox
                                checked={selected}
                                disabled={!selectableRow}
                                aria-label={
                                    selection.rowLabel
                                        ? `Select ${selection.rowLabel(row)}`
                                        : `Select row ${rowKey(row)}`
                                }
                                onCheckedChange={(value) => {
                                    toggleRow(row, value === true)
                                }}
                            />
                        </TableCell>
                    ) : null}
                    {cells}
                    {rowActions ? (
                        <TableCell className={bodyCellClass(1)}>
                            <div
                                className="flex justify-end gap-1 [@media(pointer:coarse)]:gap-2"
                                data-row-actions=""
                            >
                                {rowActions(row)}
                            </div>
                        </TableCell>
                    ) : null}
                </TableRow>
                {/*
                 * An open detail is not measured: windowing keeps the row height
                 * estimate, so a panel that scrolls out of the window leaves the
                 * spacers one panel short (a gap at the very bottom). Measure the
                 * pair if a list keeps details open.
                 */}
                {detail ? (
                    <TableRow>
                        <TableCell
                            colSpan={columnCount}
                            className="bg-muted/40 whitespace-normal"
                        >
                            {detail}
                        </TableCell>
                    </TableRow>
                ) : null}
            </Fragment>
        )
    }

    /**
     * A spacer row stands in for the rows outside the window, so the scrollbar
     * keeps the full height. It carries no cell content and is hidden from the
     * accessibility tree — the row count comes from the table, not the DOM.
     */
    const spacer = (height: number, key: string) =>
        height > 0 ? (
            <TableRow
                key={key}
                aria-hidden
                className="border-0 hover:bg-transparent"
            >
                <TableCell
                    colSpan={columnCount}
                    className="p-0"
                    style={{ height }}
                />
            </TableRow>
        ) : null

    const bodyRows = [
        spacer(tableWindow.paddingStart, 'window-start'),
        ...tableWindow.indices.map((index) => {
            const row = rows[index]
            return row === undefined ? null : renderRow(row, index)
        }),
        spacer(tableWindow.paddingEnd, 'window-end'),
    ]

    // Cards are the `md` projection and stay one list; the browser skips the
    // off-screen articles (`content-visibility`) instead of laying out a
    // thousand of them.
    const cards =
        showCards && !isEmpty
            ? rows.map((row) => (
                  <article
                      key={rowKey(row)}
                      data-state={
                          selection?.selected.has(rowKey(row))
                              ? 'selected'
                              : undefined
                      }
                      className="border-border/70 bg-card rounded-lg border p-3"
                      style={{
                          contentVisibility: 'auto',
                          containIntrinsicSize: 'auto 6rem',
                      }}
                  >
                      <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                              {titleColumn ? titleColumn.cell(row) : null}
                          </div>
                          {statusColumn ? (
                              <div className="shrink-0">
                                  {statusColumn.cell(row)}
                              </div>
                          ) : null}
                      </div>
                      {factColumns.length > 0 ? (
                          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                              {factColumns.map(({ column }) => (
                                  <div key={column.id} className="min-w-0">
                                      <dt className="text-muted-foreground truncate">
                                          {column.header}
                                      </dt>
                                      <dd className="truncate">
                                          {column.cell(row)}
                                      </dd>
                                  </div>
                              ))}
                          </dl>
                      ) : null}
                      {rowActions ? (
                          <div className="mt-2 flex flex-wrap justify-end gap-1">
                              {rowActions(row)}
                          </div>
                      ) : null}
                  </article>
              ))
            : null

    const mobileState = showError ? null : showSkeleton ? (
        Array.from({ length: skeletonRows }, (_, index) => (
            <div
                key={`card-skeleton-${String(index)}`}
                aria-hidden
                className="border-border/70 bg-card space-y-2 rounded-lg border p-3"
            >
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
            </div>
        ))
    ) : showEmpty ? (
        filtered?.active ? (
            <FilteredEmptyState
                onClear={filtered.onClear}
                label={filtered.label}
            />
        ) : (
            empty
        )
    ) : null

    const onScrollKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.target !== event.currentTarget) return
        if (onCursorKeyDown(event)) return
        const element = event.currentTarget
        const pageStep = element.clientHeight * 0.9
        const scroll: Record<string, (() => void) | undefined> = {
            ArrowDown: () => {
                element.scrollBy({ top: 40 })
            },
            ArrowUp: () => {
                element.scrollBy({ top: -40 })
            },
            ArrowLeft: () => {
                element.scrollBy({ left: -40 })
            },
            ArrowRight: () => {
                element.scrollBy({ left: 40 })
            },
            PageDown: () => {
                element.scrollBy({ top: pageStep })
            },
            PageUp: () => {
                element.scrollBy({ top: -pageStep })
            },
            Home: () => {
                element.scrollTo({ top: 0 })
            },
            End: () => {
                element.scrollTo({ top: element.scrollHeight })
            },
        }
        const action = scroll[event.key]
        if (!action) return
        event.preventDefault()
        action()
    }

    return (
        <div
            className={cn('space-y-3', className)}
            data-density={density}
            data-pending={isFetching ? '' : undefined}
        >
            {showCards ? (
                <div
                    className={cn(
                        'grid gap-2 md:hidden',
                        showSkeleton &&
                            !skeletonVisible &&
                            'opacity-0 transition-opacity'
                    )}
                >
                    {showError ? (
                        <div className="px-1 py-4">
                            {errorCopy ? (
                                <PageError
                                    register="blocked"
                                    title={errorCopy.title}
                                    message={errorCopy.message}
                                    retryLabel={errorCopy.actionLabel}
                                    onRetry={canRetry ? onRetry : undefined}
                                />
                            ) : null}
                        </div>
                    ) : showEmpty ? (
                        <div className="min-h-64">{mobileState}</div>
                    ) : (
                        mobileState
                    )}
                    {cards}
                </div>
            ) : null}

            {showStale ? (
                <StaleMarker onRetry={canRetry ? onRetry : undefined} />
            ) : null}

            <div
                ref={setScrollport}
                role="region"
                aria-label={`${label} (scrolls horizontally)`}
                aria-busy={isFetching || undefined}
                tabIndex={0}
                onKeyDown={onScrollKeyDown}
                className={cn(
                    'focus-visible:outline-ring max-w-full overflow-auto rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2',
                    showCards && 'hidden md:block',
                    (stickyHeader || windowed) && 'max-h-[70dvh]',
                    isFetching && !showSkeleton && 'opacity-60 transition-opacity',
                    showSkeleton &&
                        !skeletonVisible &&
                        'opacity-0 transition-opacity',
                    density === 'compact'
                        ? '[--table-head-height:2rem] [--table-row-height:2rem]'
                        : '[--table-head-height:2.25rem] [--table-row-height:2.5rem]'
                )}
            >
                <Table
                    stickyHeader={stickyHeader || windowed}
                    containerClassName="max-h-none overflow-visible"
                >
                    <caption
                        className={cn(
                            captionHidden
                                ? 'sr-only'
                                : 'text-muted-foreground px-3 py-2 text-left text-sm'
                        )}
                    >
                        {caption ?? label}
                    </caption>
                    <TableHeader>
                        <TableRow>
                            {selection ? (
                                <TableHead
                                    className={cn(headCellClass(1), 'w-8 pr-0')}
                                    scope="col"
                                >
                                    <Checkbox
                                        aria-label={`Select all ${label.toLowerCase()}`}
                                        checked={
                                            allSelected
                                                ? true
                                                : selectedCount > 0
                                                  ? 'indeterminate'
                                                  : false
                                        }
                                        disabled={selectable.length === 0}
                                        onCheckedChange={(value) => {
                                            toggleAll(value === true)
                                        }}
                                    />
                                </TableHead>
                            ) : null}
                            {visible.map(({ column, priority }) => {
                                const sortable = Boolean(
                                    column.sortKey && onSortChange
                                )
                                const active =
                                    sort !== undefined &&
                                    column.sortKey === sort.key
                                const Icon = sortIcon(active, sort?.dir)
                                return (
                                    <TableHead
                                        key={column.id}
                                        scope="col"
                                        aria-sort={
                                            sortable
                                                ? active
                                                    ? sort.dir === 'asc'
                                                        ? 'ascending'
                                                        : 'descending'
                                                    : 'none'
                                                : undefined
                                        }
                                        className={cn(
                                            headCellClass(priority),
                                            column.align === 'end' &&
                                                'text-right',
                                            column.headerClassName
                                        )}
                                    >
                                        {sortable && column.sortKey ? (
                                            <button
                                                type="button"
                                                className={cn(
                                                    'hover:text-foreground focus-visible:ring-ring/60 inline-flex items-center gap-1 rounded-sm focus-visible:ring-2 focus-visible:outline-none',
                                                    active
                                                        ? 'text-foreground'
                                                        : 'text-muted-foreground'
                                                )}
                                                onClick={() => {
                                                    if (
                                                        !column.sortKey ||
                                                        !onSortChange
                                                    )
                                                        return
                                                    const nextDir =
                                                        active &&
                                                        sort.dir === 'asc'
                                                            ? 'desc'
                                                            : 'asc'
                                                    onSortChange({
                                                        key: column.sortKey,
                                                        dir: nextDir,
                                                    })
                                                }}
                                            >
                                                {column.header}
                                                <Icon
                                                    className="size-4"
                                                    aria-hidden
                                                />
                                            </button>
                                        ) : (
                                            column.header
                                        )}
                                    </TableHead>
                                )
                            })}
                            {rowActions ? (
                                <TableHead
                                    scope="col"
                                    className={cn(
                                        headCellClass(1),
                                        'text-right'
                                    )}
                                >
                                    {rowActionsHeader}
                                </TableHead>
                            ) : null}
                        </TableRow>
                    </TableHeader>
                    <TableBody ref={tableWindow.registerBody}>
                        {showError
                            ? errorCell
                            : showSkeleton
                              ? skeletonBody
                              : showEmpty
                                ? stateCell
                                : bodyRows}
                    </TableBody>
                </Table>
            </div>

            {pager ? <Pager pager={pager} /> : null}
        </div>
    )
}
