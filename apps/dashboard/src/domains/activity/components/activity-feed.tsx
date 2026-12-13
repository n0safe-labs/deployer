'use client'

import type { ReactNode } from 'react'

import {
    Button,
    DeferredLoading,
    EmptyState,
    Pagination,
    Panel,
    PendingRegion,
    ReadError,
    SearchInput,
    Select,
    StaleMarker,
    TextInput,
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { listQueryParams } from '@/lib/url-state/search-params/list-query'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { useActivityList } from '../hooks'
import {
    ACTIVITY_KIND_OPTIONS,
    ACTIVITY_KIND_VALUES,
    ACTIVITY_PAGE_SIZE,
    activityActorLabel,
    activityKindLabel,
    activityTargetLabel,
    hasActiveActivityFilters,
    safeActivityHref,
} from '../models'

import type { ActivityFilterState } from '../models'

/**
 * The feed's URL state: the shared list grammar extended, never forked
 * (`from`, `to` and `page` come from `listQueryParams`; `kind` and `actor`
 * are this feed's own keys). A filter change resets `page` through
 * `resetKeys`; `page` itself pushes history like every list page.
 */
const ACTIVITY_LIST = {
    ...listQueryParams,
    kind: param.oneOf(ACTIVITY_KIND_VALUES, 'all'),
    actor: param.string(),
}

export interface ActivityFeedProps {
    projectId: string
    /** Section heading; defaults to "Activity". */
    title?: string
}

/**
 * One project's activity feed, newest first.
 *
 * Rows are written only by the recorder (a posted comment today; the
 * deployment, service, member and config writers are integration work, so
 * those kinds may legitimately be absent). The feed therefore renders an
 * honest empty state and never fabricates rows. A failed refetch keeps the
 * stale rows under a `StaleMarker`; a failed first read is a `ReadError`.
 */
export function ActivityFeed({ projectId, title }: ActivityFeedProps) {
    const { state, set } = useUrlState(ACTIVITY_LIST, {
        resetKeys: ['page'],
    })
    const filters: ActivityFilterState = {
        kind: state.kind,
        actor: state.actor,
        from: state.from,
        to: state.to,
        page: state.page,
    }
    const filtersActive = hasActiveActivityFilters(filters)
    const query = useActivityList(projectId, filters)

    const data = query.data
    const items = data?.items ?? []
    const total = data?.total ?? 0
    const page = filters.page
    const offset = (page - 1) * ACTIVITY_PAGE_SIZE

    const retry = () => void query.refetch()
    const clearFilters = () => {
        set({ kind: 'all', actor: '', from: '', to: '', page: 1 })
    }

    let body: ReactNode
    if (projectId === '') {
        body = (
            <div className="p-4">
                <p className="text-muted-foreground text-sm">
                    This project is not known here yet, so its activity cannot
                    be read.
                </p>
            </div>
        )
    } else if (query.isPending) {
        body = (
            <div className="p-4">
                <DeferredLoading busy shape="detail" rows={4} />
            </div>
        )
    } else if (query.isError && data === undefined) {
        body = (
            <div className="p-4">
                <ReadError
                    what="the activity feed"
                    details={errorMessage(query.error)}
                    onRetry={retry}
                />
            </div>
        )
    } else if (items.length === 0) {
        body = filtersActive ? (
            <EmptyState
                title="No activity matches these filters"
                hint="Change the kind, actor or window, or clear the filters to see the whole feed."
                action={<Button onClick={clearFilters}>Clear filters</Button>}
            />
        ) : (
            <EmptyState
                title="No activity in this project yet"
                hint="Deployments, services, members, config changes and comments appear here as they happen. An empty feed means nothing has been recorded for this project yet."
            />
        )
    } else {
        body = (
            <PendingRegion pending={query.isFetching}>
                <ul className="divide-border divide-y">
                    {items.map((event) => {
                        const href = safeActivityHref(event.href)
                        const target = activityTargetLabel(event)
                        return (
                            <li
                                key={event.id}
                                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"
                            >
                                <div className="min-w-0 space-y-1">
                                    <p className="text-sm">
                                        <span className="font-medium">
                                            {activityActorLabel(event)}
                                        </span>{' '}
                                        <span className="text-muted-foreground">
                                            · {activityKindLabel(event.kind)}
                                            {target !== null
                                                ? ` · ${target}`
                                                : ''}
                                        </span>
                                    </p>
                                    {event.detail !== null ? (
                                        <p className="text-muted-foreground text-sm">
                                            {event.detail}
                                        </p>
                                    ) : null}
                                    {target === null ? (
                                        <p className="text-muted-foreground font-mono text-xs">
                                            {watchKindWordFor(
                                                event.resourceKind
                                            )}{' '}
                                            {event.resourceId}
                                        </p>
                                    ) : null}
                                </div>
                                <div className="flex items-center gap-4 text-sm">
                                    <span className="text-muted-foreground">
                                        <Time value={event.createdAt} />
                                    </span>
                                    {href !== null ? (
                                        <AppLink
                                            href={href}
                                            className="text-primary font-medium hover:underline"
                                        >
                                            Open
                                        </AppLink>
                                    ) : null}
                                </div>
                            </li>
                        )
                    })}
                </ul>
            </PendingRegion>
        )
    }

    return (
        <Panel
            title={title ?? 'Activity'}
            meta={data === undefined ? undefined : String(total)}
            description="What has happened in this project, newest first. Reads refresh when this page opens or gains focus, and after a write — never on a timer."
        >
            <div className="border-border space-y-3 border-b px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                    <Select
                        aria-label="Kind"
                        value={state.kind}
                        onValueChange={(next) => {
                            set({
                                kind: next as (typeof ACTIVITY_KIND_OPTIONS)[number]['value'],
                            })
                        }}
                        options={ACTIVITY_KIND_OPTIONS.map((option) => ({
                            value: option.value,
                            label: option.label,
                        }))}
                    />
                    <SearchInput
                        className="max-w-xs"
                        aria-label="Actor user id"
                        placeholder="Actor user id"
                        value={state.actor}
                        onValueChange={(actor) => {
                            set({ actor })
                        }}
                        debounceMs={250}
                    />
                    <TextInput
                        aria-label="From date"
                        type="date"
                        value={state.from}
                        onChange={(event) => {
                            set({ from: event.target.value })
                        }}
                    />
                    <TextInput
                        aria-label="To date"
                        type="date"
                        value={state.to}
                        onChange={(event) => {
                            set({ to: event.target.value })
                        }}
                    />
                    {filtersActive ? (
                        <Button variant="secondary" onClick={clearFilters}>
                            Clear filters
                        </Button>
                    ) : null}
                </div>
                {query.isError && data !== undefined ? (
                    <StaleMarker since={query.errorUpdatedAt} onRetry={retry} />
                ) : null}
            </div>
            {body}
            {data !== undefined && total > 0 ? (
                <div className="border-border border-t">
                    <Pagination
                        offset={offset}
                        limit={ACTIVITY_PAGE_SIZE}
                        total={total}
                        disabled={query.isFetching}
                        onOffsetChange={(nextOffset) => {
                            set({
                                page:
                                    Math.floor(
                                        nextOffset / ACTIVITY_PAGE_SIZE
                                    ) + 1,
                            })
                        }}
                    />
                </div>
            ) : null}
        </Panel>
    )
}

function watchKindWordFor(resourceKind: string): string {
    switch (resourceKind) {
        case 'project':
            return 'Project'
        case 'service':
            return 'Service'
        case 'release':
            return 'Release'
        case 'incident':
            return 'Incident'
        case 'deployment':
            return 'Deployment'
        case 'environment':
            return 'Environment'
        default:
            return 'Resource'
    }
}
