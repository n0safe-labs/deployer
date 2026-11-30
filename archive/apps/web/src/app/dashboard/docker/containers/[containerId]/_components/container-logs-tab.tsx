'use client'

import { useMemo, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { DockerContainer } from '@deployer/contracts-entities'

import {
    DEFAULT_LOG_SEARCH_STATE,
    LogConsole,
    toContainerLogLines,
    useLogSource,
    type LogSearchState,
} from '@/components/console'

import { useContainerLogs } from '../../../_hooks/use-container-logs'


/**
 * Logs — the one console, scoped to this container. History is a paged snapshot
 * merged with the live stream; the console owns search, level stripes, follow,
 * wrap and the byte-capped buffer. Closed containers keep their final output.
 */
export function ContainerLogsTab({
    id,
    detail,
    isLive,
}: {
    id: string
    detail: DockerContainer
    isLive: boolean
}) {
    const logs = useContainerLogs({ id, activeTab: 'logs' })
    const [state, setState] = useState<LogSearchState>(DEFAULT_LOG_SEARCH_STATE)

    const lines = useMemo(
        () => toContainerLogLines(logs.liveLogs, { containerId: id }),
        [logs.liveLogs, id]
    )
    // `snapshotQuery.error` is `Error | null`, so the message is the whole fact.
    const error = logs.error?.message ?? null
    const source = useLogSource({
        targetId: id,
        label: detail.name,
        lines,
        status: logs.isConnecting
            ? 'connecting'
            : logs.error
              ? 'error'
              : isLive
                ? 'live'
                : 'ended',
        error,
        final: !isLive,
        reconnect: () => {
            void logs.refetch()
        },
    })

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!logs.hasMoreHistory || logs.isLoadingHistory}
                    onClick={logs.loadOlder}
                >
                    {logs.isLoadingHistory ? 'Loading…' : 'Load older'}
                </Button>
                <Button
                    type="button"
                    variant={logs.streamingEnabled ? 'secondary' : 'ghost'}
                    size="sm"
                    aria-pressed={logs.streamingEnabled}
                    onClick={logs.toggleStreaming}
                >
                    {logs.streamingEnabled ? 'Streaming on' : 'Streaming paused'}
                </Button>
                {!logs.hasMoreHistory ? (
                    <span className="text-muted-foreground text-xs">
                        Start of the retained history reached.
                    </span>
                ) : null}
            </div>
            <LogConsole
                source={source}
                state={state}
                onStateChange={setState}
                label={`Logs of ${detail.name}`}
                height={520}
            />
        </div>
    )
}
