'use client'

import { Fragment, type ReactNode } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { FilteredEmptyState } from '@/components/dashboard/EmptyState'
import { TableSkeleton } from '@/components/dashboard/Skeletons'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import { cn } from '@/lib/utils'

/**
 * One column of a `DataTableShell`. Values are rendered by the caller; the shell
 * owns the chrome (sorting, filtering and URL state are the caller's business,
 * so this file never reads the router).
 */
export type DataTableColumn<T> = {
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
}

export type DataTableShellProps<T> = {
    /** Accessible name of the scroll region; also the table caption. */
    label: string
    rows: readonly T[]
    columns: readonly DataTableColumn<T>[]
    rowKey: (row: T) => string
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
    skeletonRows?: number
    className?: string
}

/**
 * The one table renderer for list pages: labelled focusable scroll region,
 * sticky header, and the four states (loading, error, empty, filtered-empty)
 * declared once instead of re-invented per route.
 */
export function DataTableShell<T>({
    label,
    rows,
    columns,
    rowKey,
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
    skeletonRows = 6,
    className,
}: DataTableShellProps<T>) {
    const columnCount = columns.length + (rowActions ? 1 : 0)
    const isEmpty = rows.length === 0

    return (
        <div className={cn('space-y-3', className)}>
            {error && isEmpty ? (
                <div
                    role="alert"
                    className="border-destructive/40 bg-destructive/5 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3"
                >
                    <div>
                        <p className="text-sm font-medium">
                            Could not load {label.toLowerCase()}.
                        </p>
                        <p className="text-muted-foreground text-sm">
                            {getErrorMessage(error)}
                        </p>
                    </div>
                    {onRetry ? (
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={onRetry}
                        >
                            Try again
                        </Button>
                    ) : null}
                </div>
            ) : isLoading && isEmpty ? (
                <TableSkeleton
                    rows={skeletonRows}
                    columns={columnCount}
                    label={`Loading ${label.toLowerCase()}…`}
                />
            ) : isEmpty ? (
                filtered?.active ? (
                    <FilteredEmptyState
                        onClear={filtered.onClear}
                        label={filtered.label}
                    />
                ) : (
                    empty
                )
            ) : (
                <div
                    role="region"
                    aria-label={`${label} (scrolls horizontally)`}
                    aria-busy={isFetching || undefined}
                    tabIndex={0}
                    className={cn(
                        'focus-visible:outline-ring max-w-full overflow-auto rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2',
                        stickyHeader && 'max-h-[70vh]'
                    )}
                >
                    <Table
                        stickyHeader={stickyHeader}
                        containerClassName="overflow-visible"
                    >
                        <caption className="sr-only">{label}</caption>
                        <TableHeader>
                            <TableRow>
                                {columns.map((column) => (
                                    <TableHead
                                        key={column.id}
                                        className={cn(
                                            column.align === 'end' &&
                                                'text-right',
                                            column.headerClassName
                                        )}
                                    >
                                        {column.header}
                                    </TableHead>
                                ))}
                                {rowActions ? (
                                    <TableHead className="text-right">
                                        {rowActionsHeader}
                                    </TableHead>
                                ) : null}
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {rows.map((row) => {
                                const detail = subRow?.(row)
                                return (
                                    <Fragment key={rowKey(row)}>
                                        <TableRow>
                                            {columns.map((column) => (
                                                <TableCell
                                                    key={column.id}
                                                    data-numeric={
                                                        column.align === 'end'
                                                            ? ''
                                                            : undefined
                                                    }
                                                    className={cn(
                                                        // The vendor cell defaults to `nowrap`; a list cell
                                                        // wraps so the region does not scroll for prose.
                                                        'whitespace-normal',
                                                        column.nowrap &&
                                                            'whitespace-nowrap',
                                                        column.className
                                                    )}
                                                >
                                                    {column.cell(row)}
                                                </TableCell>
                                            ))}
                                            {rowActions ? (
                                                <TableCell className="text-right">
                                                    <div className="flex justify-end gap-1">
                                                        {rowActions(row)}
                                                    </div>
                                                </TableCell>
                                            ) : null}
                                        </TableRow>
                                        {detail ? (
                                            <TableRow>
                                                <TableCell
                                                    colSpan={columnCount}
                                                    className="bg-muted/40"
                                                >
                                                    {detail}
                                                </TableCell>
                                            </TableRow>
                                        ) : null}
                                    </Fragment>
                                )
                            })}
                        </TableBody>
                    </Table>
                </div>
            )}
        </div>
    )
}
