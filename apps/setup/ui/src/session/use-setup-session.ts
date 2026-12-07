import { useCallback, useEffect, useRef, useState } from 'react'

import { errorCode, getErrorMessage } from '@/lib/errors'
import type {
    SetupSessionChannel,
    SetupSessionDraft,
    SetupSnapshot,
    SetupStreamEvent,
} from '@/transport/session-channel'

export type ConnectionState =
    | { readonly state: 'idle'; readonly attempt: 0 }
    | { readonly state: 'connecting'; readonly attempt: number }
    | { readonly state: 'live'; readonly attempt: 0 }
    | {
          readonly state: 'reconnecting'
          readonly attempt: number
          readonly error: string | null
      }

const RETRY_BASE_MS = 1_500
const RETRY_MAX_MS = 5_000
const MAX_RETRIES = 30
const MAX_EVENTS = 2_000
const IDLE_CONNECTION: ConnectionState = { state: 'idle', attempt: 0 }

function shouldStream(snapshot: SetupSnapshot | null): boolean {
    if (snapshot === null) return false
    if (snapshot.status === 'applying' || snapshot.status === 'failed') {
        return true
    }
    return (
        snapshot.gate.open &&
        snapshot.status !== 'succeeded' &&
        snapshot.status !== 'cancelled'
    )
}

function appendEvent(
    events: readonly SetupStreamEvent[],
    event: SetupStreamEvent
): SetupStreamEvent[] {
    const next = [...events, event]
    return next.length > MAX_EVENTS
        ? next.slice(next.length - MAX_EVENTS)
        : next
}

function replaceStep(
    snapshot: SetupSnapshot,
    step: SetupSnapshot['steps'][number]
): SetupSnapshot {
    const index = snapshot.steps.findIndex(
        (candidate) => candidate.id === step.id
    )
    const steps =
        index === -1
            ? [...snapshot.steps, step]
            : snapshot.steps.map((candidate, at) =>
                  at === index ? step : candidate
              )
    return { ...snapshot, steps }
}

const delay = (ms: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
        const timer = setTimeout(resolve, ms)
        signal.addEventListener(
            'abort',
            () => {
                clearTimeout(timer)
                resolve()
            },
            { once: true }
        )
    })

/**
 * The browser's setup session.
 *
 * It owns the presentation-side resume only: load a snapshot + non-secret
 * draft, then follow the contract's event iterator from the last sequence.
 * Transport retries live in the oRPC link; this loop handles session-level
 * resume (`afterSequence`, snapshot-first replay) and never starts an
 * implementation again.
 */
export function useSetupSession(channel: SetupSessionChannel) {
    const [snapshot, setSnapshotState] = useState<SetupSnapshot | null>(null)
    const [engineDraft, setEngineDraft] = useState<SetupSessionDraft | null>(
        null
    )
    const [events, setEvents] = useState<SetupStreamEvent[]>([])
    const [loading, setLoading] = useState(true)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [loadErrorCode, setLoadErrorCode] = useState<string | null>(null)
    const [connection, setConnection] = useState<ConnectionState>({
        state: 'idle',
        attempt: 0,
    })
    const [streamNonce, setStreamNonce] = useState(0)
    const lastSequence = useRef(0)
    const lastRunId = useRef<string | null>(null)
    const seenSequences = useRef(new Set<number>())
    const terminalSeen = useRef(false)

    const replaceSnapshot = useCallback((next: SetupSnapshot) => {
        if (lastRunId.current !== null && lastRunId.current !== next.runId) {
            lastSequence.current = 0
            seenSequences.current = new Set()
            terminalSeen.current = false
            setEvents([])
        }
        lastRunId.current = next.runId
        setSnapshotState(next)
    }, [])

    // The first load has no synchronous loading transition: `loading` starts
    // true, and this only touches state after its first await.
    const loadSnapshot =
        useCallback(async (): Promise<SetupSnapshot | null> => {
            try {
                const [next, draft] = await Promise.all([
                    channel.snapshot(),
                    channel.draft().catch(() => null),
                ])
                replaceSnapshot(next)
                if (draft !== null) setEngineDraft(draft)
                return next
            } catch (error: unknown) {
                setLoadErrorCode(errorCode(error))
                setLoadError(
                    getErrorMessage(error, 'The setup service did not answer.')
                )
                return null
            }
        }, [channel, replaceSnapshot])

    const refresh = useCallback(async (): Promise<SetupSnapshot | null> => {
        setLoading(true)
        setLoadError(null)
        setLoadErrorCode(null)
        try {
            return await loadSnapshot()
        } finally {
            setLoading(false)
        }
    }, [loadSnapshot])

    useEffect(() => {
        // The initial load only sets state after its first await, and `loading`
        // starts true, so this cannot cascade a synchronous render.
        // eslint-disable-next-line react-hooks/set-state-in-effect -- initial async load
        void loadSnapshot()
    }, [loadSnapshot])

    const streamEnabled = shouldStream(snapshot)

    useEffect(() => {
        if (!streamEnabled) return

        const lifetime = new AbortController()
        let disposed = false
        terminalSeen.current = false

        async function run(): Promise<void> {
            let failures = 0
            while (!lifetime.signal.aborted && !disposed) {
                let lastReason: string
                try {
                    setConnection({ state: 'connecting', attempt: failures })
                    const iterator = channel.events({
                        ...(lastSequence.current === 0
                            ? {}
                            : { afterSequence: lastSequence.current }),
                        signal: lifetime.signal,
                    })
                    setConnection({ state: 'live', attempt: 0 })
                    let finished = false
                    for await (const event of iterator) {
                        // The loop condition was checked before an await; the
                        // subscription can be aborted or disposed while waiting
                        // for the next event.
                        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- abort can land during await
                        if (lifetime.signal.aborted || disposed) break
                        if (seenSequences.current.has(event.sequence)) continue
                        seenSequences.current.add(event.sequence)
                        if (seenSequences.current.size > 5_000) {
                            seenSequences.current = new Set([event.sequence])
                        }
                        lastSequence.current = Math.max(
                            lastSequence.current,
                            event.sequence
                        )
                        if (event.type === 'heartbeat') continue

                        if (event.type === 'snapshot') {
                            replaceSnapshot(event.snapshot)
                            continue
                        }

                        if (event.type === 'step') {
                            // The snapshot is the authoritative step state; a
                            // replayed log/event history must not regress it.
                            setSnapshotState((current) =>
                                current === null
                                    ? current
                                    : replaceStep(current, event.step)
                            )
                            continue
                        }

                        setEvents((current) => appendEvent(current, event))

                        if (event.type === 'state') {
                            setSnapshotState((current) =>
                                current === null
                                    ? current
                                    : {
                                          ...current,
                                          status: event.status,
                                          phase: event.phase,
                                      }
                            )
                            if (
                                event.status === 'succeeded' ||
                                event.status === 'cancelled'
                            ) {
                                finished = true
                            }
                        }

                        if (event.type === 'terminal') {
                            setSnapshotState((current) =>
                                current === null
                                    ? current
                                    : { ...current, status: event.status }
                            )
                            terminalSeen.current = true
                            finished = true
                            break
                        }
                    }
                    if (finished || terminalSeen.current) return
                    lastReason =
                        'The connection to setup closed before the install finished.'
                } catch (error: unknown) {
                    // The read above can reject because the subscription was
                    // aborted or disposed while it was awaiting.
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- abort can land during await
                    if (lifetime.signal.aborted || disposed) return
                    lastReason =
                        error instanceof Error
                            ? error.message
                            : 'The connection to setup was lost.'
                }

                failures += 1
                if (failures > MAX_RETRIES) {
                    setConnection({
                        state: 'reconnecting',
                        attempt: failures,
                        error: `${lastReason} Setup may still be running on the server.`,
                    })
                    return
                }
                setConnection({
                    state: 'reconnecting',
                    attempt: failures,
                    error: lastReason,
                })
                await delay(
                    Math.min(RETRY_BASE_MS * failures, RETRY_MAX_MS),
                    lifetime.signal
                )
            }
        }

        void run()
        return () => {
            disposed = true
            lifetime.abort()
        }
    }, [channel, streamEnabled, streamNonce, replaceSnapshot])

    /** Start a fresh timeline (a new apply, or a retry of a failed run). */
    const restartStream = useCallback(() => {
        lastSequence.current = 0
        seenSequences.current = new Set()
        terminalSeen.current = false
        setEvents([])
        setStreamNonce((value) => value + 1)
    }, [])

    const reconnect = useCallback(() => {
        setStreamNonce((value) => value + 1)
    }, [])

    return {
        snapshot,
        engineDraft,
        events,
        loading,
        loadError,
        loadErrorCode,
        connection: streamEnabled ? connection : IDLE_CONNECTION,
        refresh,
        replaceSnapshot,
        restartStream,
        reconnect,
    }
}
