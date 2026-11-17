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
 * Emits `node.down` / `node.up` to the event bus when the inventory changes state
 * (`OBS-020`). A notification consumer can then page on a node without the fleet UI
 * being open.
 *
 * ── WHY THE FIRST OBSERVATION IS SILENT ─────────────────────────────────────
 * The stream replays the current inventory at boot. Emitting from that snapshot would
 * announce every node as "new" on every restart; only a CHANGE between two observations
 * is an incident.
 */
export class NodeTransitionSubscriber extends Context.Service<
    NodeTransitionSubscriber,
    ServiceLifecycleShape
>()('fleet/NodeTransitionSubscriber') {
    static readonly live = class NodeTransitionSubscriberImpl implements ServiceLifecycleShape {
        constructor(
            private readonly source: NodeTransitionSource,
            private readonly publisher: NodeEventPublisher | null,
            private readonly now: () => Date = () => new Date()
        ) {}

        run(): Effect.Effect<void> {
            const { source, publisher } = this
            if (publisher === null) return Effect.void

            const seen = new Map<string, string>()
            return Stream.runForEach(source.observeNodes(true), (rows) =>
                Effect.forEach(
                    rows,
                    (row) => {
                        const previous = seen.get(row.nodeId)
                        seen.set(row.nodeId, row.state)
                        if (previous === undefined || previous === row.state)
                            return Effect.void
                        return this.publish(row).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `node transition event failed: ${Cause.pretty(cause)}`
                                )
                            )
                        )
                    },
                    { discard: true }
                )
            )
        }

        private publish(
            row: ClusterNodeInventoryRow
        ): Effect.Effect<void, unknown> {
            const { publisher, now } = this
            if (publisher === null) return Effect.void
            const eventType = row.state === 'active' ? 'node.up' : 'node.down'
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
                        state: row.state,
                        isLeader: row.isLeader,
                    },
                },
            })
        }
    }
}
