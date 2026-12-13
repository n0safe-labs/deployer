import { useCallback, useEffect, useReducer, useRef } from 'react'

import type { SetupStreamEvent } from '@deployer/contracts-entities'

import { SETUP_CLAIM_HEADER } from '../../claim-constants'

import { readSetupClaim } from '../claim/claim'
import { createSseParser, eventKey, interpretFrame } from './sse'
import { isSetupRunFinished } from '../tasks/tasks'

/**
 * The install stream (SSE), with the reconnect the handover needs.
 *
 * ── WHY THE STREAM DROPS, AND WHY RETRYING THE SAME URL IS RIGHT ─────────────
 * The ingress is REPLACED during the handover: the bootstrap Traefik releases the entry port and
 * the swarm-managed one binds it. The browser's connection is open across that swap, so it is torn
 * down. The page's origin is `setup.<host>`, and the handover's last act points that hostname at
 * the API, so the URL that answered before the swap answers after it: the router's backend
 * changes, the address does not.
 *
 * ── A CLEAN END IS NOT ALWAYS THE END ────────────────────────────────────────
 * A torn-down stream can end cleanly, which looks like "the work finished". The stream is only
 * finished when `isSetupRunFinished` says so; any other end is a drop, and the connection is
 * made again. The orchestrator replays past events to a new subscriber, and events already shown
 * are skipped (`eventKey`), so the timeline keeps what it had instead of going blank.
 *
 * ── A SILENT SOCKET IS A DEAD SOCKET ─────────────────────────────────────────
 * The server sends a heartbeat every 3 seconds, so a healthy stream always delivers bytes well
 * inside the inactivity window, even while a step waits on something slow.
 */
export const STREAM_PATH = '/setup/stream'
const RETRY_BASE_MS = 1_500
const RETRY_MAX_MS = 5_000
/**
 * Bounded so a genuinely dead stream eventually reports instead of retrying for ever. Long enough
 * to cover the ingress swap on a warm node (setup itself waits up to 90 seconds for it).
 */
const MAX_RETRIES = 30
const INACTIVITY_MS = 10_000

export interface StreamView {
    events: SetupStreamEvent[]
    /** A drop is being retried: the number of the attempt, 0 when connected. */
    reconnectAttempt: number
    /** Gave up after `MAX_RETRIES`, or the server refused the stream. */
    error: string | null
}

type Action =
    | { type: 'events'; events: SetupStreamEvent[] }
    | { type: 'retrying'; attempt: number }
    | { type: 'failed'; message: string }
    | { type: 'reset' }
    | { type: 'clear' }

const INITIAL: StreamView = { events: [], reconnectAttempt: 0, error: null }

function reduce(state: StreamView, action: Action): StreamView {
    switch (action.type) {
        case 'events':
            return {
                events: [...state.events, ...action.events],
                reconnectAttempt: 0,
                error: null,
            }
        case 'retrying':
            return { ...state, reconnectAttempt: action.attempt, error: null }
        case 'failed':
            return { ...state, reconnectAttempt: 0, error: action.message }
        case 'reset':
            return { ...state, reconnectAttempt: 0, error: null }
        case 'clear':
            return INITIAL
    }
}

class StreamHttpError extends Error {
    constructor(readonly status: number) {
        super(
            status === 503
                ? 'The setup service is not reachable yet.'
                : `The setup stream answered HTTP ${String(status)}.`
        )
    }
}

const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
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

export function useSetupStream(options: {
    enabled: boolean
    /**
     * Changes when THIS tab starts (or restarts) a run. A new run is a new timeline: what the old
     * one reported, including its failure, must not decide when the new one is finished.
     */
    session: number
}): StreamView & {
    /** Start over after the stream gave up. */
    retry: () => void
} {
    const [view, dispatch] = useReducer(reduce, INITIAL)
    const [round, nextRound] = useReducer((value: number) => value + 1, 0)
    // The events seen so far, to decide `isSetupRunFinished` without waiting for a render.
    const seen = useRef<{ keys: Set<string>; events: SetupStreamEvent[] }>({
        keys: new Set(),
        events: [],
    })

    const lastSession = useRef(options.session)

    useEffect(() => {
        if (!options.enabled) return

        if (lastSession.current !== options.session) {
            lastSession.current = options.session
            seen.current = { keys: new Set(), events: [] }
            dispatch({ type: 'clear' })
        }

        const lifetime = new AbortController()

        async function attempt(): Promise<'finished' | 'dropped'> {
            // One controller per attempt, so the watchdog can abandon a silent socket without
            // ending the whole subscription.
            const connection = new AbortController()
            const abort = (): void => {
                connection.abort()
            }
            lifetime.signal.addEventListener('abort', abort, { once: true })
            let watchdog: ReturnType<typeof setTimeout> | undefined
            const arm = (): void => {
                clearTimeout(watchdog)
                watchdog = setTimeout(abort, INACTIVITY_MS)
            }

            try {
                const claim = readSetupClaim()
                arm()
                const response = await fetch(STREAM_PATH, {
                    headers: {
                        accept: 'text/event-stream',
                        ...(claim === null
                            ? {}
                            : { [SETUP_CLAIM_HEADER]: claim }),
                    },
                    cache: 'no-store',
                    credentials: 'include',
                    signal: connection.signal,
                })
                if (!response.ok || response.body === null) {
                    throw new StreamHttpError(response.status)
                }

                const reader = response.body.getReader()
                const decoder = new TextDecoder()
                const parser = createSseParser()
                for (;;) {
                    const { done, value } = await reader.read()
                    if (done) break
                    arm()
                    const fresh: SetupStreamEvent[] = []
                    let ended = false
                    for (const frame of parser.push(
                        decoder.decode(value, { stream: true })
                    )) {
                        const message = interpretFrame(frame)
                        if (message.kind === 'stream-error')
                            throw new Error(message.message)
                        if (message.kind === 'done') ended = true
                        if (message.kind !== 'event') continue
                        // A heartbeat proves the socket is alive; it is not part of the timeline.
                        if (message.event.type === 'heartbeat') continue
                        const key = eventKey(frame)
                        if (seen.current.keys.has(key)) continue
                        seen.current.keys.add(key)
                        seen.current.events.push(message.event)
                        fresh.push(message.event)
                    }
                    if (fresh.length > 0)
                        dispatch({ type: 'events', events: fresh })
                    if (isSetupRunFinished(seen.current.events)) {
                        await reader.cancel().catch(() => undefined)
                        return 'finished'
                    }
                    if (ended) break
                }
                // The connection closed before the run finished: a drop, not a result.
                return 'dropped'
            } finally {
                clearTimeout(watchdog)
                lifetime.signal.removeEventListener('abort', abort)
            }
        }

        async function run(): Promise<void> {
            let failures = 0
            while (!lifetime.signal.aborted) {
                let lastReason: string
                try {
                    const before = seen.current.events.length
                    const outcome = await attempt()
                    if (outcome === 'finished') return
                    if (seen.current.events.length > before) failures = 0
                    lastReason =
                        'The connection to setup closed before the install finished.'
                } catch (error: unknown) {
                    // The loop condition was checked before an await; the subscription can be
                    // aborted while `attempt()` is in flight.
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- abort can land during await
                    if (lifetime.signal.aborted) return
                    lastReason =
                        error instanceof StreamHttpError
                            ? error.message
                            : 'The connection to setup was lost.'
                }
                failures += 1
                if (failures > MAX_RETRIES) {
                    dispatch({
                        type: 'failed',
                        message: `${lastReason} Setup is probably still running; reconnect to keep watching.`,
                    })
                    return
                }
                dispatch({ type: 'retrying', attempt: failures })
                await sleep(
                    Math.min(RETRY_BASE_MS * failures, RETRY_MAX_MS),
                    lifetime.signal
                )
            }
        }

        dispatch({ type: 'reset' })
        void run()
        return () => {
            lifetime.abort()
        }
    }, [options.enabled, options.session, round])

    const retry = useCallback(() => {
        nextRound()
    }, [])

    return { ...view, retry }
}
