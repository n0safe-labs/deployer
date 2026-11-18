'use client'

import { Search } from 'lucide-react'

import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import {
    ACTIVITY_KIND_OPTIONS,
    ACTIVITY_STATE_OPTIONS,
    activityStatePatch,
    activityStateValue,
    type ActivityFilters as ActivityFilterState,
} from '../_utils/activity-filters'

const SELECT_CLASS =
    'h-8 rounded-md border border-border/70 bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring'

/**
 * Search, resource kind, and the one state control that spans `severity` and
 * `status` (see `ACTIVITY_STATE_OPTIONS`). Filters are URL state, not local.
 */
export function ActivityToolbar({
    filters,
    onChange,
}: {
    filters: ActivityFilterState
    onChange: (patch: Partial<ActivityFilterState>) => void
}) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1 basis-56">
                <Search
                    className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4"
                    aria-hidden
                />
                <Input
                    type="search"
                    value={filters.q}
                    onChange={(event) => {
                        onChange({ q: event.target.value })
                    }}
                    className="h-8 pl-8"
                    placeholder="Search events, resources, errors…"
                    aria-label="Search activity"
                />
            </div>
            <select
                aria-label="Filter by resource kind"
                className={SELECT_CLASS}
                value={filters.kind}
                onChange={(event) => {
                    const next = ACTIVITY_KIND_OPTIONS.find(
                        (option) => option.value === event.target.value
                    )
                    if (next) onChange({ kind: next.value })
                }}
            >
                {ACTIVITY_KIND_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                        {option.label}
                    </option>
                ))}
            </select>
            <select
                aria-label="Filter by state"
                className={SELECT_CLASS}
                value={activityStateValue(filters)}
                onChange={(event) => {
                    const next = ACTIVITY_STATE_OPTIONS.find(
                        (option) => option.value === event.target.value
                    )
                    if (next) onChange(activityStatePatch(next.value))
                }}
            >
                {ACTIVITY_STATE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                        {option.label}
                    </option>
                ))}
            </select>
        </div>
    )
}
