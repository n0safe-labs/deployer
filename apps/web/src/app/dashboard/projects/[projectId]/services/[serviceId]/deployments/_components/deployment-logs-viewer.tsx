'use client'

import {
    Check,
    Copy,
    Download,
    Pause,
    Play,
    ScrollText,
    WrapText,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Toggle } from '@n0safe-labs/ui/components/shadcn/toggle'

import type { DeploymentLog } from '@deployer/contracts-entities'

import {
    EmptyState,
    Freshness,
    LineSkeleton,
    StreamReconnectBanner,
} from '@/components/dashboard'
import type { StreamConnectionStatus } from '@/components/dashboard/freshness'
import {
    useDeploymentLogs,
    useDeploymentStream,
} from '@/domains/deployment/hooks'
import { formatDateTime } from '@/lib/format/date'

import { InlineError } from '../../../../../_components/workload/WorkloadStates'
import { isInProgress } from '../../../../../_utils/workload'
import {
    mergeDeploymentLogs,
    streamedLogs,
    streamedStatus,
} from '../_utils/deployment-logs'

const LEVEL_CLASS: Record<string, string> = {
    error: 'text-red-300',
    warn: 'text-amber-300',
    info: 'text-slate-100',
    debug: 'text-slate-400',
}

/**
 * Real build/deploy output of ONE deployment (`deployment.getLogs` plus the
 * `deployment.stream` tail). The REST read is the history; the stream appends
 * `logAppended` events and moves the status, so no polling is involved.
 *
 * Lines are followed while the run is in progress; pause, wrap, copy and
 * download are unchanged.
 */
export function DeploymentLogsViewer({
    deploymentId,
    status,
}: {
    deploymentId: string
    status: string
}) {
    const [wrap, setWrap] = useState(true)
    const [follow, setFollow] = useState(() => isInProgress(status))
    const [paused, setPaused] = useState(false)
    const [pausedSnapshot, setPausedSnapshot] = useState<
        readonly DeploymentLog[] | null
    >(null)
    const [copied, setCopied] = useState(false)
    const viewportRef = useRef<HTMLDivElement | null>(null)

    const stream = useDeploymentStream(deploymentId, {
        enabled: isInProgress(status),
    })
    const query = useDeploymentLogs(deploymentId, { limit: 500, offset: 0 })

    const liveStatus = useMemo(
        () => streamedStatus(stream.data ?? [], status),
        [status, stream.data]
    )
    const running = isInProgress(liveStatus)

    const logs = useMemo(
        () =>
            mergeDeploymentLogs(
                query.data?.logs ?? [],
                streamedLogs(stream.data ?? [])
            ),
        [query.data, stream.data]
    )
    const displayedLogs = paused ? (pausedSnapshot ?? logs) : logs

    useEffect(() => {
        if (follow && viewportRef.current)
            viewportRef.current.scrollTop = viewportRef.current.scrollHeight
    }, [displayedLogs, follow])

    const lines = useMemo(
        () =>
            displayedLogs.map(
                (l) =>
                    `${formatDateTime(l.timestamp)} [${l.level}]${l.phase ? ` [${l.phase}]` : ''} ${l.message}`
            ),
        [displayedLogs]
    )

    const lastEventAt = logs.at(-1)?.timestamp ?? null
    // A finished run has nothing left to stream: the banner would claim a
    // reconnect that will never happen. Only a live run needs connection state.
    const streamState: StreamConnectionStatus = !isInProgress(status)
        ? 'connected'
        : stream.isError
          ? 'error'
          : stream.fetchStatus === 'fetching'
            ? 'connected'
            : stream.isLoading
              ? 'connecting'
              : 'disconnected'

    if (query.isError) {
        return (
            <InlineError
                title="Could not load the logs of this deployment"
                error={query.error}
                onRetry={() => void query.refetch()}
            />
        )
    }

    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
                {running ? (
                    <Toggle
                        variant="outline"
                        size="sm"
                        pressed={paused}
                        onPressedChange={(value) => {
                            if (value) {
                                setPausedSnapshot(logs)
                            } else {
                                setPausedSnapshot(null)
                            }
                            setPaused(value)
                        }}
                        aria-label={
                            paused
                                ? 'Resume live updates'
                                : 'Pause live updates'
                        }
                        className="h-8 gap-1.5"
                    >
                        {paused ? (
                            <Play className="size-3.5" />
                        ) : (
                            <Pause className="size-3.5" />
                        )}
                        {paused ? 'Resume' : 'Pause'}
                    </Toggle>
                ) : null}
                <Toggle
                    variant="outline"
                    size="sm"
                    pressed={follow}
                    onPressedChange={setFollow}
                    className="h-8"
                >
                    Follow newest
                </Toggle>
                <Toggle
                    variant="outline"
                    size="sm"
                    pressed={wrap}
                    onPressedChange={setWrap}
                    className="h-8 gap-1.5"
                >
                    <WrapText className="size-3.5" /> Wrap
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
                        <Check className="size-3.5" />
                    ) : (
                        <Copy className="size-3.5" />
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
                        const url = URL.createObjectURL(
                            new Blob([lines.join('\n')], {
                                type: 'text/plain;charset=utf-8',
                            })
                        )
                        const anchor = document.createElement('a')
                        anchor.href = url
                        anchor.download = `deployment-${deploymentId.slice(0, 8)}-logs.txt`
                        anchor.click()
                        URL.revokeObjectURL(url)
                    }}
                >
                    <Download className="size-3.5" /> Download
                </Button>
                <span
                    className="text-muted-foreground ml-auto flex items-center gap-2 text-sm"
                    role="status"
                >
                    {query.isLoading
                        ? 'Loading…'
                        : `${String(displayedLogs.length)} line${displayedLogs.length === 1 ? '' : 's'}${query.data?.hasMore ? ' · history window full' : ''}`}
                </span>
                {running ? (
                    <Freshness
                        dataUpdatedAt={Math.max(
                            query.dataUpdatedAt,
                            stream.dataUpdatedAt
                        )}
                        staleAfterMs={10_000}
                    />
                ) : null}
                {!running && displayedLogs.length > 0 ? (
                    <span className="text-muted-foreground text-xs">
                        Stream ended — this run is finished and its output is
                        final.
                    </span>
                ) : null}
            </div>

            {streamState === 'connected' ? null : (
                <div className="flex flex-wrap items-center gap-2">
                    <StreamReconnectBanner
                        status={streamState}
                        lastEventAt={lastEventAt}
                        lastError={stream.error?.message ?? null}
                        className="flex-1"
                    />
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8"
                        disabled={stream.isFetching}
                        onClick={() => {
                            void stream.refetch()
                        }}
                    >
                        Reconnect
                    </Button>
                </div>
            )}

            {query.isLoading ? (
                <div className="border-border/60 rounded-md border bg-[#070b14] p-3">
                    <LineSkeleton
                        lines={6}
                        label="Loading the output of this deployment"
                    />
                </div>
            ) : logs.length === 0 ? (
                <EmptyState
                    icon={ScrollText}
                    title={
                        running
                            ? 'Still building — no output yet'
                            : 'No logs for this deployment yet'
                    }
                    description={
                        running
                            ? 'The run has started but has not written a log line yet. New lines stream in as the build writes them.'
                            : 'This run ended without writing a build or deploy line. Output is kept only for runs that produced some.'
                    }
                    compact
                />
            ) : (
                <div
                    ref={viewportRef}
                    tabIndex={0}
                    role="log"
                    aria-label="Deployment logs"
                    className={`border-border/60 max-h-96 overflow-auto rounded-md border bg-[#070b14] p-3 font-mono text-xs ${wrap ? 'break-words whitespace-pre-wrap' : 'whitespace-pre'}`}
                >
                    {displayedLogs.map((l, index) => (
                        <p
                            key={l.id}
                            className={LEVEL_CLASS[l.level] ?? 'text-slate-100'}
                        >
                            <span className="text-slate-400">
                                {lines[index]?.slice(
                                    0,
                                    formatDateTime(l.timestamp).length
                                )}
                            </span>{' '}
                            <span className="uppercase">[{l.level}]</span>{' '}
                            {l.phase ? (
                                <span className="text-sky-300">
                                    [{l.phase}]{' '}
                                </span>
                            ) : null}
                            {l.message}
                        </p>
                    ))}
                </div>
            )}
        </div>
    )
}
