import { useCallback, useMemo, useState } from 'react'

import { countNewLines } from '../_lib/merge-lines'

import { useContainerStreamLogs } from './use-container-stream-logs'

interface Target {
    id: string
    name: string
}

/**
 * The lines shown for one container: its output stream. "Clear" hides everything
 * received so far without dropping the buffer, so reconnects stay duplicate-free.
 */
export function useLogsLines(target: Target | null) {
    const stream = useContainerStreamLogs(target)
    const [clearedAfter, setClearedAfter] = useState<{
        containerId: string
        lineId: string
    } | null>(null)

    const merged = stream.containerStreamLogs

    const lines = useMemo(() => {
        if (!clearedAfter || clearedAfter.containerId !== target?.id)
            return merged
        return merged.slice(
            merged.length - countNewLines(merged, clearedAfter.lineId)
        )
    }, [clearedAfter, merged, target?.id])

    const clear = useCallback(() => {
        const last = merged[merged.length - 1]
        if (target && last)
            setClearedAfter({ containerId: target.id, lineId: last.id })
    }, [merged, target])

    return {
        lines,
        bufferedCount: merged.length,
        isStreamError: stream.isStreamError,
        streamError: stream.streamError,
        isStreamConnecting: stream.isStreamConnecting,
        reconnect: stream.reconnect,
        clear,
    }
}
