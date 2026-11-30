'use client'

import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'

import type { DeploymentStatus } from '@deployer/contracts-entities'

import {
    DEFAULT_LOG_SEARCH_STATE,
    LogConsole,
    toDeploymentLogLines,
    useLogSource,
    type LogSearchState,
    type LogSourceStatus,
} from '@/components/console'
import { PageError } from '@/components/dashboard/PageStates'
import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import {
    useDeploymentLogs,
    useDeploymentStream,
} from '@/domains/deployment/hooks'
import { formatNumber } from '@/lib/format'

import { isInProgress } from '../../../projects/_utils/workload'
import { logPhases, mergeLogs, shortRunId, streamedLogs } from '../_utils/run'

/** The contract's read cap. One page per click; the ring buffer caps the view. */
const PAGE = 500
const MAX_PAGES = 10

/**
 * The run's output: the newest paged history plus the streamed tail, with level
 * filtering from the console, a phase filter over the loaded window, and
 * `Load older` that walks the history backwards.
 *
 * The API orders logs oldest-first and caps a read at 500, so the first window
 * is the TAIL of the run: the offset is derived from the recorded count, and
 * `Load older` walks back one page at a time. Newer lines arrive through
 * `deployment.stream`.
 */
export function RunConsole({
    deploymentId,
    status,
}: {
    deploymentId: string
    status: DeploymentStatus
}) {
    const [windowPages, setWindowPages] = useState(1)
    const [phase, setPhase] = useState('all')
    const [search, setSearch] = useState<LogSearchState>(
        DEFAULT_LOG_SEARCH_STATE
    )
    const queryClient = useQueryClient()

    const count = useDeploymentLogs(deploymentId, { limit: 1, offset: 0 })
    const total = count.data?.total ?? null
    // The window is the TAIL of the run: the API orders oldest-first, so the
    // last page holds the lines that matter. It follows the count if the count
    // grows, and never needs an effect to pin it.
    const tail = total === null ? null : Math.max(0, total - PAGE)

    const offsets = useMemo(
        () =>
            tail === null
                ? []
                : Array.from({ length: windowPages }, (_, index) =>
                      Math.max(0, tail - (windowPages - 1 - index) * PAGE)
                  ),
        [tail, windowPages]
    )

    const pageOptions = useMemo(
        () =>
            offsets.map((offset) =>
                deploymentEndpoints.getLogs.queryOptions({
                    input: {
                        params: { id: deploymentId },
                        query: { limit: PAGE, offset },
                    },
                })
            ),
        [deploymentId, offsets]
    )

    const pageData = useQueries({
        queries: pageOptions,
        // One stable payload: the merged history, the failure and the loading
        // flag. The per-query results are not kept as memo dependencies.
        combine: (results) => ({
            logs: results.flatMap((result) => result.data?.logs ?? []),
            failed: results.some((result) => result.isError),
            pending: results.some((result) => result.isPending),
        }),
    })

    const stream = useDeploymentStream(deploymentId)

    const streamed = useMemo(
        () => streamedLogs(stream.data ?? []),
        [stream.data]
    )
    const logs = useMemo(
        () => mergeLogs([pageData.logs], streamed),
        [pageData.logs, streamed]
    )
    const phases = useMemo(() => logPhases(logs), [logs])
    const visible = useMemo(
        () =>
            phase === 'all'
                ? logs
                : logs.filter((log) => log.phase?.trim() === phase),
        [logs, phase]
    )
    const lines = useMemo(() => toDeploymentLogLines(visible), [visible])

    const oldest = offsets[0] ?? 0
    const hasOlder = tail !== null && oldest > 0
    const canLoadOlder = hasOlder && windowPages < MAX_PAGES

    const sourceStatus: LogSourceStatus =
        stream.isError || pageData.failed
            ? 'error'
            : !isInProgress(status)
              ? 'ended'
              : tail === null || pageData.pending
                ? 'connecting'
                : 'live'

    const reload = () => {
        void count.refetch()
        for (const option of pageOptions) {
            void queryClient.refetchQueries({ queryKey: option.queryKey })
        }
        void stream.refetch()
    }

    const source = useLogSource({
        targetId: deploymentId,
        label: `run ${shortRunId(deploymentId)}`,
        lines,
        status: sourceStatus,
        final: !isInProgress(status),
        reconnect: reload,
    })

    if (pageData.failed && logs.length === 0) {
        return (
            <PageError
                register="blocked"
                title="The output of this run could not be loaded"
                message="No line was retrieved. The run record and its actions above are still shown."
                onRetry={reload}
            />
        )
    }

    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <label
                    className="text-muted-foreground flex items-center gap-2 text-xs"
                    htmlFor="run-log-phase"
                >
                    Phase
                    <select
                        id="run-log-phase"
                        value={phase}
                        onChange={(event) => {
                            setPhase(event.target.value)
                        }}
                        disabled={phases.length === 0}
                        className="border-border bg-background text-foreground rounded-md border px-2 py-1 text-xs"
                    >
                        <option value="all">All phases</option>
                        {phases.map((value) => (
                            <option key={value} value={value}>
                                {value}
                            </option>
                        ))}
                    </select>
                </label>
                <span className="text-muted-foreground text-xs tabular-nums">
                    {total === null
                        ? 'Counting recorded lines…'
                        : `${formatNumber(visible.length)} shown of ${formatNumber(total)} recorded`}
                    {phase === 'all' ? '' : ` · phase “${phase}”`}
                </span>
                {canLoadOlder ? (
                    <button
                        type="button"
                        onClick={() => {
                            setWindowPages((current) => current + 1)
                        }}
                        className="text-foreground text-xs font-medium underline underline-offset-4"
                    >
                        Load older
                    </button>
                ) : hasOlder ? (
                    <span className="text-muted-foreground text-xs">
                        Older lines: narrow the phase filter, or open the run
                        again to start from the newest window.
                    </span>
                ) : null}
            </div>
            <LogConsole
                source={source}
                state={search}
                onStateChange={setSearch}
                label={`Output of run ${shortRunId(deploymentId)}`}
                height="min(60vh, 40rem)"
                downloadName={`deployment-${shortRunId(deploymentId)}-logs.txt`}
            />
        </div>
    )
}
