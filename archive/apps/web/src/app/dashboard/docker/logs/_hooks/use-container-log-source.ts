'use client'

import { useCallback, useMemo } from 'react'

import type { DockerContainer } from '@deployer/contracts-entities'

import {
    toContainerLogLines,
    useLogSource,
    type LogSourceState,
    type LogSourceStatus,
} from '@/components/console'
import { useDockerContainerLogsStream } from '@/domains/docker/hooks'

import { normalizeLogStreamPayloads } from '../../_utils/container-logs'

export interface ContainerLogTarget {
    id: string
    name: string
    status: DockerContainer['status']
}

/** The server's log stream replays this many lines per snapshot, deduped server-side. */
const TAIL = 300

function reason(error: unknown): string | null {
    if (error instanceof Error && error.message !== '') return error.message
    if (typeof error === 'string' && error !== '') return error
    return null
}

/**
 * The engine Logs page's adapter into the one console (`components/console`).
 *
 * The stream emits only lines the server has not sent before, so the latest
 * snapshot is passed straight through: `useLogSource` owns the ring buffer,
 * dedupe, cap and clear. `since`/`until` seed the window from the URL so a link
 * from a container tab or a run reopens the same slice.
 */
export function useContainerLogSource(
    target: ContainerLogTarget | null,
    nodeName: string,
    timeWindow: { since: string | null; until: string | null }
): LogSourceState {
    const targetId = target?.id ?? null
    const { since, until } = timeWindow
    const input = useMemo(
        () => ({
            query: {
                containerId: targetId ?? '',
                tail: TAIL,
                refreshIntervalMs: 400,
                ...(since ? { since } : {}),
                ...(until ? { until } : {}),
            },
        }),
        [since, targetId, until]
    )
    const stream = useDockerContainerLogsStream(input, {
        enabled: targetId !== null,
    })

    const lines = useMemo(() => {
        if (targetId === null || stream.data === undefined) return []
        const payloads = Array.isArray(stream.data)
            ? stream.data
            : [stream.data]
        return toContainerLogLines(
            normalizeLogStreamPayloads(payloads, targetId),
            { containerId: targetId }
        )
    }, [stream.data, targetId])

    const final = target?.status === 'exited' || target?.status === 'dead'
    const status: LogSourceStatus =
        targetId === null
            ? 'idle'
            : stream.isError
              ? 'error'
              : final
                ? 'ended'
                : stream.isPending
                  ? 'connecting'
                  : 'live'

    const refetch = stream.refetch
    const reconnect = useCallback(() => {
        void refetch()
    }, [refetch])

    return useLogSource({
        targetId,
        label: target
            ? `${target.name} on ${nodeName}`
            : `container logs on ${nodeName}`,
        lines,
        status,
        error: stream.isError ? reason(stream.error) : null,
        final,
        reconnect,
    })
}
