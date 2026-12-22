import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import {
    DRIFT_DOCKER_DEPENDENCY,
    DRIFT_TRIGGER_DEPENDENCY,
} from '@deployer/fleet-contracts/modules/drift-reconciliation/schemas'
import { deploymentPeerContract } from '@deployer/runtime-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { signSystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'

import { SystemActorClients } from '@/core/ports/system-actor-clients.port'

import { DriftReconciliationRefusedError } from './drift-reconciliation.errors'
import {
    DRIFT_MANAGED_LABEL,
    DRIFT_MANAGED_REASON_LABEL,
    DRIFT_MANUAL_PATH,
    DRIFT_TRIGGER_DEPENDENCY_NAME,
    DRIFT_TRIGGER_UNAVAILABLE,
    describeDriftError,
    dockerRefusal,
    observationFromLabels,
    triggerRefusal,
    type DriftObservedWorkload,
} from './drift-reconciliation.rules'

/** The actual-state read is scoped to one organization/environment scan. */
export type DriftActualStateInput = {
    readonly organizationId: string
    readonly environment: string
    readonly serviceIds: readonly string[]
}

export type DriftActualStateRead = {
    readonly observations: readonly DriftObservedWorkload[]
    readonly containerCount: number
    readonly swarmServiceCount: number
}

export type DriftActualStatePortShape = {
    readonly readActualState: (
        input: DriftActualStateInput
    ) => Effect.Effect<DriftActualStateRead, DriftReconciliationRefusedError>
}

function refused(
    refusal: {
        readonly code: string
        readonly dependency: string
        readonly reason: string
        readonly manualPath: string
    },
    reportId: string | null = null,
    actionId: string | null = null
): DriftReconciliationRefusedError {
    return new DriftReconciliationRefusedError({
        ...refusal,
        reportId,
        actionId,
    })
}

/**
 * Live actual-state adapter over the node's Docker engine:
 * - running containers labelled `deployer.managed=true` and
 *   `deployer.managed_reason=deployment_execution`;
 * - Swarm services carrying the same deployment-execution labels.
 *
 * When the engine is not in context or either list call fails, the adapter
 * fails with a typed refusal naming `docker-engine`; it never returns an empty
 * observation list as if actual state were clean.
 */
class LiveDriftActualStatePort implements DriftActualStatePortShape {
    readActualState(
        input: DriftActualStateInput
    ): ReturnType<DriftActualStatePortShape['readActualState']> {
        return Effect.gen(function* () {
            const engineOption = yield* Effect.serviceOption(DockerEngine)
            if (engineOption._tag === 'None') {
                return yield* Effect.fail(
                    refused(
                        dockerRefusal(
                            'The Docker engine is not available in this process, so labeled running containers and Swarm services could not be read.'
                        )
                    )
                )
            }
            const engine = engineOption.value

            const containersResult = yield* Effect.result(
                engine.containers.list({
                    all: false,
                    filters: {
                        label: [
                            `${DRIFT_MANAGED_LABEL}=true`,
                            `${DRIFT_MANAGED_REASON_LABEL}=deployment_execution`,
                        ],
                    },
                })
            )
            if (containersResult._tag === 'Failure') {
                return yield* Effect.fail(
                    refused(
                        dockerRefusal(
                            `The Docker engine could not list running deployment containers: ${describeDriftError(containersResult.failure)}`
                        )
                    )
                )
            }

            const servicesResult = yield* Effect.result(
                engine.swarmServices.list()
            )
            if (servicesResult._tag === 'Failure') {
                return yield* Effect.fail(
                    refused(
                        dockerRefusal(
                            `The Docker engine could not list Swarm services: ${describeDriftError(servicesResult.failure)}`
                        )
                    )
                )
            }

            const wanted =
                input.serviceIds.length === 0 ? null : new Set(input.serviceIds)
            const observations: DriftObservedWorkload[] = []

            for (const container of containersResult.success) {
                const observation = observationFromLabels({
                    labels: container.Labels,
                    image: container.Image,
                    source: 'container',
                })
                if (observation === null) continue
                if (wanted !== null && !wanted.has(observation.serviceId)) {
                    continue
                }
                observations.push(observation)
            }

            for (const service of servicesResult.success) {
                const labels = {
                    ...service.Spec.Labels,
                    ...(service.Spec.TaskTemplate?.ContainerSpec?.Labels ??
                        {}),
                }
                const observation = observationFromLabels({
                    labels,
                    image: service.Spec.TaskTemplate?.ContainerSpec?.Image,
                    source: 'swarm_service',
                })
                if (observation === null) continue
                if (wanted !== null && !wanted.has(observation.serviceId)) {
                    continue
                }
                observations.push(observation)
            }

            return {
                observations,
                containerCount: containersResult.success.length,
                swarmServiceCount: servicesResult.success.length,
            }
        })
    }
}

/** The tag and its one live implementation: Docker labeled actual state. */
export class DriftActualStatePort extends Context.Service<
    DriftActualStatePort,
    DriftActualStatePortShape
>()('fleet/DriftActualStatePort') {
    static readonly live = LiveDriftActualStatePort
}

export type DriftReconcileTriggerInput = {
    readonly organizationId: string
    readonly environment: string
    readonly environmentId: string | null
    readonly serviceId: string
    readonly expectedDeploymentId: string
    readonly expectedImageRef: string
    readonly deliveryId: string
}

export type DriftReconcileTriggerResult = {
    readonly deploymentId: string
    readonly status: string
}

export type DriftReconcileTriggerPortShape = {
    readonly trigger: (
        input: DriftReconcileTriggerInput
    ) => Effect.Effect<
        DriftReconcileTriggerResult,
        DriftReconciliationRefusedError
    >
}

/**
 * Live reconcile trigger: calls runtime's `deploymentPeerContract.triggerAsSystem`
 * with a signed system-actor claim naming `fleet-drift-reconcile`. Runtime
 * resolves the saved service/environment and queues a normal deployment, so the
 * action ledger records the real deployment id, never a fabricated success.
 */
class LiveDriftReconcileTriggerPort implements DriftReconcileTriggerPortShape {
    trigger(
        input: DriftReconcileTriggerInput
    ): ReturnType<DriftReconcileTriggerPortShape['trigger']> {
        return Effect.gen(function* () {
            const clientsOption =
                yield* Effect.serviceOption(SystemActorClients)
            if (clientsOption._tag === 'None') {
                return yield* Effect.fail(
                    refused(
                        triggerRefusal(
                            'System-actor service clients are not wired in this process, so the runtime deployment trigger cannot be called.'
                        )
                    )
                )
            }
            const clients = clientsOption.value

            const secretOption = yield* Effect.serviceOption(PlatformSecret)
            if (secretOption._tag === 'None') {
                return yield* Effect.fail(
                    refused(
                        triggerRefusal(
                            'The platform secret is not available, so a system-actor claim for the runtime deployment trigger cannot be signed.'
                        )
                    )
                )
            }
            const secret = yield* secretOption.value.get().pipe(Effect.orDie)
            if (secret === null || secret === '') {
                return yield* Effect.fail(
                    refused(
                        triggerRefusal(
                            'The platform secret is not configured, so a system-actor claim for the runtime deployment trigger cannot be signed.'
                        )
                    )
                )
            }

            const token = yield* Effect.try({
                try: () =>
                    signSystemActorClaim(
                        {
                            source: 'fleet-drift-reconcile',
                            deliveryId: input.deliveryId,
                            aud: 'runtime',
                        },
                        secret
                    ),
                catch: (cause) =>
                    refused(
                        triggerRefusal(
                            `Signing the runtime system-actor claim failed: ${describeDriftError(cause)}`
                        )
                    ),
            })

            const client = yield* Effect.try({
                try: () =>
                    clients.systemActorClientFor(
                        'runtime',
                        deploymentPeerContract,
                        token
                    ),
                catch: (cause) =>
                    refused(
                        triggerRefusal(
                            `The runtime deployment client could not be created: ${describeDriftError(cause)}`
                        )
                    ),
            })

            const started = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await client.triggerAsSystem({
                        serviceId: input.serviceId,
                        environment: input.environment,
                        ...(input.environmentId === null
                            ? {}
                            : { environmentId: input.environmentId }),
                    })
                    signal.throwIfAborted()
                    return result
                },
                catch: (cause) =>
                    refused({
                        code: 'runtime_trigger_failed',
                        dependency: DRIFT_TRIGGER_DEPENDENCY_NAME,
                        reason: `The runtime deployment trigger refused or failed: ${describeDriftError(cause)}`,
                        manualPath: DRIFT_MANUAL_PATH,
                    }),
            })

            return {
                deploymentId: started.deploymentId,
                status: started.status,
            }
        })
    }
}

/** The tag and its one live implementation: runtime system-actor trigger. */
export class DriftReconcileTriggerPort extends Context.Service<
    DriftReconcileTriggerPort,
    DriftReconcileTriggerPortShape
>()('fleet/DriftReconcileTriggerPort') {
    static readonly live = LiveDriftReconcileTriggerPort
}

export const DRIFT_ACTUAL_DEPENDENCY = DRIFT_DOCKER_DEPENDENCY
export const DRIFT_TRIGGER_REFUSAL_DEPENDENCY = DRIFT_TRIGGER_DEPENDENCY
export const DRIFT_TRIGGER_REFUSAL_CODE = DRIFT_TRIGGER_UNAVAILABLE
