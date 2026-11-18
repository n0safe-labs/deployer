'use client'

import { useMemo } from 'react'

import { EmptyState } from '@/components/dashboard'
import { PageBody } from '@/components/dashboard/PageBody'
import { StaleMarker } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { DataTableShell } from '@/components/data-table/DataTableShell'
import { formatNumber } from '@/lib/format'
import { AuthDashboardDockerContainers } from '@/routes'

import { useDockerNode } from '../_components/docker-node-context'

import { activityColumns } from './_components/activity-columns'
import { ActivityLiveLine } from './_components/activity-live-line'
import { ActivitySheet } from './_components/activity-sheet'
import { ActivityToolbar } from './_components/activity-toolbar'
import {
    useActivityFeed,
    useSelectedActivity,
} from './_hooks/use-activity-feed'
import {
    filterActivities,
    hasActiveFilters,
} from './_utils/activity-filters'
import {
    ACTIVITY_PAGE_SIZE,
    activitySortDirection,
} from './_utils/activity-query'
import { useActivityQuery } from './_utils/use-activity-query'

/**
 * Engine activity: the ledger of what this node's Docker engine did, with the
 * live stream merged into the first page. The docker layout owns the page
 * header, so the body starts at the live line (AUDIT §4.1: one `h1`).
 */
export function DockerActivityView() {
    const { nodeName } = useDockerNode()
    const {
        params,
        setFilters,
        setSort,
        setPage,
        openEvent,
        closeEvent,
        clearFilters,
    } = useActivityQuery()
    const direction = activitySortDirection(params.sort)
    const feed = useActivityFeed({ page: params.page, direction })

    const filters = useMemo(
        () => ({
            q: params.q,
            kind: params.kind,
            severity: params.severity,
            status: params.status,
        }),
        [params.kind, params.q, params.severity, params.status]
    )
    const filtered = useMemo(
        () => filterActivities(feed.activities, filters),
        [feed.activities, filters]
    )
    const selection = useSelectedActivity(
        params.event === '' ? null : params.event,
        feed.activities
    )
    const columns = useMemo(() => activityColumns({ onOpen: openEvent }), [
        openEvent,
    ])
    const filtering = hasActiveFilters(filters)
    const windowCount = feed.activities.length

    return (
        <PageBody width="wide">
            <div className="space-y-3">
                <ActivityLiveLine
                    connection={feed.connection}
                    paused={feed.paused}
                    bufferedCount={feed.bufferedCount}
                    onTogglePause={feed.paused ? feed.resume : feed.pause}
                    onReconnect={feed.reconnect}
                />
                <ActivityToolbar filters={filters} onChange={setFilters} />
            </div>

            {feed.isLoading ? null : (
                <p className="text-muted-foreground text-xs tabular-nums">
                    {filtering
                        ? `${formatNumber(filtered.length)} of ${formatNumber(windowCount)} events in this window match · `
                        : `${formatNumber(windowCount)} events in this window · `}
                    {formatNumber(feed.total)} recorded on {nodeName}
                    {params.page === 1 && feed.liveCount > 0
                        ? ` · ${formatNumber(feed.liveCount)} live since load`
                        : ''}
                </p>
            )}

            {feed.error && windowCount > 0 ? (
                <StaleMarker
                    lastLoadedAt={<Time iso={feed.updatedAt} />}
                    onRetry={feed.refetch}
                />
            ) : null}

            <DataTableShell
                label={`Engine activity on ${nodeName}`}
                caption={`Engine events recorded on ${nodeName}, newest first.`}
                rows={filtered}
                columns={columns}
                rowKey={(activity) => activity.id}
                sort={{ key: 'occurredAt', dir: direction }}
                onSortChange={(next) => {
                    setSort(next.dir)
                }}
                pager={{
                    page: params.page,
                    pageSize: ACTIVITY_PAGE_SIZE,
                    total: feed.total,
                    onPageChange: setPage,
                }}
                mobileFamily="A"
                stickyHeader
                isLoading={feed.isLoading}
                isFetching={feed.isFetching}
                error={feed.error}
                onRetry={feed.refetch}
                empty={
                    <EmptyState
                        title="No engine activity recorded on this node yet"
                        reason="Events appear as containers start and stop, images are pulled, and networks or volumes change."
                        scope={`on ${nodeName}`}
                        action={{
                            label: 'Open containers',
                            href: AuthDashboardDockerContainers(),
                        }}
                    />
                }
                filtered={{
                    active: filtering,
                    onClear: clearFilters,
                    label: 'No event in this window matches these filters',
                }}
            />

            <ActivitySheet
                eventId={params.event === '' ? null : params.event}
                activity={selection.selected}
                isFetching={selection.isFetching}
                isError={selection.isError}
                onClose={closeEvent}
            />
        </PageBody>
    )
}
