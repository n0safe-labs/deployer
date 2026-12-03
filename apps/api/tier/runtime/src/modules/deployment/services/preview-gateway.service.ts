import { createHmac, randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { PlatformRole } from '@deployer/auth'

import { RuntimeConflict } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../deployment.ports'

import { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher.service'

import {
    DeploymentPreviewService,
    type DeploymentPreviewRequirements,
} from './deployment-preview.service'

/**
 * The public side of preview sleep: resolve a host to its deployment and issue
 * a short-lived wake token. The token is an HMAC of the deployment id; it
 * cannot be used to wake anything but the deployment whose state issued it.
 */
const WAKE_SECRET = process.env.PREVIEW_WAKE_SECRET?.trim() || randomUUID()

function wakeToken(deploymentId: string): string {
    return createHmac('sha256', WAKE_SECRET)
        .update(`preview-wake:${deploymentId}`)
        .digest('base64url')
}

function verifyWakeToken(deploymentId: string, token: string): boolean {
    const expected = wakeToken(deploymentId)
    return (
        expected.length === token.length &&
        createHmac('sha256', WAKE_SECRET)
            .update(token)
            .digest()
            .equals(createHmac('sha256', WAKE_SECRET).update(expected).digest())
    )
}

function isSleeping(
    metadata: Record<string, unknown> | null | undefined
): boolean {
    return (
        typeof metadata?.previewSleep === 'object' &&
        metadata.previewSleep !== null
    )
}

function hostOnly(value: string): string {
    return value.trim().toLowerCase().split(':')[0] ?? ''
}

export type PreviewGatewayState = {
    readonly state: 'sleeping' | 'starting' | 'awake' | 'unknown'
    readonly deploymentId: string | null
    readonly serviceId: string | null
    readonly serviceName: string | null
    readonly host: string
    readonly wakeToken: string | null
}

export type PreviewGatewayWake = {
    readonly accepted: boolean
    readonly deploymentId: string | null
    readonly status: string | null
    readonly message: string
}

export type PreviewGatewayShape = {
    readonly state: (
        host: string
    ) => Effect.Effect<
        PreviewGatewayState,
        never,
        DeploymentRepositoryPort | TraefikConfigRefresher
    >
    readonly wake: (
        deploymentId: string,
        token: string
    ) => Effect.Effect<
        PreviewGatewayWake,
        unknown,
        | DeploymentRepositoryPort
        | DeploymentPreviewService
        | DeploymentPreviewRequirements
    >
}

export class PreviewGatewayService extends Context.Service<
    PreviewGatewayService,
    PreviewGatewayShape
>()('runtime/PreviewGatewayService') {
    static readonly live = class PreviewGatewayServiceImpl implements PreviewGatewayShape {
        state(host: string): ReturnType<PreviewGatewayShape['state']> {
            return Effect.gen(function* () {
                const repository = yield* DeploymentRepositoryPort
                const normalized = hostOnly(host)
                const internal = /^d-([0-9a-f-]{36})(?:\.|$)/.exec(normalized)
                // A service lane is `<serviceId>-<environment>.<lane>`; the id
                // is always a UUID, so the first dash after it ends the id and
                // everything before the lane's first dot is the environment.
                const serviceLane =
                    /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-(.+?)\./.exec(
                        normalized
                    )
                const internalId = internal?.[1]
                const laneServiceId = serviceLane?.[1]
                const laneEnvironment = serviceLane?.[2]
                const previewId = /^([0-9a-f-]{36})\./.exec(normalized)?.[1]
                const deployment =
                    internalId !== undefined
                        ? yield* Effect.promise(() =>
                              repository.findById(internalId)
                          )
                        : laneServiceId !== undefined &&
                            laneEnvironment !== undefined
                          ? yield* Effect.promise(() =>
                                repository.findLatestSuccessfulDeploymentForServiceEnvironment(
                                    laneServiceId,
                                    laneEnvironment
                                )
                            )
                          : previewId !== undefined
                            ? yield* Effect.promise(() =>
                                  repository.findPreviewDeploymentById(
                                      previewId
                                  )
                              )
                            : yield* Effect.promise(() =>
                                  repository.findPreviewDeploymentByHost(
                                      normalized
                                  )
                              )
                if (deployment === null) {
                    return {
                        state: 'unknown' as const,
                        deploymentId: null,
                        serviceId: null,
                        serviceName: null,
                        host: normalized,
                        wakeToken: null,
                    }
                }
                if (laneServiceId !== undefined) {
                    // A stable environment's idle clock belongs to this
                    // deployment, not to the preview row's last access.
                    yield* Effect.promise(() =>
                        repository.touchAutoSleepAccess(deployment.id)
                    ).pipe(Effect.ignore)
                } else if (internalId === undefined) {
                    // Only real previews carry an idle clock; an internal
                    // deployment access URL is a console convenience.
                    yield* Effect.promise(() =>
                        previewId !== undefined
                            ? repository.touchPreviewAccessById(previewId)
                            : repository.touchPreviewAccess(normalized)
                    ).pipe(Effect.ignore)
                }
                const serviceName = yield* Effect.promise(() =>
                    repository.findServiceName(deployment.serviceId)
                )
                const sleeping = isSleeping(deployment.metadata)
                if (sleeping) {
                    // A wake creates a new deployment but leaves this mark in
                    // place until that replay succeeds, so the lane keeps the
                    // starting page. Once it does, move previews to the replay
                    // (or clear the mark for an internal access URL) and report
                    // awake; the page reloads into the new container.
                    const latest = yield* Effect.promise(() =>
                        repository.findLatestDeploymentForServiceEnvironment(
                            deployment.serviceId,
                            deployment.environment
                        )
                    )
                    if (latest !== null && latest.id !== deployment.id) {
                        if (latest.status === 'success') {
                            yield* Effect.promise(() =>
                                repository.setPreviewSleep(deployment.id, null)
                            )
                            // Only a preview row points at a deployment; a
                            // service lane resolves by service+environment and
                            // must not be reattached as if it were one.
                            if (
                                internalId === undefined &&
                                laneServiceId === undefined
                            ) {
                                yield* Effect.promise(() =>
                                    repository.reattachPreviewDeployments(
                                        deployment.id,
                                        latest.id
                                    )
                                )
                            }
                            const refresher = yield* TraefikConfigRefresher
                            refresher.refresh()
                            return {
                                state: 'awake' as const,
                                deploymentId: latest.id,
                                serviceId: deployment.serviceId,
                                serviceName,
                                host: normalized,
                                wakeToken: null,
                            }
                        }
                        if (
                            latest.status === 'queued' ||
                            latest.status === 'pending' ||
                            latest.status === 'building' ||
                            latest.status === 'deploying' ||
                            latest.status === 'awaiting_approval'
                        ) {
                            return {
                                state: 'starting' as const,
                                deploymentId: latest.id,
                                serviceId: deployment.serviceId,
                                serviceName,
                                host: normalized,
                                wakeToken: null,
                            }
                        }
                        // The replay failed; keep the sleep mark so the page
                        // can offer another wake.
                    }
                }
                return {
                    state: sleeping
                        ? ('sleeping' as const)
                        : ('awake' as const),
                    deploymentId: deployment.id,
                    serviceId: deployment.serviceId,
                    serviceName,
                    host: normalized,
                    wakeToken: sleeping ? wakeToken(deployment.id) : null,
                }
            })
        }

        wake(
            deploymentId: string,
            token: string
        ): ReturnType<PreviewGatewayShape['wake']> {
            return Effect.gen(function* () {
                const repository = yield* DeploymentRepositoryPort
                const previews = yield* DeploymentPreviewService
                if (!verifyWakeToken(deploymentId, token)) {
                    return {
                        accepted: false,
                        deploymentId: null,
                        status: null,
                        message: 'The wake token is invalid or expired.',
                    }
                }
                const deployment = yield* Effect.promise(() =>
                    repository.findById(deploymentId)
                )
                if (deployment === null || !isSleeping(deployment.metadata)) {
                    return {
                        accepted: false,
                        deploymentId: null,
                        status: null,
                        message: 'That deployment is not asleep.',
                    }
                }
                // A webhook/CI release has no user to replay as. The wake token
                // is the authorization, so the replay is queued as a platform
                // actor with `triggeredBy: null`.
                const started = yield* previews.wake(
                    deploymentId,
                    deployment.triggeredBy,
                    deployment.triggeredBy === null ? 'operator' : null
                )
                return {
                    accepted: true,
                    deploymentId: started.deploymentId,
                    status: started.status,
                    message: started.message,
                }
            })
        }
    }
}

/** One 409 for the gateway when a caller wakes something that is not asleep. */
export function previewGatewayConflict(message: string): RuntimeConflict {
    return new RuntimeConflict({ reason: message })
}
