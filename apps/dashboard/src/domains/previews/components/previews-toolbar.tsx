'use client'

import { SearchInput, SegmentedControl } from '@deployer/ui/dashboard'

import type { PreviewRow } from '../mock-data'
import type { ReactNode } from 'react'

export const STATUS_FILTERS = ['all', 'live', 'building', 'failed', 'expired'] as const
export type StatusFilter = (typeof STATUS_FILTERS)[number]

const LABEL: Record<StatusFilter, string> = {
    all: 'All',
    live: 'Live',
    building: 'Building',
    failed: 'Failed',
    expired: 'Expired',
}

export function filterPreviews(
    rows: readonly PreviewRow[],
    query: string,
    status: StatusFilter
): PreviewRow[] {
    const needle = query.trim().toLowerCase()
    return rows.filter((row) => {
        if (status !== 'all' && row.status !== status) return false
        if (needle === '') return true
        return [row.host, row.serviceName, row.projectName ?? '', row.branch ?? '', row.prNumber === null ? '' : `#${String(row.prNumber)}`]
            .join(' ')
            .toLowerCase()
            .includes(needle)
    })
}

/** Search, status filter and one slot for the page's primary action. */
export function PreviewsToolbar({
    query,
    onQueryChange,
    status,
    onStatusChange,
    children,
}: {
    query: string
    onQueryChange: (next: string) => void
    status: StatusFilter
    onStatusChange: (next: StatusFilter) => void
    children?: ReactNode
}) {
    return (
        <div className="flex flex-wrap items-center gap-3">
            <SearchInput
                className="w-full sm:max-w-xs"
                aria-label="Search previews"
                placeholder="Search by address, branch or service"
                value={query}
                onValueChange={onQueryChange}
                debounceMs={200}
            />
            <SegmentedControl
                aria-label="Preview status"
                size="sm"
                value={status}
                onValueChange={(next) => {
                    onStatusChange(STATUS_FILTERS.find((entry) => entry === next) ?? 'all')
                }}
                options={STATUS_FILTERS.map((entry) => ({ value: entry, label: LABEL[entry] }))}
            />
            {children === undefined ? null : <div className="ml-auto flex items-center gap-2">{children}</div>}
        </div>
    )
}
