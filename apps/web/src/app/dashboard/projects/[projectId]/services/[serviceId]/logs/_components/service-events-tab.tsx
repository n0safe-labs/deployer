'use client'

import {
    Check,
    Copy,
    Pause,
    Play,
    ScrollText,
    Search,
    WrapText,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Toggle } from '@n0safe-labs/ui/components/shadcn/toggle'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { DockerSelectionToggle } from '@/app/dashboard/docker/_components/docker-page-utilities'
import {
    EmptyState,
    FilteredEmptyState,
    StreamReconnectBanner,
} from '@/components/dashboard'
import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import {
    useDockerContainerList,
    useDockerDeploymentList,
} from '@/domains/docker/hooks'
import { useMeshSseState } from '@/domains/mesh/hooks'
import { formatClock } from '@/lib/format/date'
import { AuthDashboardProjectsProjectIdServicesServiceIdLogs } from '@/routes'
import { useParams } from '@/routes/hooks'

import { InlineError } from '../../../../../_components/workload/WorkloadStates'
import {
    filterServiceActivity,
    formatActivityLines,
    projectServiceActivity,
    type DeploymentLite,
    type DockerContainerLite,
    type ServiceLogLine,
} from '../_utils/service-activity'

import {
    eventSource,
    eventSourceParam,
    replicaSelection,
    serviceLogsQuerySchema,
} from '../_models/service-logs-query'

import { ReplicaSidebar } from './replica-sidebar'

export const LIST_INPUT = {
    query: {
        limit: 300,
        offset: 0,
    },
} as const

export function ServiceEventsTab() {
    const params = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdLogs
    )
    const projectId = params.projectId
    const serviceId = params.serviceId
    const logsViewportRef = useRef<HTMLDivElement | null>(null)

    const [query, setQuery] = useSafeQueryParamStatesFromZod(
        serviceLogsQuerySchema,
        { history: 'replace' }
    )
    const logsSearchTerm = query.q
    const replicaSearchTerm = query.replica
    const logsSourceFilter = eventSource(query.source)
    const [selectedReplicaNames, setSelectedReplicaNames] = useState<
        Set<string>
    >(new Set())
    const [selectionTouched, setSelectionTouched] = useState(false)
    const [isPaused, setIsPaused] = useState(false)
    const [isAutoScroll, setIsAutoScroll] = useState(true)
    const [isWrapEnabled, setIsWrapEnabled] = useState(true)
    const [fontSizePx, setFontSizePx] = useState(12)
    const [pausedSnapshot, setPausedSnapshot] = useState<
        ServiceLogLine[] | null
    >(null)
    const [clearedAt, setClearedAt] = useState<number | null>(null)
    const [copied, setCopied] = useState(false)

    const {
        data: deploymentData,
        isLoading: deploymentLoading,
        error: deploymentError,
        refetch: refetchDeployments,
    } = useDockerDeploymentList(LIST_INPUT)
    const { data: containerData, isLoading: containerLoading } =
        useDockerContainerList(LIST_INPUT)
    const {
        state: meshState,
        status: meshSseStatus,
        lastError: meshSseError,
    } = useMeshSseState()

    // ── Derived state (ALL hooks MUST run unconditionally — no early returns
    //    before them, or React throws "Rendered more hooks than during the
    //    previous render" which corrupts the hook order and lets queries fire
    //    with template `:id` params). ──────────────────────────────────────────
    const allContainers = useMemo(
        () => (containerData?.data ?? []) as DockerContainerLite[],
        [containerData?.data]
    )
    const allDeployments = useMemo(
        () => (deploymentData?.data ?? []) as DeploymentLite[],
        [deploymentData?.data]
    )

    const serviceContainers = useMemo(() => {
        return allContainers
            .filter(
                (container: DockerContainerLite) =>
                    container.projectId === projectId &&
                    container.serviceId === serviceId
            )
            .sort((a: DockerContainerLite, b: DockerContainerLite) =>
                a.name.localeCompare(b.name)
            )
    }, [allContainers, projectId, serviceId])

    const replicaNames = useMemo(
        () =>
            serviceContainers.map(
                (container: DockerContainerLite) => container.name
            ),
        [serviceContainers]
    )

    // Empty means "all". A name no current container carries is still a filter:
    // the list shows the filtered empty state with a working Clear, never every
    // row under a select that silently disagrees with the URL.
    const logsReplicaFilter =
        query.replicaId === '' ? 'all' : query.replicaId

    const filteredReplicaNames = useMemo(() => {
        const normalized = replicaSearchTerm.trim().toLowerCase()
        if (!normalized) return replicaNames
        return replicaNames.filter((name: string) =>
            name.toLowerCase().includes(normalized)
        )
    }, [replicaNames, replicaSearchTerm])

    const preselectedReplicaNames = useMemo(() => {
        const requestedReplicas = replicaSelection(query.replicas)
        if (requestedReplicas.length === 0) return new Set<string>()

        const available = new Set(replicaNames)
        return new Set(requestedReplicas.filter((name) => available.has(name)))
    }, [replicaNames, query.replicas])

    const effectiveSelectedReplicaNames = selectionTouched
        ? selectedReplicaNames
        : preselectedReplicaNames

    const logs = useMemo(
        () =>
            projectServiceActivity({
                deployments: allDeployments,
                serviceContainers,
                meshState,
                meshSseStatus,
                serviceId,
            }),
        [allDeployments, meshSseStatus, meshState, serviceContainers, serviceId]
    )

    const filteredLogs = useMemo(
        () =>
            filterServiceActivity(logs, {
                searchTerm: logsSearchTerm,
                source: logsSourceFilter,
                replica: logsReplicaFilter,
                selectedReplicaNames: effectiveSelectedReplicaNames,
                clearedAt,
            }),
        [
            clearedAt,
            effectiveSelectedReplicaNames,
            logs,
            logsReplicaFilter,
            logsSearchTerm,
            logsSourceFilter,
        ]
    )

    const displayedLogs = isPaused
        ? (pausedSnapshot ?? filteredLogs)
        : filteredLogs

    const lastEventAt = useMemo(() => {
        const newest = logs.reduce<number | null>((latest, log) => {
            const parsed = new Date(log.timestamp).getTime()
            if (Number.isNaN(parsed)) return latest
            return latest === null || parsed > latest ? parsed : latest
        }, null)
        return newest === null ? null : new Date(newest).toISOString()
    }, [logs])

    useEffect(() => {
        if (!isAutoScroll || !logsViewportRef.current) return
        logsViewportRef.current.scrollTop = logsViewportRef.current.scrollHeight
    }, [displayedLogs, isAutoScroll])

    const selectedVisibleReplicasCount = filteredReplicaNames.filter(
        (name: string) => effectiveSelectedReplicaNames.has(name)
    ).length
    const allVisibleReplicasSelected =
        filteredReplicaNames.length > 0 &&
        selectedVisibleReplicasCount === filteredReplicaNames.length
    const someVisibleReplicasSelected =
        selectedVisibleReplicasCount > 0 &&
        selectedVisibleReplicasCount < filteredReplicaNames.length

    // Shared by the desktop rail and the phone disclosure, so the two cannot
    // drift into different selection semantics.
    const replicaSearchTermChange = (value: string) => {
        setQuery({ replica: value })
    }
    const selectAllVisible = () => {
        setSelectionTouched(true)
        setSelectedReplicaNames(new Set(filteredReplicaNames))
    }
    const clearSelection = () => {
        setSelectionTouched(true)
        setSelectedReplicaNames(new Set())
    }
    const toggleReplica = (replicaName: string, pressed: boolean) => {
        setSelectionTouched(true)
        setSelectedReplicaNames((previous) => {
            const next = new Set(previous)
            if (pressed) next.add(replicaName)
            else next.delete(replicaName)
            return next
        })
    }

    // Loading / error states — AFTER all hooks (Rules of Hooks: returns must
    // come after every unconditional hook call).
    if (deploymentLoading || containerLoading) {
        return (
            <DeferredLoading
                busy
                shape="detail"
                rows={1}
                className="min-h-32"
            />
        )
    }

    if (deploymentError) {
        return (
            <InlineError
                title="Could not load service activity"
                error={deploymentError}
                onRetry={() => void refetchDeployments()}
            />
        )
    }

    return (
        <div className="space-y-5">
            <p className="text-muted-foreground text-sm">
                Status events for this service: deployment results, replica
                state and mesh changes. This is not the process output of your
                containers — open a replica in Docker for that.
            </p>
            <div className="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
                {/*
                 * The replica rail is a desktop side panel; a phone gets it as a
                 * one-row disclosure above the reader (wave-4/39 §3.4). Closed by
                 * default so the log pane — the reason the screen exists — is the
                 * first thing under the title. It stays mounted on both sides of
                 * `xl`; the hidden copy is `display:none`, so it adds no tab stop.
                 */}
                <details className="xl:hidden">
                    <summary className="border-border/60 bg-card/50 min-h-11 cursor-pointer list-none rounded-xl border px-3 py-2.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
                        Replicas
                        <span className="text-muted-foreground ml-1.5 text-xs">
                            {effectiveSelectedReplicaNames.size} of{' '}
                            {replicaNames.length} selected
                        </span>
                    </summary>
                    <div className="mt-2">
                        <ReplicaSidebar
                            searchTerm={replicaSearchTerm}
                            onSearchTermChange={replicaSearchTermChange}
                            visibleReplicaNames={filteredReplicaNames}
                            totalReplicaCount={replicaNames.length}
                            selectedReplicaNames={
                                effectiveSelectedReplicaNames
                            }
                            allVisibleSelected={allVisibleReplicasSelected}
                            someVisibleSelected={someVisibleReplicasSelected}
                            onSelectAllVisible={selectAllVisible}
                            onClearSelection={clearSelection}
                            onToggleReplica={toggleReplica}
                        />
                    </div>
                </details>
                <div className="hidden xl:block">
                    <ReplicaSidebar
                        searchTerm={replicaSearchTerm}
                        onSearchTermChange={replicaSearchTermChange}
                        visibleReplicaNames={filteredReplicaNames}
                        totalReplicaCount={replicaNames.length}
                        selectedReplicaNames={effectiveSelectedReplicaNames}
                        allVisibleSelected={allVisibleReplicasSelected}
                        someVisibleSelected={someVisibleReplicasSelected}
                        onSelectAllVisible={selectAllVisible}
                        onClearSelection={clearSelection}
                        onToggleReplica={toggleReplica}
                    />
                </div>

                <section className="border-border/60 bg-card/50 overflow-hidden rounded-2xl border backdrop-blur-xl">
                    <div className="border-border/60 bg-background/70 border-b px-4 py-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2 text-xs">
                                <span
                                    className={`size-2 rounded-full ${meshSseStatus === 'connected' ? 'bg-status-live' : 'bg-status-idle'}`}
                                    aria-hidden
                                />
                                <span className="font-medium">
                                    {meshSseStatus === 'connected'
                                        ? 'Live'
                                        : 'Not live'}
                                </span>
                                <Badge variant="outline" className="text-xs">
                                    Event stream: {meshSseStatus}
                                </Badge>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                                <Toggle
                                    variant="outline"
                                    size="sm"
                                    pressed={isPaused}
                                    onPressedChange={(value) => {
                                        if (value) {
                                            setPausedSnapshot(filteredLogs)
                                        } else {
                                            setPausedSnapshot(null)
                                        }
                                        setIsPaused(value)
                                    }}
                                    className="h-8 gap-1.5 data-[state=on]:border-amber-500/40 data-[state=on]:bg-amber-500/15 data-[state=on]:text-amber-200"
                                >
                                    {isPaused ? (
                                        <Play aria-hidden className="size-4" />
                                    ) : (
                                        <Pause aria-hidden className="size-4" />
                                    )}
                                    {isPaused ? 'Resume' : 'Pause'}
                                </Toggle>

                                <Toggle
                                    variant="outline"
                                    size="sm"
                                    pressed={isAutoScroll}
                                    onPressedChange={setIsAutoScroll}
                                    className="data-[state=on]:border-primary/40 data-[state=on]:bg-primary/15 h-8"
                                >
                                    Follow newest
                                </Toggle>

                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-8"
                                    onClick={() => {
                                        setFontSizePx((previous) =>
                                            previous >= 14 ? 11 : previous + 1
                                        )
                                    }}
                                >
                                    {fontSizePx}px
                                </Button>

                                <Toggle
                                    variant="outline"
                                    size="sm"
                                    pressed={isWrapEnabled}
                                    onPressedChange={setIsWrapEnabled}
                                    className="data-[state=on]:border-primary/40 data-[state=on]:bg-primary/15 h-8 gap-1.5"
                                >
                                    <WrapText aria-hidden className="size-4" />
                                    Wrap
                                </Toggle>

                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-8 gap-1.5"
                                    onClick={() => {
                                        const text =
                                            formatActivityLines(displayedLogs)
                                        void navigator.clipboard
                                            .writeText(text)
                                            .then(() => {
                                                setCopied(true)
                                                window.setTimeout(() => {
                                                    setCopied(false)
                                                }, 1500)
                                            })
                                    }}
                                >
                                    {copied ? (
                                        <Check aria-hidden className="size-4" />
                                    ) : (
                                        <Copy aria-hidden className="size-4" />
                                    )}
                                    {copied ? 'Copied' : 'Copy'}
                                </Button>

                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-8"
                                    onClick={() => {
                                        const payload =
                                            formatActivityLines(displayedLogs)
                                        const blob = new Blob([payload], {
                                            type: 'text/plain;charset=utf-8',
                                        })
                                        const url = URL.createObjectURL(blob)
                                        const anchor =
                                            document.createElement('a')
                                        anchor.href = url
                                        anchor.download = `${serviceId}-logs.txt`
                                        anchor.click()
                                        URL.revokeObjectURL(url)
                                    }}
                                >
                                    Download
                                </Button>

                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-8"
                                    onClick={() => {
                                        setClearedAt(Date.now())
                                    }}
                                >
                                    Clear
                                </Button>
                            </div>
                        </div>

                        <div className="mt-2 grid gap-2 md:grid-cols-[minmax(0,1fr)_180px_220px]">
                            <div className="relative">
                                <Search aria-hidden className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4" />
                                <Input
                                    value={logsSearchTerm}
                                    onChange={(event) => {
                                        setQuery({ q: event.target.value })
                                    }}
                                    className="border-border/70 bg-background/70 h-9 pl-9"
                                    placeholder="Search events"
                                />
                            </div>
                            <select
                                aria-label="Filter by source"
                                className="border-border/70 bg-background/70 h-9 rounded-md border px-3 text-sm"
                                value={logsSourceFilter}
                                onChange={(event) => {
                                    setQuery({
                                        source: eventSourceParam(
                                            event.target.value
                                        ),
                                    })
                                }}
                            >
                                <option value="all">All sources</option>
                                <option value="replica">Replicas</option>
                                <option value="deployment">Deployments</option>
                                <option value="mesh">Mesh</option>
                            </select>
                            <select
                                aria-label="Filter by replica"
                                className="border-border/70 bg-background/70 h-9 rounded-md border px-3 text-sm"
                                value={logsReplicaFilter}
                                onChange={(event) => {
                                    setQuery({
                                        replicaId:
                                            event.target.value === 'all'
                                                ? ''
                                                : event.target.value,
                                    })
                                }}
                            >
                                <option value="all">All replicas</option>
                                {replicaNames.map((replica: string) => (
                                    <option key={replica} value={replica}>
                                        {replica}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {meshSseStatus === 'connected' ? null : (
                        <StreamReconnectBanner
                            status={meshSseStatus}
                            lastEventAt={lastEventAt}
                            lastError={meshSseError}
                            className="mx-4 mt-2"
                        />
                    )}

                    <div className="border-border/60 flex flex-wrap items-center gap-2 border-b px-4 py-2 text-xs">
                        <Badge variant="outline">
                            {replicaNames.length} replicas
                        </Badge>
                        <Badge variant="outline">
                            {effectiveSelectedReplicaNames.size} selected
                        </Badge>
                        <Badge variant="outline">
                            {displayedLogs.length} events
                        </Badge>
                        {effectiveSelectedReplicaNames.size > 1 ? (
                            <Badge>Combined stream</Badge>
                        ) : null}

                        <div className="ml-auto flex items-center gap-2">
                            <DockerSelectionToggle
                                ariaLabel="Select all visible replicas"
                                shape="round"
                                pressed={allVisibleReplicasSelected}
                                indeterminate={someVisibleReplicasSelected}
                                onPressedChange={(pressed: boolean) => {
                                    if (pressed) {
                                        setSelectionTouched(true)
                                        setSelectedReplicaNames(
                                            new Set(filteredReplicaNames)
                                        )
                                    } else {
                                        setSelectionTouched(true)
                                        setSelectedReplicaNames(new Set())
                                    }
                                }}
                            />
                            <span className="text-muted-foreground text-xs">
                                Select all visible
                            </span>
                        </div>
                    </div>

                    <p className="text-muted-foreground text-xs">
                        times in UTC
                    </p>

                    <div
                        ref={logsViewportRef}
                        className={`max-h-[72vh] overflow-auto bg-[#070b14] px-4 py-3 font-mono text-green-300 ${isWrapEnabled ? 'wrap-break-word whitespace-pre-wrap' : 'whitespace-pre'}`}
                        style={{ fontSize: `${String(fontSizePx)}px` }}
                    >
                        {displayedLogs.map((log) => (
                            <p key={log.id} className="mb-0.5">
                                <span className="text-emerald-400">
                                    [{formatClock(log.timestamp)}]
                                </span>{' '}
                                <span className="text-slate-200">
                                    [{log.containerName}]
                                </span>{' '}
                                <span className="text-blue-300">
                                    [{log.source}]
                                </span>{' '}
                                {log.message}
                            </p>
                        ))}
                        {displayedLogs.length === 0 ? (
                            logs.length === 0 ? (
                                <EmptyState
                                    compact
                                    icon={ScrollText}
                                    title="No activity for this service yet"
                                    description="Deployment results, replica state changes and mesh events appear here after the first deploy. This view reads the platform's events, not your container's stdout — open a replica in Docker for process output."
                                    className="m-3 border-slate-700 bg-transparent text-slate-300"
                                />
                            ) : (
                                <FilteredEmptyState
                                    label="No events match the current filters."
                                    onClear={() => {
                                        setQuery({
                                            q: '',
                                            source: '',
                                            replicaId: '',
                                        })
                                        setClearedAt(null)
                                    }}
                                    className="text-slate-300"
                                />
                            )
                        ) : null}
                    </div>
                </section>
            </div>
        </div>
    )
}
