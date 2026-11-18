'use client'

/**
 * `useLogSource` — the console's adapter contract.
 *
 * A mount owns its data (stream hook, deployment query, replica query) and maps it
 * to `LogLine[]` with the mappers in `adapters.ts`. It passes the accumulated
 * lines here; this hook is the only place that appends to the buffer, so every
 * mount gets the same dedupe, byte cap, rAF coalescing, clear and reconnect
 * semantics.
 *
 * Chunks arriving more often than once per frame are accumulated and committed
 * once per animation frame: a 50 lines/s stream never renders 50 times a second.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { parseLogLine } from './parse'
import {
    DEFAULT_CONSOLE_CAP,
    LogRingBuffer,
    type ConsoleCap,
    type RingBufferSnapshot,
} from './ring-buffer'

import type { LogLine } from './log-line'

export type LogSourceStatus =
    | 'idle'
    | 'connecting'
    | 'live'
    | 'paused'
    | 'ended'
    | 'error'
    | 'unavailable'

export interface LogSourceInput {
    /** Stable target identity. A change clears the buffer. */
    targetId: string | null
    /** Human name for empty/connecting copy, e.g. `api-7f9c` or `run 01J9…`. */
    label: string
    /** Accumulated lines, arrival order. A reconnect may replay older ids; they dedupe. */
    lines: readonly LogLine[]
    status?: LogSourceStatus
    error?: string | null
    /** Finished run / stopped container: output is final, follow is disabled. */
    final?: boolean
    /** Per-mount override of the default 5,000-line / 4 MiB budget. */
    cap?: Partial<ConsoleCap>
    reconnect?: () => void
}

export interface LogSourceState {
    targetId: string | null
    label: string
    status: LogSourceStatus
    error: string | null
    final: boolean
    /** Buffered lines, already deduped and capped. */
    lines: readonly LogLine[]
    bytes: number
    dropped: number
    cap: ConsoleCap
    clear: () => void
    reconnect: () => void
}

const EMPTY_SNAPSHOT: RingBufferSnapshot<LogLine> = {
    lines: [],
    bytes: 0,
    dropped: 0,
}

function noop(): void {
    // A source without a reconnect contract still exposes the same shape.
}

export function useLogSource(input: LogSourceInput): LogSourceState {
    const [cap] = useState<ConsoleCap>(() => ({
        ...DEFAULT_CONSOLE_CAP,
        ...input.cap,
    }))
    const [buffer] = useState(
        () =>
            new LogRingBuffer<LogLine>(
                cap,
                (line) => parseLogLine(line).bytes,
                (line) => line.id
            )
    )
    const [snapshot, setSnapshot] =
        useState<RingBufferSnapshot<LogLine>>(EMPTY_SNAPSHOT)

    const pendingRef = useRef<LogLine[]>([])
    const frameRef = useRef<number | null>(null)
    const seenInputRef = useRef<readonly LogLine[] | null>(null)
    const targetRef = useRef(input.targetId)
    /** Newest line at the last clear; older replays must not reappear. */
    const floorIdRef = useRef<string | null>(null)

    const cancelFrame = useCallback(() => {
        if (frameRef.current !== null) {
            cancelAnimationFrame(frameRef.current)
            frameRef.current = null
        }
    }, [])

    useEffect(() => {
        if (targetRef.current !== input.targetId) {
            targetRef.current = input.targetId
            cancelFrame()
            pendingRef.current = []
            seenInputRef.current = null
            floorIdRef.current = null
            buffer.clear()
            setSnapshot(EMPTY_SNAPSHOT)
        }
        if (seenInputRef.current === input.lines) return
        seenInputRef.current = input.lines

        const floorId = floorIdRef.current
        const floorIndex =
            floorId === null
                ? -1
                : input.lines.findIndex((line) => line.id === floorId)
        const start = floorId !== null && floorIndex >= 0 ? floorIndex + 1 : 0

        for (let i = start; i < input.lines.length; i += 1) {
            const line = input.lines[i]
            if (line && !buffer.has(line.id)) pendingRef.current.push(line)
        }
        if (pendingRef.current.length === 0 || frameRef.current !== null) return

        frameRef.current = requestAnimationFrame(() => {
            frameRef.current = null
            const batch = pendingRef.current
            pendingRef.current = []
            if (!buffer.push(batch)) return
            setSnapshot({
                lines: buffer.snapshot(),
                bytes: buffer.bytes,
                dropped: buffer.dropped,
            })
        })
    }, [buffer, cancelFrame, input.lines, input.targetId])

    useEffect(() => cancelFrame, [cancelFrame])

    const clear = useCallback(() => {
        cancelFrame()
        pendingRef.current = []
        floorIdRef.current = input.lines[input.lines.length - 1]?.id ?? null
        seenInputRef.current = input.lines
        buffer.clear()
        setSnapshot(EMPTY_SNAPSHOT)
    }, [buffer, cancelFrame, input.lines])

    const reconnect = input.reconnect ?? noop

    const status: LogSourceStatus =
        input.targetId === null
            ? 'idle'
            : (input.status ?? (input.final ? 'ended' : 'live'))

    return useMemo(
        () => ({
            targetId: input.targetId,
            label: input.label,
            status,
            error: input.error ?? null,
            final: input.final ?? false,
            lines: snapshot.lines,
            bytes: snapshot.bytes,
            dropped: snapshot.dropped,
            cap,
            clear,
            reconnect,
        }),
        [
            cap,
            clear,
            input.error,
            input.final,
            input.label,
            input.targetId,
            reconnect,
            snapshot,
            status,
        ]
    )
}
