'use client'

import { RefreshCw, Search, Trash2 } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import { DockerSavedViewSelect } from '../../_components/docker-operations-controls'
import {
    DockerActiveFilterChips,
    DockerExportActions,
    type FilterChip,
} from '../../_components/docker-page-utilities'
import {
    imageFilterConfig,
    type ImageSavedView,
    type ImageSortBy,
    type ImageSortDirection,
} from '../filter-config'

export interface ImagesFilterState {
    q: string
    view: ImageSavedView
    sortBy: ImageSortBy
    sortDirection: ImageSortDirection
}

const SELECT_CLASS =
    'h-9 rounded-md border border-border/70 bg-background/70 px-3 text-sm'

function isOption<T extends string>(
    options: readonly { value: T }[],
    value: string
): value is T {
    return options.some((option) => option.value === value)
}

export function ImagesToolbar({
    filters,
    onChange,
    onRefresh,
    isRefreshing,
    chips,
    exportRows,
    onPrune,
    pruneCount,
}: {
    filters: ImagesFilterState
    onChange: (patch: Partial<ImagesFilterState>) => void
    onRefresh: () => void
    isRefreshing: boolean
    chips: FilterChip[]
    exportRows: Record<string, unknown>[]
    onPrune: () => void
    pruneCount: number
}) {
    return (
        <div className="border-border/60 space-y-2 border-b px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 flex-1 basis-56">
                    <Search
                        className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4"
                        aria-hidden
                    />
                    <Input
                        type="search"
                        value={filters.q}
                        onChange={(event) => {
                            onChange({ q: event.target.value })
                        }}
                        placeholder="Search images or tags…"
                        aria-label="Search images"
                        className="border-border/70 bg-background/70 h-9 pl-9"
                    />
                </div>
                <DockerSavedViewSelect
                    storageKey="docker:images:saved-view"
                    value={filters.view}
                    onChange={(value) => {
                        if (isOption(imageFilterConfig.savedViewOptions, value))
                            onChange({ view: value })
                    }}
                    options={[...imageFilterConfig.savedViewOptions]}
                />
                <select
                    aria-label="Sort images by"
                    className={SELECT_CLASS}
                    value={filters.sortBy}
                    onChange={(event) => {
                        if (
                            isOption(
                                imageFilterConfig.sortByOptions,
                                event.target.value
                            )
                        )
                            onChange({ sortBy: event.target.value })
                    }}
                >
                    {imageFilterConfig.sortByOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </select>
                <select
                    aria-label="Sort direction"
                    className={SELECT_CLASS}
                    value={filters.sortDirection}
                    onChange={(event) => {
                        if (
                            isOption(
                                imageFilterConfig.sortDirectionOptions,
                                event.target.value
                            )
                        )
                            onChange({ sortDirection: event.target.value })
                    }}
                >
                    {imageFilterConfig.sortDirectionOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </select>
                <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={onPrune}
                >
                    <Trash2 aria-hidden />
                    Prune
                    {pruneCount > 0 ? (
                        <span className="text-muted-foreground">
                            ({pruneCount})
                        </span>
                    ) : null}
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={onRefresh}
                    disabled={isRefreshing}
                >
                    <RefreshCw
                        aria-hidden
                        className={
                            isRefreshing
                                ? 'animate-spin motion-reduce:animate-none'
                                : undefined
                        }
                    />
                    Refresh
                </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <DockerActiveFilterChips chips={chips} />
                <div className="ml-auto">
                    <DockerExportActions
                        filenameBase="docker-images"
                        rows={exportRows}
                    />
                </div>
            </div>
        </div>
    )
}
