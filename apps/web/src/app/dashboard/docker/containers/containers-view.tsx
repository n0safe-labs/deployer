'use client'

import { useCallback, useMemo } from 'react'

import { EmptyState, PageFrame, StatusDot } from '@/components/dashboard'
import { StaleMarker } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { useTableSelection } from '@/components/data-table/use-table-selection'
import { useDockerRuntimeSseState } from '@/domains/docker/hooks'
import { formatNumber } from '@/lib/format'
import { formatSort, parseSort, resolveView, useListQuery } from '@/lib/query'
import { AuthDashboardProjects } from '@/routes'

import { useDockerNode } from '../_components/docker-node-context'
import { ContainersActionConfirm } from './_components/containers-action-confirm'
import { ContainersBulkBar } from './_components/containers-bulk-bar'
import { ContainersTable } from './_components/containers-table'
import { ContainersToolbar } from './_components/containers-toolbar'
import { SharedDaemonNotice } from './_components/shared-daemon-notice'
import { useContainerActions } from './_hooks/use-container-actions'
import { useContainersData } from './_hooks/use-containers-data'
import {
    CONTAINER_ACTION_IDS,
    CONTAINER_ACTION_META,
    CONTAINER_LIST_QUERY_SCHEMA,
    CONTAINER_PAGE_SIZE,
    CONTAINER_VIEWS,
    isContainerSortKey,
} from './_models/container-list.model'
import {
    actionTargets,
    filterContainerRows,
    hasActiveFilters,
    pageOf,
    sortContainerRows,
    summarizeContainers,
} from './_utils/container-rows'

import type {
    ContainerAction,
    ContainerListQuery,
    ContainerSortKey,
} from './_models/container-list.model'

/**
 * Containers — the live inventory of this node's Docker engine. The URL is the
 * only filter state (`lib/query` grammar): search, status, environment,
 * ownership, the attention toggle, sort and page. One page size, 50; the live
 * snapshot is authoritative, so paging reports the filtered total rather than a
 * second read.
 */
export function ContainersView() {
    const { params: urlParams, set } = useListQuery(
        CONTAINER_LIST_QUERY_SCHEMA,
        { mode: 'inventory' }
    )
    // `?view=` is resolved against this list's schema, read-only: the URL keeps
    // the slug, the snapshot is filtered by the params (`wave-4/22 §3.4`).
    const view = useMemo(
        () =>
            resolveView(
                CONTAINER_VIEWS,
                urlParams.view,
                CONTAINER_LIST_QUERY_SCHEMA
            ),
        [urlParams.view]
    )
    const query = useMemo(
        () => (view === null ? urlParams : { ...urlParams, ...view.params }),
        [urlParams, view]
    )
    // A facet edit leaves the preset: the view is cleared in the same write.
    const setQuery = useCallback(
        (patch: Partial<ContainerListQuery>) => {
            const orderingOnly = Object.keys(patch).every(
                (key) => key === 'sort' || key === 'page'
            )
            set(
                orderingOnly || 'view' in patch
                    ? patch
                    : { ...patch, view: '' }
            )
        },
        [set]
    )
    const sse = useDockerRuntimeSseState()
    // The fleet read is already in the docker layout (`DockerScopeNotice`); the
    // empty state names the same node the header does.
    const { nodeName } = useDockerNode()

    const data = useContainersData()
    const { rows: allRows, refetch } = data

    const statuses = useMemo(
        () => [...new Set(allRows.map((row) => row.status))].sort(),
        [allRows]
    )
    const environments = useMemo(
        () =>
            [
                ...new Set(
                    allRows.flatMap((row) =>
                        row.environment ? [row.environment] : []
                    )
                ),
            ].sort(),
        [allRows]
    )

    const filtered = filterContainerRows(allRows, {
        q: query.q,
        status: query.status,
        env: query.env,
        ownership: query.ownership,
        attention: query.attention,
    })
    const filtersActive = hasActiveFilters(query)
    const summary = useMemo(() => summarizeContainers(filtered), [filtered])

    /**
     * Selection lives in `?sel=` (`wave-4/21 §3`): it survives reload and Back,
     * and the read prunes it. The mutation is per container, so a selection is
     * capped instead of being sent as a predicate.
     */
    const availableIds = useMemo(
        () => new Set(allRows.map((row) => row.id)),
        [allRows]
    )
    const writeSelection = useCallback(
        (ids: string[]) => {
            set({ sel: ids })
        },
        [set]
    )
    const selection = useTableSelection({
        ids: query.sel,
        onChange: writeSelection,
        available: availableIds,
    })

    const parsedSort = parseSort(query.sort)
    const sortKey: ContainerSortKey =
        parsedSort !== null && isContainerSortKey(parsedSort.key)
            ? parsedSort.key
            : 'attention'
    const sortDirection = parsedSort?.direction ?? 'asc'
    const sorted = useMemo(
        () => sortContainerRows(filtered, sortKey, sortDirection),
        [filtered, sortKey, sortDirection]
    )
    const pageCount = Math.max(
        1,
        Math.ceil(filtered.length / CONTAINER_PAGE_SIZE)
    )
    const page = Math.min(Math.max(1, query.page), pageCount)
    const pageRows = pageOf(sorted, page, CONTAINER_PAGE_SIZE)

    // Selection only counts rows still visible: a filter change must not leave
    // invisible containers inside a bulk action. It is not limited to the page.
    const selectedRows = useMemo(
        () => filtered.filter((row) => selection.selected.has(row.id)),
        [filtered, selection.selected]
    )

    const removeFromSelection = useCallback(
        (ids: string[]) => {
            selection.setSelected(
                new Set(
                    [...selection.selected].filter((id) => !ids.includes(id))
                )
            )
        },
        [selection]
    )
    // A failed refresh is a read failure: the table's own error row reports it
    // (§3.4 — no toast without a mutation).
    const refresh = useCallback(async () => {
        await refetch().catch(() => undefined)
    }, [refetch])

    const actions = useContainerActions({
        onSettled: refresh,
        onRemoved: removeFromSelection,
    })

    const applicableCounts = useMemo(() => {
        const counts: Partial<Record<ContainerAction, number>> = {}
        for (const action of CONTAINER_ACTION_IDS) {
            if (CONTAINER_ACTION_META[action].bulk)
                counts[action] = actionTargets(action, selectedRows).length
        }
        return counts
    }, [selectedRows])

    const exportRows = useMemo(
        () =>
            filtered.map((row) => ({ ...row, ports: row.ports.join(' ') })),
        [filtered]
    )

    const clearAllFilters = () => {
        setQuery({
            q: '',
            status: '',
            env: '',
            ownership: '',
            attention: false,
            view: '',
            page: 1,
        })
    }

    const handleSort = (key: ContainerSortKey, direction: 'asc' | 'desc') => {
        setQuery({ sort: formatSort(key, direction) })
    }

    const selectAllMatching = () => {
        selection.selectAllMatching(filtered.map((row) => row.id))
    }

    // A count read while the engine has not answered is unknown, not zero.
    const countPending =
        data.isLoading || (data.hasError && allRows.length === 0)
    const count = (value: number) =>
        countPending ? '—' : formatNumber(value)

    return (
        <PageFrame
            template="list"
            eyebrow="Docker"
            title="Containers"
            description="Every container on this node's Docker engine, live from the runtime event stream."
        >
            <div>
                <ContainersToolbar
                    query={query}
                    statuses={statuses}
                    environments={environments}
                    exportRows={exportRows}
                    filtersActive={filtersActive}
                    isRefreshing={data.isRefreshing}
                    onQueryChange={setQuery}
                    onViewChange={(slug) => {
                        setQuery({ view: slug })
                    }}
                    onClearFilters={clearAllFilters}
                    onRefresh={() => {
                        void refresh()
                    }}
                />

                <SharedDaemonNotice ownership={query.ownership} />

                <ContainersBulkBar
                    selectedCount={selectedRows.length}
                    matchingCount={filtered.length}
                    maxSelection={selection.cap}
                    applicableCounts={applicableCounts}
                    busy={actions.isBusy}
                    onAction={(action) => {
                        actions.request(action, selectedRows)
                    }}
                    onSelectAllMatching={selectAllMatching}
                    onClearSelection={selection.clear}
                />

                {data.hasError && allRows.length > 0 ? (
                    <div className="px-3 pt-2">
                        <StaleMarker
                            lastLoadedAt={
                                data.lastSyncedAt ? (
                                    <Time iso={data.lastSyncedAt} />
                                ) : undefined
                            }
                            onRetry={() => {
                                void refresh()
                            }}
                        />
                    </div>
                ) : null}

                <ContainersTable
                    rows={pageRows}
                    selectedIds={selection.selected}
                    sort={{ key: sortKey, dir: sortDirection }}
                    isLoading={data.isLoading}
                    isFetching={data.isRefreshing}
                    error={data.hasError ? data.error : undefined}
                    onRetry={() => {
                        void refresh()
                    }}
                    empty={
                        <EmptyState
                            title="No containers on this node"
                            reason="Containers started by Docker or by a deployment show up here as soon as they exist. Deploy a service, or start one directly on the engine."
                            scope={`on ${nodeName}`}
                            action={{
                                label: 'Open projects',
                                href: AuthDashboardProjects(),
                            }}
                        />
                    }
                    filtered={{
                        active: filtersActive,
                        onClear: clearAllFilters,
                    }}
                    page={page}
                    pageSize={CONTAINER_PAGE_SIZE}
                    total={filtered.length}
                    actionsDisabled={actions.isBusy}
                    onSelectionChange={selection.setSelected}
                    onSortChange={handleSort}
                    onPageChange={(page) => {
                        setQuery({ page })
                    }}
                    onAction={(action, rows) => {
                        actions.request(action, rows)
                    }}
                />

                <div className="border-border/60 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-1 pt-2 text-xs">
                    <span className="text-muted-foreground flex items-center gap-1.5">
                        <StatusDot
                            tone={
                                sse.status === 'connected'
                                    ? 'live'
                                    : sse.status === 'error'
                                      ? 'danger'
                                      : 'pending'
                            }
                        />
                        {sse.status === 'connected'
                            ? 'Live updates on'
                            : sse.status === 'connecting'
                              ? 'Connecting to live updates…'
                              : 'Live updates stopped — use Refresh'}
                    </span>
                    <span className="text-muted-foreground">
                        {filtersActive ? 'Matching' : 'Containers'}{' '}
                        <span className="text-foreground tabular-nums">
                            {count(summary.total)}
                        </span>
                    </span>
                    <span className="text-muted-foreground">
                        Running{' '}
                        <span className="text-foreground tabular-nums">
                            {count(summary.running)}
                        </span>
                    </span>
                    <span className="text-muted-foreground">
                        Stopped{' '}
                        <span className="text-foreground tabular-nums">
                            {count(summary.stopped)}
                        </span>
                    </span>
                    <span className="text-muted-foreground">
                        Unhealthy{' '}
                        <span className="text-foreground tabular-nums">
                            {count(summary.unhealthy)}
                        </span>
                    </span>
                </div>
            </div>

            <ContainersActionConfirm
                request={actions.confirmation}
                pending={actions.isBusy}
                onConfirm={actions.confirm}
                onCancel={actions.cancel}
            />
        </PageFrame>
    )
}
