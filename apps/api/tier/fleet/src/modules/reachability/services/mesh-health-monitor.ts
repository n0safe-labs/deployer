import { randomUUID } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { Cause, Context, Effect } from 'effect'

import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'

import { describeFailure } from '@deployer/shared/core/utils/effects'

import { IngressEdgeService } from './ingress-edge/ingress-edge.service'
import {
    planMeshHealth,
    type MeshHealthTransition,
    type MeshLinkHealth,
} from './mesh-health-plan/mesh-health-plan'

/** The facts a notification may render; no secrets and no invented liveness. */
const payloadOf = (
    transition: MeshHealthTransition
): Record<string, unknown> => ({
    memberId: transition.memberId,
    nodeId: transition.nodeId,
    name: transition.name,
    health: transition.health,
    latestHandshakeAt: transition.latestHandshakeAt,
    link: '/dashboard/network/mesh',
})

export type MeshHealthMonitorServiceShape = {
    /**
     * One observation of the mesh link state. Never fails: a read or enqueue failure is
     * logged and the next tick retries. State (baseline, last failure) lives on the
     * instance so successive one-shot ticks advance the same diff.
     */
    readonly tick: () => Effect.Effect<
        void,
        never,
        IngressEdgeService | LocalEventOutboxDispatcherService
    >
}

/**
 * Turns mesh link transitions into outbox events (`NET-064`).
 *
 * The previous state lives on the service instance, so the first observation of a member
 * is a baseline. Everything the decision needs is `planMeshHealth` (pure, spec'd); this
 * service only reads the ingress state, keeps the map and enqueues. The worker task calls
 * `tick()` once per run; there is no loop or host lifetime here.
 */
export class MeshHealthMonitorService extends Context.Service<
    MeshHealthMonitorService,
    MeshHealthMonitorServiceShape
>()('fleet/MeshHealthMonitorService') {
    static readonly live = class MeshHealthMonitorServiceImpl implements MeshHealthMonitorServiceShape {
        private readonly logger = new Logger('MeshHealthMonitor')
        private previous = new Map<string, MeshLinkHealth>()
        private lastFailure: string | null = null

        tick(): ReturnType<MeshHealthMonitorServiceShape['tick']> {
            const { logger } = this
            return Effect.gen({ self: this }, function* () {
                const ingress = yield* IngressEdgeService
                const publisher = yield* LocalEventOutboxDispatcherService

                const state = yield* ingress.mesh()
                const now = new Date()
                const plan = planMeshHealth({
                    previous: this.previous,
                    available: state.available,
                    interfaceUp: state.interfaceUp,
                    members: state.members,
                    now,
                })
                this.previous = new Map(plan.next)
                this.lastFailure = null
                if (plan.transitions.length > 0) {
                    logger.log(
                        `Mesh health transitions: ${plan.transitions.map((transition) => `${transition.eventType}:${transition.memberId}`).join(', ')}`
                    )
                }

                yield* Effect.forEach(
                    plan.transitions,
                    (transition) =>
                        publisher
                            .enqueue({
                                topic: transition.eventType,
                                payload: {
                                    eventId: randomUUID(),
                                    aggregateType: 'mesh-link',
                                    aggregateId: transition.memberId,
                                    eventType: transition.eventType,
                                    version: '1',
                                    occurredAt: now.toISOString(),
                                    payload: payloadOf(transition),
                                },
                            })
                            .pipe(
                                Effect.catchCause((cause) =>
                                    Effect.sync(() => {
                                        logger.warn(
                                            `Mesh link alert for ${transition.memberId} could not be queued: ${describeFailure(Cause.squash(cause))}`
                                        )
                                    })
                                )
                            ),
                    { discard: true }
                )
            }).pipe(
                Effect.catch((error) =>
                    Effect.sync(() => {
                        const message = describeFailure(error)
                        if (message !== this.lastFailure) {
                            logger.warn(`Mesh health check failed: ${message}`)
                            this.lastFailure = message
                        }
                    })
                ),
                // The ingress service's own methods declare their port collaborators in `R`;
                // the worker module's context provides them at runtime.
                Effect.asVoid
            ) as Effect.Effect<
                void,
                never,
                IngressEdgeService | LocalEventOutboxDispatcherService
            >
        }
    }
}
