import { Context, Effect } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'
import { isRecord } from '@n0safe-labs/type-guards'

import type { DeploymentTriggerFromEventInput } from '@deployer/runtime-contracts/modules/deployment/crud'
import type { DeploymentStatus } from '@deployer/runtime-contracts/modules/deployment/schemas'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import type { DeploymentServiceShape } from '../../services/deployment/deployment.service'

import {
    DeploymentTriggerRegistry,
    type TriggerSourceServices,
} from '../deployment-trigger-registry/deployment-trigger-registry.service'
import { SystemDeploymentsPort } from '../deployment-trigger.ports'
import {
    DeploymentTriggerEventStore,
    type DeploymentTriggerEventInput,
} from '../trigger-event/trigger-event.store'

type RequirementsOf<T> =
    T extends Effect.Effect<unknown, unknown, infer R> ? R : never

export type DeploymentTriggerDeploymentRequirements = RequirementsOf<
    ReturnType<DeploymentServiceShape['triggerDeploymentAsSystem']>
>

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
        | DeploymentTriggerEventStore
        | DatabasePort
        | DeploymentTriggerDeploymentRequirements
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
        | DeploymentTriggerEventStore
        | DatabasePort
        | DeploymentTriggerDeploymentRequirements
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
            return Effect.gen({ self: this }, function* () {
                const registry = yield* DeploymentTriggerRegistry
                const deploymentService = yield* SystemDeploymentsPort

                const ref = refOf(event.payload)
                const base = {
                    provider: event.provider,
                    eventName: event.eventName,
                    deliveryId,
                    ref,
                }
                const resolution = yield* registry
                    .toTriggerInput({
                        provider: event.provider,
                        eventName: event.eventName,
                        payload: event.payload,
                    })
                    .pipe(
                        // A source/lookup failure is recorded with the event
                        // identity, then rethrown UNCHANGED: the ledger must
                        // never replace the error the webhook retries on.
                        Effect.tapError((error) =>
                            this.recordQuietly([
                                {
                                    ...base,
                                    sourceId: null,
                                    serviceId: null,
                                    decision: 'failed',
                                    reason: errorReason(error),
                                },
                            ])
                        )
                    )

                if (!resolution) {
                    const reason = `no_trigger_source:${event.provider}/${event.eventName}`
                    yield* this.recordQuietly([
                        {
                            ...base,
                            sourceId: null,
                            serviceId: null,
                            decision: 'skipped',
                            reason,
                        },
                    ])
                    return {
                        result: {
                            dispatched: false as const,
                            sourceId: null,
                            deploymentId: null,
                            reason,
                        },
                        deployments: [],
                    }
                }
                if (resolution.inputs.length === 0) {
                    const reason = `not_deployable:${resolution.sourceId}`
                    yield* this.recordQuietly([
                        {
                            ...base,
                            sourceId: resolution.sourceId,
                            serviceId: null,
                            decision: 'skipped',
                            reason,
                        },
                    ])
                    return {
                        result: {
                            dispatched: false as const,
                            sourceId: resolution.sourceId,
                            deploymentId: null,
                            reason,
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
                    const deployment = yield* deploymentService
                        .triggerDeploymentAsSystem(input, systemActor)
                        .pipe(
                            Effect.tapError((error) =>
                                this.recordQuietly([
                                    {
                                        ...base,
                                        sourceId: resolution.sourceId,
                                        serviceId: input.serviceId,
                                        decision: 'failed',
                                        reason: errorReason(error),
                                    },
                                ])
                            )
                        )
                    deployments.push({
                        id: deployment.id,
                        status: deployment.status,
                    })
                    yield* this.recordQuietly([
                        {
                            ...base,
                            sourceId: resolution.sourceId,
                            serviceId: input.serviceId,
                            decision: 'deployed',
                            deploymentId: deployment.id,
                        },
                    ])
                    yield* Effect.logInfo(
                        `Deployment ${deployment.id} queued by system actor '${systemActor}' ` +
                            `(delivery=${deliveryId ?? 'none'}, trigger=${resolution.sourceId}, service=${input.serviceId})`
                    )
                }
                const first = deployments[0]
                if (first === undefined) {
                    const reason = `no_deployment_queued:${resolution.sourceId}`
                    yield* this.recordQuietly([
                        {
                            ...base,
                            sourceId: resolution.sourceId,
                            serviceId: null,
                            decision: 'skipped',
                            reason,
                        },
                    ])
                    return {
                        result: {
                            dispatched: false as const,
                            sourceId: resolution.sourceId,
                            deploymentId: null,
                            reason,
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

        /**
         * Append outcomes without letting a ledger failure change the dispatch.
         * The deployment is already queued; failing the webhook here would make
         * the provider retry and queue it twice.
         */
        private recordQuietly(
            events: readonly DeploymentTriggerEventInput[]
        ): Effect.Effect<
            void,
            never,
            | DeploymentTriggerEventStore
            | DatabasePort
        > {
            return Effect.gen(function* () {
                const store = yield* DeploymentTriggerEventStore
                yield* store
                    .record(events)
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `The deployment trigger ledger could not record ${String(events.length)} outcome(s): ${errorReason(error)}`
                            )
                        )
                    )
            })
        }
    }
}

/** The ref a provider payload named, when it says so cheaply. Never stores the payload. */
function refOf(payload: unknown): string | null {
    if (!isRecord(payload)) return null
    const ref = payload.ref
    if (typeof ref === 'string' && ref.trim() !== '') return ref.trim()
    const release = isRecord(payload.release) ? payload.release : null
    const tagName = release?.tag_name
    if (typeof tagName === 'string' && tagName.trim() !== '') {
        return `refs/tags/${tagName.trim()}`
    }
    const tag = payload.tag
    if (typeof tag === 'string' && tag.trim() !== '') {
        return `refs/tags/${tag.trim()}`
    }
    return null
}

function errorReason(error: unknown): string {
    if (error instanceof Error) return error.message
    if (isRecord(error) && typeof error.reason === 'string') return error.reason
    return String(error)
}
