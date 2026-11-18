import { randomUUID } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { Effect, Schedule } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'
import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'

import { describeFailure, recover } from '@/core/effects'

import { IngressEdgeService } from './ingress-edge.service'
import {
    planMeshHealth,
    type MeshHealthTransition,
    type MeshLinkHealth,
} from './mesh-health-plan'

export const MESH_HEALTH_MONITOR = Symbol('fleet:mesh-health-monitor')

/** One look a minute: the handshake window is minutes wide, so more often would only add noise. */
export const MESH_HEALTH_INTERVAL_MS = 60_000

/** The context's ports are not populated while the module is being built; let the app start first. */
const STARTUP_DELAY_MS = 15_000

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

/**
 * Turns mesh link transitions into outbox events (`NET-064`).
 *
 * The previous state lives in this closure, so the first observation of a member is a baseline.
 * Everything the decision needs is `planMeshHealth` (pure, spec'd); this loop only reads the
 * ingress state, keeps the map and enqueues. It is a module registration rather than a service
 * because it needs the Effect context of the module (the ingress service and the outbox) while
 * it runs, and the app host is what owns that fiber's lifetime.
 */
export function startMeshHealthMonitor(
    host: EffectHostShape,
    intervalMs: number = MESH_HEALTH_INTERVAL_MS,
    initialDelayMs: number = STARTUP_DELAY_MS
) {
    const logger = new Logger('MeshHealthMonitor')
    let previous = new Map<string, MeshLinkHealth>()

    const stop = host.fork(
        'fleet/mesh-health-monitor',
        Effect.sleep(initialDelayMs).pipe(
            Effect.andThen(
                Effect.repeat(
                    recover(
                        Effect.gen(function* () {
                            const ingress = yield* IngressEdgeService
                            const publisher = yield* LocalEventOutboxDispatcherService

                            const state = yield* ingress.mesh()
                            const now = new Date()
                            const plan = planMeshHealth({
                                previous,
                                available: state.available,
                                interfaceUp: state.interfaceUp,
                                members: state.members,
                                now,
                            })
                            previous = new Map(plan.next)

                            yield* Effect.forEach(
                                plan.transitions,
                                (transition) =>
                                    publisher
                                        .enqueue({
                                            topic: transition.eventType,
                                            payload: {
                                                eventId: randomUUID(),
                                                aggregateType: 'mesh-link',
                                                aggregateId:
                                                    transition.memberId,
                                                eventType:
                                                    transition.eventType,
                                                version: '1',
                                                occurredAt:
                                                    now.toISOString(),
                                                payload: payloadOf(transition),
                                            },
                                        })
                                        .pipe(
                                            Effect.catchCause((cause) =>
                                                Effect.logWarning(
                                                    `Mesh link alert for ${transition.memberId} could not be queued: ${String(cause)}`
                                                )
                                            )
                                        ),
                                { discard: true }
                            )
                        }),
                        (error) =>
                            Effect.sync(() => {
                                logger.warn(
                                    `Mesh health check failed: ${describeFailure(error)}`
                                )
                            })
                    ),
                    Schedule.spaced(intervalMs)
                )
            )
        )
    )

    return {
        async onApplicationShutdown(): Promise<void> {
            await stop()
        },
    }
}
