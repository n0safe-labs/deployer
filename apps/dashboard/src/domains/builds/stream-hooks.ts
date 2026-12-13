'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import type { BuildAttempt, BuildLogLine } from '@deployer/bff-contracts'

import { buildsEndpoints } from './endpoints'
import { useBuildLogs } from './hooks'
import { logRedactions, mergeBuildLogLines, type BuildLogEntry } from './model'

/** Consecutive reconnects before the stream is declared lost. */
const RECONNECT_ATTEMPTS = 5
/** A connection that stayed up this long resets the retry budget. */
const STABLE_CONNECTION_MS = 30_000
/**
 * A build step can be quiet for minutes (a compile, a package download). Five
 * minutes is long enough to be legitimate and short enough that a half-open
 * socket is not reported as live forever.
 */
const LOG_QUIET_MS = 5 * 60_000

/** The first history page; the feed pages forward from its `nextSeq`. */
const HISTORY_PAGE_LIMIT = 1_000
/** Bounded forward paging: a 2 MiB runtime capture is far below this. */
const MAX_HISTORY_PAGES = 50

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function backoffMs(retry: number): number {
    return Math.min(15_000, 1_000 * 2 ** retry)
}

export interface BuildLogFeed {
    /** Oldest first, bounded by the model's window. */
    lines: BuildLogEntry[]
    /** The persisted page: its `truncated` and `totalLines` are the server's bounds. */
    totalLines: number | null
    serverTruncated: boolean
    loading: boolean
    historyError: string | null
    streaming: boolean
    retrying: boolean
    /** The stream ended because the attempt is terminal and no more lines will arrive. */
    ended: boolean
    error: string | null
    redactions: number
    /** Lines this window dropped from the front; the server's total stays authoritative. */
    dropped: number
    /** Re-read the persisted history and resume the stream from the latest seq. */
    refresh: () => void
    /** Reconnect now, resuming after the latest seq. */
    reconnect: () => void
}

interface FollowStatus {
    streaming: boolean
    error: string | null
    retrying: boolean
    ended: boolean
}

/**
 * Follow one attempt's log: the persisted history first, then the live SSE tail.
 *
 * One connection per open viewer; no poll. A reconnect resumes with the highest
 * `seq` already shown (`afterSeq`), and `mergeBuildLogLines` makes a re-delivered
 * line harmless. The stream stops cleanly as soon as the attempt is terminal and
 * nothing new arrived, so a settled build never leaves an endless reconnect loop;
 * a running build still gets a bounded retry budget and a quiet-socket watchdog.
 */
export function useBuildLogFeed(
    attempt: Pick<BuildAttempt, 'id' | 'state'> | null,
    enabled = true
): BuildLogFeed {
    const attemptId = attempt?.id ?? null
    const streamEnabled = enabled && attemptId !== null
    const terminal =
        attempt !== null &&
        attempt.state !== 'queued' &&
        attempt.state !== 'running'

    const history = useBuildLogs(attemptId, streamEnabled)
    const [lines, setLines] = useState<BuildLogEntry[]>([])
    const [streaming, setStreaming] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [retrying, setRetrying] = useState(false)
    const [ended, setEnded] = useState(false)
    const [reconnectNonce, setReconnectNonce] = useState(0)

    const highestSeq = useRef(0)
    const terminalRef = useRef(terminal)

    useEffect(() => {
        terminalRef.current = terminal
    }, [terminal])

    // A new attempt is a new window: the previous build's lines must not be
    // attributed to this one.
    /* eslint-disable react-hooks/set-state-in-effect -- the log window resets when its attempt changes */
    useEffect(() => {
        setLines([])
        highestSeq.current = 0
        setStreaming(false)
        setError(null)
        setRetrying(false)
        setEnded(false)
    }, [attemptId, streamEnabled])
    /* eslint-enable react-hooks/set-state-in-effect */

    useEffect(() => {
        const page = history.data
        if (page === undefined || attemptId === null) return
        highestSeq.current = Math.max(highestSeq.current, page.nextSeq)
        for (const line of page.lines) {
            highestSeq.current = Math.max(highestSeq.current, line.seq)
        }
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the persisted page replaces the previous window
        setLines((current) => {
            const merged = mergeBuildLogLines(page.lines, current)
            return merged.lines
        })
        if (!page.hasMore) return
        // The contract pages forward by `afterSeq`; stop at the last page so a
        // large persisted capture does not leave a gap before the live tail.
        const controller = new AbortController()
        void (async () => {
            let cursor = page.nextSeq
            for (let fetched = 1; fetched < MAX_HISTORY_PAGES; fetched += 1) {
                try {
                    const next = await buildsEndpoints.logs.call(
                        {
                            params: { id: attemptId },
                            query: {
                                limit: HISTORY_PAGE_LIMIT,
                                afterSeq: cursor,
                            },
                        },
                        { signal: controller.signal }
                    )
                    if (controller.signal.aborted) return
                    highestSeq.current = Math.max(
                        highestSeq.current,
                        next.nextSeq
                    )
                    setLines(
                        (current) =>
                            mergeBuildLogLines(current, next.lines).lines
                    )
                    cursor = next.nextSeq
                    if (!next.hasMore) return
                } catch {
                    // The first page already answered; a later page failing
                    // leaves the lines shown and the notice says the window is
                    // bounded. The stream still resumes from the highest seq.
                    return
                }
            }
        })()
        return () => {
            controller.abort()
        }
    }, [history.data, attemptId])

    const refresh = useCallback(() => {
        void history.refetch()
        setReconnectNonce((current) => current + 1)
    }, [history])

    const reconnect = useCallback(() => {
        setReconnectNonce((current) => current + 1)
    }, [])

    useEffect(() => {
        if (!streamEnabled) return
        let disposed = false
        let retries = 0
        let timer: ReturnType<typeof setTimeout> | null = null
        let controller: AbortController | null = null
        let subscription: { unsubscribe: () => void } | null = null
        let lastValueAt = Date.now()
        let connectedAt = 0

        const cleanup = () => {
            controller?.abort()
            subscription?.unsubscribe()
            controller = null
            subscription = null
        }

        const report = (status: FollowStatus) => {
            if (disposed) return
            setStreaming(status.streaming)
            setError(status.error)
            setRetrying(status.retrying)
            setEnded(status.ended)
        }

        const scheduleRetry = (cause: string | null, received: boolean) => {
            cleanup()
            if (disposed) return
            if (terminalRef.current && !received) {
                // The build is settled and this connection added nothing: the
                // log is complete. Waiting for another event would loop forever.
                report({
                    streaming: false,
                    error: null,
                    retrying: false,
                    ended: true,
                })
                return
            }
            if (retries >= RECONNECT_ATTEMPTS) {
                report({
                    streaming: false,
                    error:
                        cause ?? 'The log stream ended before the build did.',
                    retrying: false,
                    ended: false,
                })
                return
            }
            retries += 1
            report({
                streaming: false,
                error: cause,
                retrying: true,
                ended: false,
            })
            timer = setTimeout(
                () => {
                    timer = null
                    connect()
                },
                backoffMs(retries - 1)
            )
        }

        const connect = () => {
            if (disposed) return
            const current = new AbortController()
            controller = current
            lastValueAt = Date.now()
            connectedAt = Date.now()
            let received = false
            void (async () => {
                try {
                    const afterSeq = highestSeq.current
                    const stream = await buildsEndpoints.logStream.call(
                        {
                            params: { id: attemptId },
                            query: afterSeq > 0 ? { afterSeq } : {},
                        },
                        { signal: current.signal }
                    )
                    if (current.signal.aborted) return
                    report({
                        streaming: true,
                        error: null,
                        retrying: false,
                        ended: false,
                    })
                    subscription = stream.subscribe({
                        next: (line: BuildLogLine) => {
                            if (disposed || current.signal.aborted) return
                            received = true
                            lastValueAt = Date.now()
                            if (
                                Date.now() - connectedAt >
                                STABLE_CONNECTION_MS
                            ) {
                                retries = 0
                            }
                            highestSeq.current = Math.max(
                                highestSeq.current,
                                line.seq
                            )
                            setLines((previous) => {
                                const merged = mergeBuildLogLines(previous, [
                                    line,
                                ])
                                return merged.lines
                            })
                        },
                        error: (cause: unknown) => {
                            if (disposed || current.signal.aborted) return
                            scheduleRetry(messageOf(cause), received)
                        },
                        complete: () => {
                            if (disposed || current.signal.aborted) return
                            cleanup()
                            if (terminalRef.current) {
                                report({
                                    streaming: false,
                                    error: null,
                                    retrying: false,
                                    ended: true,
                                })
                                return
                            }
                            scheduleRetry(
                                'The log stream ended before the build did.',
                                received
                            )
                        },
                    })
                } catch (cause) {
                    if (current.signal.aborted) return
                    scheduleRetry(messageOf(cause), false)
                }
            })()
        }

        // Local connection watchdog (not a poll): re-armed setTimeout chain
        // checks the last-value timestamp; the retry path owns reconnects.
        let watchdog: ReturnType<typeof setTimeout> | undefined
        const armWatchdog = (): void => {
            watchdog = setTimeout(
                () => {
                    if (
                        !disposed &&
                        controller !== null &&
                        !terminalRef.current &&
                        Date.now() - lastValueAt > LOG_QUIET_MS
                    ) {
                        scheduleRetry(
                            'The log stream went quiet and the connection was reset.',
                            true
                        )
                    }
                    if (!disposed) armWatchdog()
                },
                Math.max(1_000, Math.floor(LOG_QUIET_MS / 10))
            )
        }
        armWatchdog()

        connect()

        return () => {
            disposed = true
            if (timer !== null) clearTimeout(timer)
            if (watchdog !== undefined) clearTimeout(watchdog)
            cleanup()
        }
    }, [attemptId, streamEnabled, reconnectNonce])

    return {
        lines,
        totalLines: history.data?.totalLines ?? null,
        serverTruncated: history.data?.truncated ?? false,
        loading: streamEnabled && history.isPending,
        historyError: history.error === null ? null : messageOf(history.error),
        streaming,
        retrying,
        ended,
        error,
        redactions: logRedactions(lines),
        dropped:
            history.data === undefined
                ? 0
                : Math.max(0, history.data.totalLines - lines.length),
        refresh,
        reconnect,
    }
}
