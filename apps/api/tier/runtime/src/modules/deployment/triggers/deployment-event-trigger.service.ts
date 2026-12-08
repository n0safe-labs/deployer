import { Context, Effect } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'

import type { DeploymentTriggerFromEventInput } from '@deployer/runtime-contracts/modules/deployment/crud'
import type { DeploymentStatus } from '@deployer/runtime-contracts/modules/deployment/schemas'

import {
    DeploymentTriggerRegistry,
    type TriggerSourceServices,
} from './deployment-trigger-registry.service'
import { SystemDeploymentsPort } from './deployment-trigger.ports'

export type DeploymentEventTriggerResult =
    | { dispatched: true; sourceId: string; deploymentId: string; reason: null }
    | {
          dispatched: false
          sourceId: string | null
          deploymentId: null
          reason: string
      }

/** One dispatch: the answer the webhook needs, plus every deployment it queued (a monorepo names several). */
export type DeploymentTriggerDispatch = {
    readonly result: DeploymentEventTriggerResult
    readonly deployments: readonly {
        readonly id: string
        readonly status: DeploymentStatus
    }[]
}

/**
 * Turns a provider event into a deployment, acting as a SYSTEM component.
 *
 * Asks the registry which source owns the event and what inputs it produces, then queues each
 * through `DeploymentService.triggerDeploymentAsSystem` — the same path the API uses, minus
 * the user-membership check a webhook cannot satisfy. `trigger` reads the acting component from
 * `CurrentActor` (filled by the request boundary from the verified claim); `dispatchAs` is the
 * same implementation for a caller that already proved an identity (the deploy hook). There is
 * ONE place that maps a resolved event to deployment queue writes.
 *
 * "Nothing to deploy" is a normal answer, not an error: a webhook endpoint receives every
 * event the provider sends, so the caller gets `dispatched: false` with a reason rather than
 * a failure it would have to tell apart from a real one. A failure of the queueing itself is a
 * failure, with whatever the deployment service refused with.
 */
export type DeploymentEventTriggerServiceShape = {
    readonly trigger: (
        event: DeploymentTriggerFromEventInput,
        deliveryId: string | null
    ) => Effect.Effect<
        DeploymentEventTriggerResult,
        unknown,
        | CurrentActor
        | DeploymentTriggerRegistry
        | TriggerSourceServices
        | SystemDeploymentsPort
    >
    /** The single dispatch implementation, for a caller that has already authenticated its actor. */
    readonly dispatchAs: (
        event: DeploymentTriggerFromEventInput,
        systemActor: string,
        deliveryId: string | null
    ) => Effect.Effect<
        DeploymentTriggerDispatch,
        unknown,
        | DeploymentTriggerRegistry
        | TriggerSourceServices
        | SystemDeploymentsPort
    >
}

/**
 * Tag and implementation together: the tag is the contract, `live` the one implementation. Its ports
 * (the registry and the deployment service) are yielded when `trigger` runs, so it is a constant the
 * deployment module provides with `useValue`.
 */
export class DeploymentEventTriggerService extends Context.Service<
    DeploymentEventTriggerService,
    DeploymentEventTriggerServiceShape
>()('runtime/DeploymentEventTriggerService') {
    static readonly live = class DeploymentEventTriggerServiceImpl implements DeploymentEventTriggerServiceShape {
        trigger(
            event: DeploymentTriggerFromEventInput,
            deliveryId: string | null
        ): ReturnType<DeploymentEventTriggerServiceShape['trigger']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* CurrentActor
                const dispatch = yield* this.dispatchAs(
                    event,
                    actor.id,
                    deliveryId
                )
                return dispatch.result
            })
        }

        dispatchAs(
            event: DeploymentTriggerFromEventInput,
            systemActor: string,
            deliveryId: string | null
        ): ReturnType<DeploymentEventTriggerServiceShape['dispatchAs']> {
            return Effect.gen(function* () {
                const registry = yield* DeploymentTriggerRegistry
                const deploymentService = yield* SystemDeploymentsPort
                const resolution = yield* registry.toTriggerInput({
                    provider: event.provider,
                    eventName: event.eventName,
                    payload: event.payload,
                })

                if (!resolution) {
                    return {
                        result: {
                            dispatched: false as const,
                            sourceId: null,
                            deploymentId: null,
                            reason: `no_trigger_source:${event.provider}/${event.eventName}`,
                        },
                        deployments: [],
                    }
                }
                if (resolution.inputs.length === 0) {
                    return {
                        result: {
                            dispatched: false as const,
                            sourceId: resolution.sourceId,
                            deploymentId: null,
                            reason: `not_deployable:${resolution.sourceId}`,
                        },
                        deployments: [],
                    }
                }

                // One event can name several services (a monorepo linked to one repository):
                // queue each through the SAME system path. The answer carries the first
                // deployment id — the webhook ack needs one — while every id is logged.
                const deployments: { id: string; status: DeploymentStatus }[] =
                    []
                for (const input of resolution.inputs) {
                    const deployment =
                        yield* deploymentService.triggerDeploymentAsSystem(
                            input,
                            systemActor
                        )
                    deployments.push({
                        id: deployment.id,
                        status: deployment.status,
                    })
                    yield* Effect.logInfo(
                        `Deployment ${deployment.id} queued by system actor '${systemActor}' ` +
                            `(delivery=${deliveryId ?? 'none'}, trigger=${resolution.sourceId}, service=${input.serviceId})`
                    )
                }
                const first = deployments[0]
                if (first === undefined) {
                    return {
                        result: {
                            dispatched: false as const,
                            sourceId: resolution.sourceId,
                            deploymentId: null,
                            reason: `no_deployment_queued:${resolution.sourceId}`,
                        },
                        deployments: [],
                    }
                }
                return {
                    result: {
                        dispatched: true as const,
                        sourceId: resolution.sourceId,
                        deploymentId: first.id,
                        reason: null,
                    },
                    deployments,
                }
            })
        }
    }
}
