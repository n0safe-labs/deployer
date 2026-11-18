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
import { useNow } from '@/components/dashboard/use-now'
import {
    useDeploymentLogs,
    useDeploymentStream,
    useDownloadDeploymentLogs,
} from '@/domains/deployment/hooks'
import { formatDateTime } from '@/lib/format/date'

import { InlineError } from '../../../../../_components/workload/WorkloadStates'
import { isInProgress } from '../../../../../_utils/workload'
import {
    mergeDeploymentLogs,
    streamDiagnostics,
    streamedLogs,
    streamedStatus,
    stripAnsi,
    trimDeploymentLogs,
} from '../_utils/deployment-logs'

const LEVEL_CLASS: Record<string, string> = {
    error: 'text-red-300',
    warn: 'text-amber-300',
    info: 'text-slate-100',
    debug: 'text-slate-400',
}

/** One page of history. Also the server's hard cap on `getLogs.limit`. */
const LOG_PAGE_SIZE = 500
/** Silence on a live stream that is worth naming, in ms. */
const STREAM_LAG_WARN_MS = 5_000

/**
 * Real build/deploy output of ONE deployment (`deployment.getLogs` plus the
 * `deployment.stream` tail). The REST read is the history; the stream appends
 * `logAppended` events and moves the status, so no polling is involved.
 *
 * The history opens on the NEWEST page, so a long build shows its tail instead
 * of its first 500 lines; older pages load backwards on demand and the live
 * stream continues from the tail. Pause, wrap and copy are unchanged; Download
 * asks the server for the whole log instead of writing the loaded page.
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
    const download = useDownloadDeploymentLogs()
    const [olderLogs, setOlderLogs] = useState<readonly DeploymentLog[]>([])
    const [olderOffset, setOlderOffset] = useState<number | null>(null)
    const viewportRef = useRef<HTMLDivElement | null>(null)
    const now = useNow(STREAM_LAG_WARN_MS)

    const stream = useDeploymentStream(deploymentId, {
        enabled: isInProgress(status),
    })
    const query = useDeploymentLogs(deploymentId, {
        limit: LOG_PAGE_SIZE,
        offset: 0,
        tail: true,
    })
    const earlier = useDeploymentLogs(
        deploymentId,
        { limit: LOG_PAGE_SIZE, offset: olderOffset ?? 0 },
        { enabled: olderOffset !== null }
    )

    useEffect(() => {
        // A disabled query still carries cached/fixture data; only a page we
        // actually asked for belongs in the history.
        if (olderOffset === null) return
        const page = earlier.data?.logs
        if (!page || page.length === 0) return
        // Deferred one microtask: appending synchronously in the effect
        // cascades a render (react-hooks/set-state-in-effect).
        queueMicrotask(() => {
            setOlderLogs((previous) => {
                // A refetch of the same offset must not grow the window twice.
                const seen = new Set(previous.map((log) => log.id))
                const unique = page.filter((log) => !seen.has(log.id))
                return unique.length === 0 ? previous : [...unique, ...previous]
            })
        })
    }, [earlier.data, olderOffset])

    const liveStatus = useMemo(
        () => streamedStatus(stream.data ?? [], status),
        [status, stream.data]
    )
    const running = isInProgress(liveStatus)

    const history = useMemo(
        () => [...olderLogs, ...(query.data?.logs ?? [])],
        [olderLogs, query.data]
    )
    const total = query.data?.total ?? history.length
    const hasOlder = total > history.length
    // Older pages page BACKWARDS from the loaded window; the offset is therefore
    // relative to the whole log, not to the page.
    const nextOlderOffset = Math.max(total - history.length - LOG_PAGE_SIZE, 0)

    const merged = useMemo(
        () => mergeDeploymentLogs(history, streamedLogs(stream.data ?? [])),
        [history, stream.data]
    )
    const { logs, trimmed } = useMemo(
        () => trimDeploymentLogs(merged),
        [merged]
    )
    const displayedLogs = paused ? (pausedSnapshot ?? logs) : logs
    const diagnostics = useMemo(
        () => streamDiagnostics(stream.data ?? [], now),
        [stream.data, now]
    )

    useEffect(() => {
        if (follow && viewportRef.current)
            viewportRef.current.scrollTop = viewportRef.current.scrollHeight
    }, [displayedLogs, follow])

    const lines = useMemo(
        () =>
            displayedLogs.map(
                (l) =>
                    `${formatDateTime(l.timestamp)} [${l.level}]${l.phase ? ` [${l.phase}]` : ''} ${stripAnsi(l.message)}`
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

    const streamNotes = [
        running &&
        diagnostics.lagMs !== null &&
        diagnostics.lagMs > STREAM_LAG_WARN_MS
            ? `stream lag ${String(Math.round(diagnostics.lagMs / 1000))} s`
            : null,
        diagnostics.drops > 0
            ? `${String(diagnostics.drops)} event${diagnostics.drops === 1 ? '' : 's'} dropped`
            : null,
        diagnostics.restarts > 0
            ? `${String(diagnostics.restarts)} reconnect${diagnostics.restarts === 1 ? '' : 's'}`
            : null,
    ].filter((note): note is string => note !== null)
    const statusText = query.isLoading
        ? 'Loading…'
        : [
              `${String(displayedLogs.length)} line${displayedLogs.length === 1 ? '' : 's'}`,
              ...(hasOlder
                  ? [
                        `showing the newest ${String(history.length)} of ${String(total)}`,
                    ]
                  : []),
              ...(trimmed > 0
                  ? [`${String(trimmed)} older lines not kept`]
                  : []),
              ...streamNotes,
          ].join(' · ')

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
                    disabled={download.isPending}
                    title="Downloads the whole log as a file; the server caps its size and the file says so when it was cut short"
                    onClick={() => {
                        download.mutate(
                            { params: { id: deploymentId }, query: {} },
                            {
                                onSuccess: (file) => {
                                    const url = URL.createObjectURL(
                                        new Blob([file.content], {
                                            type: file.contentType,
                                        })
                                    )
                                    const anchor = document.createElement('a')
                                    anchor.href = url
                                    anchor.download = file.filename
                                    anchor.click()
                                    URL.revokeObjectURL(url)
                                },
                            }
                        )
                    }}
                >
                    <Download className="size-3.5" /> Download
                </Button>
                {hasOlder ? (
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8"
                        disabled={earlier.isFetching}
                        title="History is paged: this loads the lines immediately before the ones on screen"
                        onClick={() => {
                            setOlderOffset(nextOlderOffset)
                        }}
                    >
                        {earlier.isFetching
                            ? 'Loading earlier…'
                            : 'Load earlier lines'}
                    </Button>
                ) : null}
                <span
                    className="text-muted-foreground ml-auto flex items-center gap-2 text-sm"
                    role="status"
                >
                    {statusText}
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

            {earlier.isError ? (
                <p className="text-destructive text-xs">
                    Could not load the lines before this window. The lines on
                    screen are unaffected — retry the button to page again.
                </p>
            ) : null}

            {download.isError ? (
                <p className="text-destructive text-xs">
                    Could not download the log. The lines on screen are
                    unaffected; try again, or use Copy.
                </p>
            ) : null}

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
                            {stripAnsi(l.message)}
                        </p>
                    ))}
                </div>
            )}
        </div>
    )
}
