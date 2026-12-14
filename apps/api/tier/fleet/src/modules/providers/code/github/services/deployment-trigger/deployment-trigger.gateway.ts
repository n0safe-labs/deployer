import { Context, Effect } from 'effect'

import {
    deploymentContract,
    type DeployPreviewRunOutput,
    type PreviewRunPlan,
    type PreviewRunTeardownOutput,
    deploymentPeerContract,
} from '@deployer/runtime-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { signSystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'

import { attempt, attemptSync } from '@deployer/shared/core/utils/effects'
import { SystemActorClients } from '@/core/ports/system-actor-clients.port'

import type { RouterContract } from '@orpc/contract'

export type TriggerRelayResult = {
    dispatched: boolean
    sourceId: string | null
    deploymentId: string | null
    reason: string | null
}

export type PreviewTeardownRelayResult = {
    deploymentId: string
    cancelled: boolean
    resourceRemoved: boolean
    alreadyGone: boolean
}

/** PROJ-164: what executing a preview plan answers — the run id and the waves it created. */
export type PreviewRunRelayResult = DeployPreviewRunOutput

/** PROJ-164: what releasing a preview run answers. */
export type PreviewRunTeardownRelayResult = PreviewRunTeardownOutput

/**
 * Hands a verified provider event to `svc-runtime`, which owns deployments.
 *
 * Fleet receives the webhook and has authenticated it (signature + idempotency), but it does
 * not decide what to deploy: the runtime's trigger registry does. A webhook has no user, so
 * the call is made AS THE SYSTEM, with a signed claim naming the source and the delivery
 * (`auth/system-actor`). Runtime verifies it; a peer that merely reaches the port cannot.
 *
 * Fleet depends on runtime's CONTRACT only — never on its internals.
 */
export type DeploymentTriggerGatewayShape = {
    readonly relay: (event: {
        provider: string
        eventName: string
        deliveryId: string
        payload: unknown
    }) => Effect.Effect<
        TriggerRelayResult,
        unknown,
        SystemActorClients | PlatformSecret
    >
    /**
     * DEPLOY-104: stop a retired preview's runner resource. Same system-actor
     * contract call as `relay`; idempotent on the runtime side, so the TTL sweep
     * and a repeated PR close can both call it.
     */
    readonly teardownPreview: (
        deploymentId: string
    ) => Effect.Effect<
        PreviewTeardownRelayResult,
        unknown,
        SystemActorClients | PlatformSecret
    >
    /**
     * PROJ-164: execute a resolved PREVIEW plan — the whole dependency graph a
     * pull request names, not just its linked service.
     */
    readonly deployPreviewRun: (
        plan: PreviewRunPlan,
        options?: { isFork?: boolean }
    ) => Effect.Effect<
        PreviewRunRelayResult,
        unknown,
        SystemActorClients | PlatformSecret
    >
    /** PROJ-164: release what a preview run created (PR close, TTL sweep). Idempotent. */
    readonly teardownPreviewRun: (
        runId: string
    ) => Effect.Effect<
        PreviewRunTeardownRelayResult,
        unknown,
        SystemActorClients | PlatformSecret
    >
    /**
     * Deploy one service at a named ref into a named environment (a branch preview). The same
     * system-actor call as `relay`, but resolved here instead of by the event's trigger source.
     */
    readonly triggerDeployment: (input: {
        serviceId: string
        repositoryUrl: string
        branch: string
        commitSha: string
        environment: string
        deliveryId: string
        /**
         * Which code provider owns the ref. Defaults to `github` for existing callers; the GitLab
         * MR preview passes `gitlab`, the Gitea PR preview passes `gitea`, and the Bitbucket PR
         * preview passes `bitbucket` so the ref is decoded by the provider's checkout.
         */
        sourceType?: 'github' | 'gitlab' | 'gitea' | 'bitbucket'
        /** GitLab merge request iid, used by the checkout fallback and provenance. */
        mergeRequestIid?: number
        /** Gitea pull request number, used by the checkout fallback and provenance. */
        pullRequestNumber?: number
    }) => Effect.Effect<
        { deploymentId: string; status: string },
        unknown,
        SystemActorClients | PlatformSecret
    >
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class DeploymentTriggerGateway extends Context.Service<
    DeploymentTriggerGateway,
    DeploymentTriggerGatewayShape
>()('fleet/DeploymentTriggerGateway') {
    static readonly live = class DeploymentTriggerGatewayImpl implements DeploymentTriggerGatewayShape {
        /** Sign a runtime-audience claim and bind the runtime deployment client. */
        private runtimeClient<
            C extends RouterContract = typeof deploymentContract,
        >(
            source: string,
            deliveryId: string,
            contract: C = deploymentContract as unknown as C
        ) {
            return Effect.gen(function* () {
                const secrets = yield* PlatformSecret
                const secret = yield* secrets.get()
                if (secret === null || secret === '') {
                    return yield* Effect.fail(
                        new Error(
                            'Cannot sign a system-actor claim: the platform secret is not configured'
                        )
                    )
                }

                const token = yield* attemptSync(() =>
                    signSystemActorClaim(
                        {
                            source,
                            deliveryId,
                            aud: 'runtime',
                        },
                        secret
                    )
                )
                const clients = yield* SystemActorClients
                return yield* attemptSync(() =>
                    clients.systemActorClientFor('runtime', contract, token)
                )
            })
        }

        relay(event: {
            provider: string
            eventName: string
            deliveryId: string
            payload: unknown
        }): ReturnType<DeploymentTriggerGatewayShape['relay']> {
            return Effect.gen({ self: this }, function* () {
                const client = yield* this.runtimeClient(
                    `${event.provider}-${event.eventName}`,
                    event.deliveryId
                )
                return yield* attempt((): Promise<TriggerRelayResult> =>
                    client.triggerFromEvent({
                        provider: event.provider,
                        eventName: event.eventName,
                        deliveryId: event.deliveryId,
                        payload: event.payload,
                    })
                )
            })
        }

        teardownPreview(
            deploymentId: string
        ): ReturnType<DeploymentTriggerGatewayShape['teardownPreview']> {
            return Effect.gen({ self: this }, function* () {
                const client = yield* this.runtimeClient(
                    'fleet-preview-teardown',
                    `teardown-${deploymentId}`
                )
                return yield* attempt((): Promise<PreviewTeardownRelayResult> =>
                    client.teardownPreview({
                        params: { deploymentId },
                    })
                )
            })
        }

        deployPreviewRun(
            plan: PreviewRunPlan,
            options?: { isFork?: boolean }
        ): ReturnType<DeploymentTriggerGatewayShape['deployPreviewRun']> {
            return Effect.gen({ self: this }, function* () {
                const client = yield* this.runtimeClient(
                    'fleet-preview-run',
                    `deploy-${plan.rootKey}`
                )
                return yield* attempt((): Promise<PreviewRunRelayResult> =>
                    client.deployPreviewRun({
                        plan,
                        isFork: options?.isFork === true,
                    })
                )
            })
        }

        triggerDeployment(input: {
            serviceId: string
            repositoryUrl: string
            branch: string
            commitSha: string
            environment: string
            deliveryId: string
            sourceType?: 'github' | 'gitlab' | 'gitea' | 'bitbucket'
            mergeRequestIid?: number
            pullRequestNumber?: number
        }): ReturnType<DeploymentTriggerGatewayShape['triggerDeployment']> {
            return Effect.gen({ self: this }, function* () {
                const client = yield* this.runtimeClient(
                    'fleet-branch-preview',
                    `branch-${input.deliveryId}`,
                    deploymentPeerContract
                )
                const sourceType = input.sourceType ?? 'github'
                const started = yield* attempt(() =>
                    client.triggerAsSystem({
                        serviceId: input.serviceId,
                        environment: input.environment,
                        source: {
                            sourceType,
                            repositoryUrl: input.repositoryUrl,
                            branch: input.branch,
                            commitSha: input.commitSha,
                            ...(input.mergeRequestIid === undefined
                                ? {}
                                : { mergeRequestIid: input.mergeRequestIid }),
                            ...(input.pullRequestNumber === undefined
                                ? {}
                                : {
                                      pullRequestNumber:
                                          input.pullRequestNumber,
                                  }),
                        },
                    })
                )
                return {
                    deploymentId: started.deploymentId,
                    status: started.status,
                }
            })
        }

        teardownPreviewRun(
            runId: string
        ): ReturnType<DeploymentTriggerGatewayShape['teardownPreviewRun']> {
            return Effect.gen({ self: this }, function* () {
                const client = yield* this.runtimeClient(
                    'fleet-preview-run-teardown',
                    `teardown-run-${runId}`
                )
                return yield* attempt(
                    (): Promise<PreviewRunTeardownRelayResult> =>
                        client.teardownPreviewRun({ params: { runId } })
                )
            })
        }
    }
}
