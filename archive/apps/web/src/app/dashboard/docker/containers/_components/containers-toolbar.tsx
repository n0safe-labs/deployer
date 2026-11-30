'use client'

import { RefreshCw, Search, TriangleAlert } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import { environmentLabel, statusLabel } from '@/components/dashboard'
import { SavedViewPicker } from '@/components/dashboard/filters/SavedViewPicker'

import { DockerExportActions } from '../../_components/docker-page-utilities'

import {
    CONTAINER_VIEWS,
    type ContainerListQuery,
} from '../_models/container-list.model'
import type { ReactNode } from 'react'

function FilterSelect({
    label,
    value,
    onChange,
    children,
}: {
    label: string
    value: string
    onChange: (value: string) => void
    children: ReactNode
}) {
    return (
        <select
            aria-label={label}
            className="border-border/70 bg-background/70 focus-visible:ring-ring/60 h-8 rounded-md border px-2 text-[0.8125rem] focus-visible:ring-2 focus-visible:outline-none"
            value={value}
            onChange={(event) => {
                onChange(event.target.value)
            }}
        >
            {children}
        </select>
    )
}

/**
 * Search, the three narrowing filters, the attention toggle and the two actions.
 * Filters live in the URL through `onQueryChange`; there is no quick-view pill
 * (the attention toggle is the only one that `status` cannot express).
 */
export function ContainersToolbar({
    query,
    statuses,
    environments,
    exportRows,
    filtersActive,
    isRefreshing,
    onQueryChange,
    onViewChange,
    onClearFilters,
    onRefresh,
}: {
    query: ContainerListQuery
    statuses: readonly string[]
    environments: readonly string[]
    exportRows: Record<string, unknown>[]
    filtersActive: boolean
    isRefreshing: boolean
    onQueryChange: (patch: Partial<ContainerListQuery>) => void
    onViewChange: (slug: string) => void
    onClearFilters: () => void
    onRefresh: () => void
}) {
    return (
        <div className="border-border/60 bg-background/70 flex flex-wrap items-center gap-2 border-b px-3 py-2">
            <div className="relative min-w-52 flex-1 sm:max-w-xs">
                <Search
                    className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4"
                    aria-hidden
                />
                <Input
                    type="search"
                    aria-label="Search containers"
                    value={query.q}
                    onChange={(event) => {
                        onQueryChange({ q: event.target.value })
                    }}
                    className="h-8 pl-8"
                    placeholder="Search name, image, ID…"
                />
            </div>
            <FilterSelect
                label="Filter by status"
                value={query.status}
                onChange={(status) => {
                    onQueryChange({ status })
                }}
            >
                <option value="">All statuses</option>
                {statuses.map((status) => (
                    <option key={status} value={status}>
                        {statusLabel(status)}
                    </option>
                ))}
            </FilterSelect>
            <FilterSelect
                label="Filter by environment"
                value={query.env}
                onChange={(environment) => {
                    onQueryChange({ env: environment })
                }}
            >
                <option value="">All environments</option>
                {environments.map((environment) => (
                    <option key={environment} value={environment}>
                        {environmentLabel(environment)}
                    </option>
                ))}
            </FilterSelect>
            <FilterSelect
                label="Filter by who manages the container"
                value={query.ownership}
                onChange={(ownership) => {
                    if (
                        ownership === 'deployment_service' ||
                        ownership === 'orphan' ||
                        ownership === ''
                    )
                        onQueryChange({ ownership })
                }}
            >
                <option value="">Managed and unmanaged</option>
                <option value="deployment_service">
                    Managed by a deployment
                </option>
                <option value="orphan">Unmanaged</option>
            </FilterSelect>
            <Button
                type="button"
                size="sm"
                variant={query.attention ? 'secondary' : 'ghost'}
                aria-pressed={query.attention}
                onClick={() => {
                    onQueryChange({ attention: !query.attention })
                }}
            >
                <TriangleAlert aria-hidden />
                Needs attention
            </Button>
            <SavedViewPicker
                registry={CONTAINER_VIEWS}
                value={query.view}
                onChange={onViewChange}
            />
            {filtersActive ? (
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onClearFilters}
                >
                    Clear filters
                </Button>
            ) : null}

            <div className="ml-auto flex flex-wrap items-center gap-2">
                <DockerExportActions
                    compact
                    filenameBase="docker-containers"
                    rows={exportRows}
                />
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isRefreshing}
                    onClick={onRefresh}
                >
                    <RefreshCw aria-hidden />
                    Refresh
                </Button>
            </div>
        </div>
    )
}
