import { randomUUID } from 'node:crypto'

import { Cause, Context, Effect, Stream } from 'effect'

import type { ClusterNodeInventoryRow } from '@deployer/fleet-contracts'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

/** What the outbox needs; structural so this file does not import the dispatcher class. */
export type NodeEventPublisher = {
    readonly enqueue: (input: {
        readonly topic: string
        readonly payload: Record<string, unknown>
    }) => Effect.Effect<void, unknown>
}

export type NodeTransitionSource = {
    readonly observeNodes: (
        includeDown: boolean
    ) => Stream.Stream<ClusterNodeInventoryRow[]>
}

/**
 * How long a node may go without reporting before the fleet calls it silent.
 *
 * The same 5 minutes the dashboard's presence rule uses (`node-presence.ts`), so
 * `/nodes` and the inbox cannot disagree about the same machine.
 */
export const NODE_SILENCE_MS = 5 * 60_000

const ageOf = (row: ClusterNodeInventoryRow, now: number): number | null => {
    if (row.lastSeenAt === null) return null
    const seen = Date.parse(row.lastSeenAt)
    return Number.isNaN(seen) ? null : now - seen
}

/**
 * Emits `node.down` / `node.up` when the inventory changes state and
 * `node.silent` when a node stops answering (`OBS-020`, 33 §4.3).
 *
 * ── WHY THE FIRST OBSERVATION IS SILENT FOR TRANSITIONS ────────────────────
 * The stream replays the current inventory at boot. Emitting a transition from
 * that snapshot would announce every node as "new" on every restart; only a
 * CHANGE between two observations is a transition.
 *
 * ── WHY SILENCE IS NOT A TRANSITION ────────────────────────────────────────
 * A node whose state stays `active` while it stops answering is exactly the
 * outage nobody hears about. Silence is derived from the EVIDENCE
 * (`lastSeenAt`), fired once per node past {@link NODE_SILENCE_MS}, and resolved
 * by the next observation — `node.up` also closes a silence incident, because
 * both key on `node:<id>`.
 */
export class NodeTransitionSubscriber extends Context.Service<
    NodeTransitionSubscriber,
    ServiceLifecycleShape
>()('fleet/NodeTransitionSubscriber') {
    static readonly live = class NodeTransitionSubscriberImpl implements ServiceLifecycleShape {
        constructor(
            private readonly source: NodeTransitionSource,
            private readonly publisher: NodeEventPublisher | null,
            private readonly now: () => Date = () => new Date(),
            private readonly silenceMs: number = NODE_SILENCE_MS
        ) {}

        run(): Effect.Effect<void> {
            const { source, publisher } = this
            if (publisher === null) return Effect.void

            const seen = new Map<string, string>()
            const silent = new Set<string>()
            return Stream.runForEach(source.observeNodes(true), (rows) =>
                Effect.forEach(
                    rows,
                    (row) =>
                        this.observe(row, seen, silent).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `node transition event failed: ${Cause.pretty(cause)}`
                                )
                            )
                        ),
                    { discard: true }
                )
            )
        }

        /** One row in, at most one state event and one silence event out. */
        private observe(
            row: ClusterNodeInventoryRow,
            seen: Map<string, string>,
            silent: Set<string>
        ): Effect.Effect<void, unknown> {
            const previous = seen.get(row.nodeId)
            seen.set(row.nodeId, row.state)

            const transitioned =
                previous !== undefined && previous !== row.state
            const wasSilent = silent.has(row.nodeId)
            const age = ageOf(row, this.now().getTime())
            const isSilent = age !== null && age > this.silenceMs

            if (isSilent) silent.add(row.nodeId)
            else silent.delete(row.nodeId)

            if (transitioned) return this.publish(row)
            if (isSilent && !wasSilent) return this.publishSilent(row, age)
            // Answered again without a state change: close the silence incident.
            if (!isSilent && wasSilent) return this.publish(row, 'node.up')
            return Effect.void
        }

        private publish(
            row: ClusterNodeInventoryRow,
            eventType: 'node.up' | 'node.down' = row.state === 'active'
                ? 'node.up'
                : 'node.down'
        ): Effect.Effect<void, unknown> {
            return this.enqueue(row, eventType, { state: row.state })
        }

        private publishSilent(
            row: ClusterNodeInventoryRow,
            ageMs: number | null
        ): Effect.Effect<void, unknown> {
            return this.enqueue(row, 'node.silent', {
                state: row.state,
                lastSeenAt: row.lastSeenAt,
                silentForMs: ageMs,
            })
        }

        private enqueue(
            row: ClusterNodeInventoryRow,
            eventType: string,
            extra: Record<string, unknown>
        ): Effect.Effect<void, unknown> {
            const { publisher, now } = this
            if (publisher === null) return Effect.void
            return publisher.enqueue({
                topic: eventType,
                payload: {
                    eventId: randomUUID(),
                    aggregateType: 'node',
                    aggregateId: row.nodeId,
                    eventType,
                    version: '1',
                    occurredAt: now().toISOString(),
                    payload: {
                        nodeId: row.nodeId,
                        hostname: row.hostname,
                        isLeader: row.isLeader,
                        ...extra,
                    },
                },
            })
        }
    }
}
