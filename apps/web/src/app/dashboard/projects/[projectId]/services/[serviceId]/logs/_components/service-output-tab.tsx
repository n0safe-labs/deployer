'use client'

import {
    Check,
    Copy,
    Download,
    Pause,
    Play,
    Search,
    ScrollText,
    WrapText,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Toggle } from '@n0safe-labs/ui/components/shadcn/toggle'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import type { DockerContainerLogEntry } from '@deployer/contracts-entities'

import {
    EmptyState,
    FilteredEmptyState,
    LineSkeleton,
} from '@/components/dashboard'
import {
    useDockerContainerLogsSnapshot,
    useDockerContainerLogsStream,
} from '@/domains/docker/hooks'
import { formatClock } from '@/lib/format/date'
import { AuthDashboardProjectsProjectIdServicesServiceId } from '@/routes'
import { useParams } from '@/routes/hooks'

import {
    InlineError,
    SectionHeading,
} from '../../../../../_components/workload/WorkloadStates'
import { serviceLogsQuerySchema } from '../_models/service-logs-query'
import {
    latestDeployment,
    preferredContainer,
    serviceOutputState,
} from '../_utils/service-output'

import { DeploymentLogsViewer } from './deployment-logs-viewer'

import type {
    DeploymentLite,
    DockerContainerLite,
} from '../_utils/service-activity'

const LEVEL_CLASS: Record<string, string> = {
    error: 'text-red-300',
    warn: 'text-amber-300',
    info: 'text-slate-100',
}

const TAIL = 200

/**
 * The service's REAL output: the selected replica's stdout/stderr stream
 * (`docker.containers.streams.logs`) or, with no running replica, the retained
 * snapshot of the newest stopped container; and the latest run's build/deploy
 * output (`deployment.getLogs` + `deployment.stream`).
 *
 * Every state is named: not started, previous container, node unreachable.
 */
export function ServiceOutputTab({
    containers,
    deployments,
    containersLoading,
    containersError,
    onRetryContainers,
}: {
    containers: readonly DockerContainerLite[]
    deployments: readonly DeploymentLite[]
    containersLoading: boolean
    containersError: unknown
    onRetryContainers: () => void
}) {
    const [query, setQuery] = useSafeQueryParamStatesFromZod(
        serviceLogsQuerySchema,
        { history: 'replace' }
    )
    const source = query.source === 'deployment' ? 'deployment' : 'container'
    const selectedContainerId = query.container === '' ? null : query.container
    const searchTerm = query.q
    const setSource = (next: 'container' | 'deployment') => {
        setQuery({ source: next })
    }
    const [isPaused, setIsPaused] = useState(false)
    const [isAutoScroll, setIsAutoScroll] = useState(true)
    const [isWrapEnabled, setIsWrapEnabled] = useState(true)
    const [pausedSnapshot, setPausedSnapshot] = useState<
        readonly DockerContainerLogEntry[] | null
    >(null)
    const [copied, setCopied] = useState(false)
    const viewportRef = useRef<HTMLDivElement | null>(null)
    const params = useParams(AuthDashboardProjectsProjectIdServicesServiceId)
    const serviceHref = AuthDashboardProjectsProjectIdServicesServiceId({
        projectId: params.projectId,
        serviceId: params.serviceId,
    })

    const runningCount = containers.filter(
        (container) => container.status === 'running'
    ).length
    const selectedContainer =
        containers.find((container) => container.id === selectedContainerId) ??
        preferredContainer(containers)
    const selectedIsRunning = selectedContainer?.status === 'running'
    const deployment = latestDeployment(deployments)
    const state = serviceOutputState({
        containerCount: containers.length,
        runningCount,
        hasDeployment: deployments.length > 0,
        listFailed: containersError !== null && containersError !== undefined,
    })

    const stream = useDockerContainerLogsStream(
        {
            query: {
                containerId: selectedContainer?.id ?? '',
                tail: TAIL,
                refreshIntervalMs: 400,
            },
        },
        { enabled: Boolean(selectedContainer) && selectedIsRunning }
    )
    const snapshot = useDockerContainerLogsSnapshot(
        {
            query: {
                containerId: selectedContainer?.id ?? '',
                tail: TAIL,
            },
        },
        { enabled: Boolean(selectedContainer) && !selectedIsRunning }
    )

    const entries = useMemo<readonly DockerContainerLogEntry[]>(
        () =>
            selectedIsRunning
                ? (stream.data ?? [])
                : (snapshot.data?.entries ?? []),
        [selectedIsRunning, snapshot.data, stream.data]
    )

    const filtered = useMemo(() => {
        const query = searchTerm.trim().toLowerCase()
        if (!query) return entries
        return entries.filter((entry) =>
            entry.message.toLowerCase().includes(query)
        )
    }, [entries, searchTerm])

    const displayed = isPaused ? (pausedSnapshot ?? filtered) : filtered

    const lines = useMemo(
        () =>
            displayed.map(
                (entry) =>
                    `${formatClock(entry.timestamp)} [${entry.stream}] ${entry.message}`
            ),
        [displayed]
    )

    useEffect(() => {
        if (!isAutoScroll || !viewportRef.current) return
        viewportRef.current.scrollTop = viewportRef.current.scrollHeight
    }, [displayed, isAutoScroll])

    if (source === 'deployment') {
        return (
            <div className="space-y-4">
                <SourceToolbar
                    source={source}
                    onSourceChange={setSource}
                    hasDeployment={deployment !== null}
                />
                {deployment ? (
                    <DeploymentLogsViewer
                        deploymentId={deployment.id}
                        status={deployment.status}
                    />
                ) : (
                    <EmptyState
                        icon={ScrollText}
                        title="No deployment yet"
                        description="This service has not been deployed, so there is no build or deploy output to read."
                        action={{
                            label: 'Open the service',
                            href: serviceHref,
                        }}
                    />
                )}
            </div>
        )
    }

    if (state === 'deployment-only') {
        return (
            <div className="space-y-4">
                <SourceToolbar
                    source={source}
                    onSourceChange={setSource}
                    hasDeployment
                />
                <Alert>
                    <AlertTitle>No container for this service</AlertTitle>
                    <AlertDescription>
                        A deployment exists but no container was created (it may
                        have failed before the runtime step). The latest
                        deployment log is the only output available.
                    </AlertDescription>
                </Alert>
                {deployment ? (
                    <DeploymentLogsViewer
                        deploymentId={deployment.id}
                        status={deployment.status}
                    />
                ) : null}
            </div>
        )
    }

    if (state === 'node-unreachable') {
        return (
            <div className="space-y-4">
                <SourceToolbar
                    source={source}
                    onSourceChange={setSource}
                    hasDeployment={deployment !== null}
                />
                <InlineError
                    title="Node unreachable"
                    error={containersError}
                    onRetry={onRetryContainers}
                />
                <p className="text-muted-foreground text-xs">
                    The Docker API on this node did not answer. The pane stays
                    empty because no container can be read — this is not the
                    same as a service that prints nothing.
                </p>
            </div>
        )
    }

    if (state === 'not-started') {
        return (
            <div className="space-y-4">
                <SourceToolbar
                    source={source}
                    onSourceChange={setSource}
                    hasDeployment={deployment !== null}
                />
                <EmptyState
                    icon={ScrollText}
                    title="This service has not been started yet"
                    description="No container exists for it and it has no deployments. Process output appears after the first deploy starts a replica."
                    action={{
                        label: 'Open the service',
                        href: serviceHref,
                    }}
                />
            </div>
        )
    }

    return (
        <div className="space-y-4">
            <SectionHeading
                title="Output"
                description="The selected replica's stdout/stderr, or the latest run's build and deploy output. Local node only until node-aware Docker reads land."
            />

            <SourceToolbar
                source={source}
                onSourceChange={setSource}
                hasDeployment={deployment !== null}
            />

            {state === 'previous-container' ? (
                <Alert>
                    <AlertTitle>No running replica</AlertTitle>
                    <AlertDescription>
                        Showing the last {TAIL} lines retained by the newest
                        stopped container
                        {selectedContainer ? (
                            <>
                                {' '}
                                <span className="font-mono">
                                    {selectedContainer.name}
                                </span>
                            </>
                        ) : null}
                        . Start the service to follow new output.
                    </AlertDescription>
                </Alert>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
                <label
                    htmlFor="service-output-replica"
                    className="text-sm font-medium"
                >
                    Replica
                </label>
                <select
                    id="service-output-replica"
                    value={selectedContainer?.id ?? ''}
                    onChange={(event) => {
                        setQuery({ container: event.target.value })
                        setPausedSnapshot(null)
                        setIsPaused(false)
                    }}
                    className="border-border/70 bg-background focus-visible:outline-ring h-8 min-w-52 rounded-md border px-2 text-sm focus-visible:outline-2"
                >
                    {containers.length === 0 ? (
                        <option value="">No container</option>
                    ) : null}
                    {containers.map((container) => (
                        <option key={container.id} value={container.id}>
                            {container.name}
                            {container.status === 'running'
                                ? ''
                                : ` (${container.status})`}
                        </option>
                    ))}
                </select>
                <span className="text-muted-foreground text-xs">
                    {runningCount} running · {containers.length} container
                    {containers.length === 1 ? '' : 's'}
                </span>

                <div className="ml-auto flex flex-wrap items-center gap-2">
                    <div className="relative">
                        <Search aria-hidden className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4" />
                        <Input
                            value={searchTerm}
                            onChange={(event) => {
                                setQuery({ q: event.target.value })
                            }}
                            className="border-border/70 bg-background/70 h-9 w-56 pl-9"
                            placeholder="Search output"
                            aria-label="Search output"
                        />
                    </div>
                    <Toggle
                        variant="outline"
                        size="sm"
                        pressed={isPaused}
                        onPressedChange={(value) => {
                            if (value) {
                                setPausedSnapshot(filtered)
                            } else {
                                setPausedSnapshot(null)
                            }
                            setIsPaused(value)
                        }}
                        className="h-8 gap-1.5"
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
                        className="h-8"
                    >
                        Follow newest
                    </Toggle>
                    <Toggle
                        variant="outline"
                        size="sm"
                        pressed={isWrapEnabled}
                        onPressedChange={setIsWrapEnabled}
                        className="h-8 gap-1.5"
                    >
                        <WrapText aria-hidden className="size-4" /> Wrap
                    </Toggle>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 gap-1.5"
                        disabled={lines.length === 0}
                        onClick={() => {
                            void navigator.clipboard
                                .writeText(lines.join('\n'))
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
                        className="h-8 gap-1.5"
                        disabled={lines.length === 0}
                        onClick={() => {
                            const blob = new Blob([lines.join('\n')], {
                                type: 'text/plain;charset=utf-8',
                            })
                            const url = URL.createObjectURL(blob)
                            const anchor = document.createElement('a')
                            anchor.href = url
                            anchor.download = `${selectedContainer?.name ?? 'service'}-output.txt`
                            anchor.click()
                            URL.revokeObjectURL(url)
                        }}
                    >
                        <Download aria-hidden className="size-4" /> Download
                    </Button>
                </div>
            </div>

            <p className="text-muted-foreground text-xs">times in UTC</p>

            <div
                ref={viewportRef}
                role="log"
                aria-label={`Output of ${selectedContainer?.name ?? 'this service'}`}
                tabIndex={0}
                className={`border-border/60 max-h-[60dvh] min-h-72 overflow-auto rounded-xl border bg-[#070b14] px-4 py-3 font-mono text-[13px] leading-5 text-slate-200 ${isWrapEnabled ? 'break-words whitespace-pre-wrap' : 'whitespace-pre'}`}
                onScroll={(event) => {
                    const element = event.currentTarget
                    const atBottom =
                        element.scrollHeight -
                            element.scrollTop -
                            element.clientHeight <
                        24
                    if (!atBottom) setIsAutoScroll(false)
                }}
            >
                {displayed.length > 0 ? (
                    displayed.map((entry) => (
                        <p
                            key={entry.id}
                            className={
                                LEVEL_CLASS[entry.level] ?? 'text-slate-100'
                            }
                        >
                            <span className="text-slate-400">
                                [{formatClock(entry.timestamp)}]
                            </span>{' '}
                            {entry.stream === 'stderr' ? (
                                <span className="text-amber-300">[stderr]</span>
                            ) : null}{' '}
                            {entry.message}
                        </p>
                    ))
                ) : containersLoading || stream.isLoading ? (
                    <LineSkeleton
                        lines={8}
                        label="Reading container output…"
                        className="py-2"
                    />
                ) : entries.length > 0 ? (
                    <FilteredEmptyState
                        label="No output line matches the current search."
                        onClear={() => {
                            setQuery({ q: '' })
                        }}
                        className="text-slate-300"
                    />
                ) : (
                    <EmptyState
                        compact
                        icon={ScrollText}
                        title={
                            selectedContainer
                                ? `No output retained for ${selectedContainer.name}`
                                : 'No container to read'
                        }
                        description={
                            selectedContainer?.status === 'running'
                                ? 'The replica is running but has written no line yet. New lines appear as soon as it does.'
                                : 'This container is stopped and Docker kept no output for it. Its process stdout was not captured.'
                        }
                        className="m-3 border-slate-700 bg-transparent text-slate-300"
                    />
                )}
            </div>

            {displayed.length > 0 && searchTerm.trim() !== '' ? (
                <p className="text-muted-foreground text-xs">
                    {displayed.length} matching line
                    {displayed.length === 1 ? '' : 's'}. Search covers the
                    buffered output only.
                </p>
            ) : null}
        </div>
    )
}

function SourceToolbar({
    source,
    onSourceChange,
    hasDeployment,
}: {
    source: 'container' | 'deployment'
    onSourceChange: (source: 'container' | 'deployment') => void
    hasDeployment: boolean
}) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            <label
                htmlFor="service-output-source"
                className="text-sm font-medium"
            >
                Source
            </label>
            <select
                id="service-output-source"
                value={source}
                onChange={(event) => {
                    onSourceChange(
                        event.target.value === 'deployment'
                            ? 'deployment'
                            : 'container'
                    )
                }}
                className="border-border/70 bg-background focus-visible:outline-ring h-8 rounded-md border px-2 text-sm focus-visible:outline-2"
            >
                <option value="container">Replica output</option>
                <option value="deployment" disabled={!hasDeployment}>
                    Latest deployment log
                </option>
            </select>
        </div>
    )
}
