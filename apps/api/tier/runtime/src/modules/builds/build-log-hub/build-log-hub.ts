import { Cause, Effect, Queue, Stream } from 'effect'

import type { BuildLogLine } from '@deployer/runtime-contracts/modules/builds'

/**
 * C05 — the live build-log fan-out, as a plain process singleton.
 *
 * ── WHY NOT AN EFFECT TAG / NEST PROVIDER ─────────────────────────────────
 * The writer is the artifact builder (an Effect program) and the reader is the
 * SSE handler; both need the SAME in-memory ring, and the builder must be able
 * to publish without resolving a provider from a context the queue worker
 * pins. A module-scope singleton keeps that one ring obvious; nothing here is
 * request-scoped or user data.
 *
 * ── BOUNDED, RESUMABLE ────────────────────────────────────────────────────
 * Only the last `MAX_RING_LINES` lines are kept in memory. A subscriber starts
 * from `afterSeq`, replays what the ring still holds, then follows live. The
 * persisted `build_log_chunks` are the durable half the read API concatenates
 * in front of this stream, so a ring miss is a persisted hit, not a lost line.
 *
 * Closing an attempt ends every subscriber's stream (`Queue.endUnsafe`), and a
 * closed attempt is remembered so a late subscriber gets an ended stream
 * instead of waiting forever. Closed entries carry no lines, and the oldest
 * are evicted, so memory is bounded by open attempts + a small tombstone set.
 */

const MAX_RING_LINES = 500

/** Closed attempts kept as tombstones; the read API never subscribes for a terminal attempt anyway. */
const MAX_CLOSED_ENTRIES = 200

export type BuildLogHubSubscriber = {
    readonly queue: Queue.Queue<BuildLogLine, Cause.Done>
    lastSeq: number
}

type HubState = {
    ring: BuildLogLine[]
    subscribers: Set<BuildLogHubSubscriber>
    closed: boolean
    truncated: boolean
}

const hubs = new Map<string, HubState>()

function stateOf(attemptId: string): HubState {
    const existing = hubs.get(attemptId)
    if (existing !== undefined) return existing
    const created: HubState = {
        ring: [],
        subscribers: new Set(),
        closed: false,
        truncated: false,
    }
    hubs.set(attemptId, created)
    return created
}

/** Drops the oldest closed tombstones; open attempts are never evicted. */
function evictClosed(): void {
    let closed = 0
    for (const state of hubs.values()) if (state.closed) closed += 1
    if (closed <= MAX_CLOSED_ENTRIES) return
    for (const [attemptId, state] of hubs) {
        if (closed <= MAX_CLOSED_ENTRIES) break
        if (!state.closed) continue
        hubs.delete(attemptId)
        closed -= 1
    }
}

/**
 * Publishes one captured line. A closed attempt drops the line: the terminal
 * state (and the persisted chunks) are authoritative, not a late writer.
 */
export function publish(attemptId: string, line: BuildLogLine): void {
    const state = stateOf(attemptId)
    if (state.closed) return
    state.ring.push(line)
    if (state.ring.length > MAX_RING_LINES) {
        state.ring.splice(0, state.ring.length - MAX_RING_LINES)
    }
    for (const subscriber of state.subscribers) {
        if (line.seq <= subscriber.lastSeq) continue
        subscriber.lastSeq = line.seq
        Queue.offerUnsafe(subscriber.queue, line)
    }
}

/**
 * Follows an attempt from `afterSeq`, replaying the ring before live lines.
 * A closed attempt yields an already-ended stream.
 */
export function subscribe(
    attemptId: string,
    afterSeq = 0
): Effect.Effect<Stream.Stream<BuildLogLine>> {
    const existing = hubs.get(attemptId)
    if (existing !== undefined && existing.closed) {
        return Effect.succeed(Stream.empty)
    }
    return Effect.map(Queue.unbounded<BuildLogLine, Cause.Done>(), (queue) => {
        const state = stateOf(attemptId)
        const subscriber: BuildLogHubSubscriber = {
            queue,
            lastSeq: afterSeq,
        }
        state.subscribers.add(subscriber)
        // Synchronous on purpose: no publish can interleave between the replay
        // and the registration, so a line is never delivered twice or lost.
        for (const line of state.ring) {
            if (line.seq <= subscriber.lastSeq) continue
            subscriber.lastSeq = line.seq
            Queue.offerUnsafe(queue, line)
        }
        return Stream.fromQueue(queue).pipe(
            Stream.ensuring(
                Effect.sync(() => {
                    state.subscribers.delete(subscriber)
                })
            )
        )
    })
}

/** True when the current process dropped lines for this attempt (capture budget hit). */
export function isTruncated(attemptId: string): boolean {
    return hubs.get(attemptId)?.truncated === true
}

/** Marks the live stream truncated; the caller also persists the flag on the attempt. */
export function markTruncated(attemptId: string): void {
    stateOf(attemptId).truncated = true
}

/**
 * Ends the attempt's live stream for every subscriber and frees the ring. The
 * tombstone is kept so a late subscriber ends immediately.
 */
export function close(attemptId: string): void {
    const state = stateOf(attemptId)
    if (state.closed) return
    state.closed = true
    state.ring = []
    state.truncated = false
    for (const subscriber of state.subscribers) {
        Queue.endUnsafe(subscriber.queue)
    }
    state.subscribers.clear()
    evictClosed()
}

/** Spec seam: forget every hub so tests do not share rings. */
export function reset(): void {
    for (const state of hubs.values()) {
        for (const subscriber of state.subscribers) {
            Queue.endUnsafe(subscriber.queue)
        }
    }
    hubs.clear()
}

/**
 * The process-wide hub. A singleton object instead of a bare module of
 * functions so the executor and the SSE handler name the same instance and a
 * future test can double it without module mocking.
 */
export const buildLogHub = {
    publish,
    subscribe,
    isTruncated,
    markTruncated,
    close,
    reset,
} as const
