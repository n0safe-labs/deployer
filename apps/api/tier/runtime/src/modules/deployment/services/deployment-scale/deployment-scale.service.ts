/**
 * FEAT-034 — manual replica scaling.
 *
 * Scaling addresses the swarm SERVICE, not a deployment row: N replicas survive
 * the next deploy. The service name comes from the latest successful deployment's
 * `swarmIdentity` (written by the swarm runner); a non-swarm deployment has none
 * and is refused rather than guessed at.
 */
import { Context, Effect } from 'effect'

import type { PlatformRole } from '@deployer/auth'
import { DockerEngine } from '@deployer/docker'
import { requestedEnvironmentSchema } from '@deployer/shared/core/modules/configuration/schemas/runtime-configuration.schema'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
    RuntimeQuotaExceeded,
} from '../../../../core/runtime.errors'
import {
    evaluateReplicaQuota,
    projectQuotaFromSettings,
} from '../../../metering/quota.policy'
import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import { DeploymentService, type DeploymentServiceShape } from '../deployment/deployment.service'

export type DeploymentScaleInput = {
    serviceId: string
    replicas: number
    requesterId: string
    requesterPlatformRole: PlatformRole | null
}

export type DeploymentScaleResult = {
    serviceId: string
    serviceName: string
    replicas: number
    runningReplicas: number
    message: string
}

type RequirementsOf<T> =
    T extends Effect.Effect<unknown, unknown, infer R> ? R : never

export type DeploymentScaleShape = {
    readonly scale: (
        input: DeploymentScaleInput
    ) => Effect.Effect<
        DeploymentScaleResult,
        unknown,
        | DeploymentService
        | DeploymentRepositoryPort
        | DockerEngine
        | RuntimeConfigurationAccessorService
        | RequirementsOf<
              ReturnType<DeploymentServiceShape['assertServiceWriteAccess']>
          >
    >
}

/** The swarm name a deployment started, or null when it was not a swarm deployment. */
export function resolveSwarmServiceName(deployment: {
    containerName: string | null
    metadata: unknown
}): string | null {
    const metadata =
        deployment.metadata && typeof deployment.metadata === 'object'
            ? (deployment.metadata as Record<string, unknown>)
            : null
    const identity = metadata?.swarmIdentity
    if (identity && typeof identity === 'object') {
        const name = (identity as Record<string, unknown>).serviceName
        if (typeof name === 'string' && name.trim()) return name
    }
    return null
}

export class DeploymentScaleService extends Context.Service<
    DeploymentScaleService,
    DeploymentScaleShape
>()('runtime/DeploymentScaleService') {
    static readonly live = class DeploymentScaleServiceImpl implements DeploymentScaleShape {
        scale(
            input: DeploymentScaleInput
        ): ReturnType<DeploymentScaleShape['scale']> {
            return Effect.gen({ self: this }, function* () {
                const deployments = yield* DeploymentService
                yield* deployments.assertServiceWriteAccess(
                    input.serviceId,
                    input.requesterId,
                    input.requesterPlatformRole
                )

                const repository = yield* DeploymentRepositoryPort
                const latest = yield* repository.findLatestSuccessfulDeployment(
                    input.serviceId
                )
                if (!latest) {
                    return yield* new RuntimeNotFound({
                        reason: `Service '${input.serviceId}' has no successful deployment to scale`,
                    })
                }

                const serviceName = resolveSwarmServiceName(latest)
                if (!serviceName) {
                    return yield* new RuntimeConflict({
                        reason: 'Only swarm services can be scaled; this deployment has no swarm identity',
                    })
                }

                // DEPLOY-060: the environment's replica rules bound what a scale may ask
                // for. Scaling is where an operator changes the count, so it is where the
                // ceiling has to be enforced — the deploy path only converges to it.
                const environment = requestedEnvironmentSchema.safeParse(
                    latest.environment
                ).data
                const seed = yield* repository.getRuntimeConfigurationSeed(
                    input.serviceId
                )

                // The project quota applies to every scale, whether or not the
                // deployment row names an environment. It runs first so the
                // refusal names the operator's cap, not the environment range.
                if (seed) {
                    const quota = evaluateReplicaQuota(
                        projectQuotaFromSettings(
                            seed.projectSettings,
                            seed.plan?.entitlements ?? null
                        ),
                        input.replicas
                    )
                    if (quota !== null) {
                        return yield* new RuntimeQuotaExceeded(quota)
                    }
                }

                if (environment && seed) {
                    const accessor = yield* RuntimeConfigurationAccessorService
                    const configuration = yield* accessor.resolveForDeployment({
                        serviceId: input.serviceId,
                        projectId: seed.projectId,
                        environment,
                        sourceType: 'custom',
                        projectSettings: seed.projectSettings,
                        serviceRecord: seed.service,
                    })
                    const { min, max } = configuration.effective.replicas
                    if (input.replicas < min || input.replicas > max) {
                        return yield* new RuntimeInvalid({
                            reason: `Replica count ${String(input.replicas)} is outside the allowed range ${String(min)}–${String(max)} for environment '${environment}'`,
                        })
                    }
                }

                const docker = yield* DockerEngine
                yield* docker.swarmServices
                    .scale(serviceName, input.replicas)
                    .pipe(
                        Effect.catch((error) =>
                            Effect.fail(
                                new RuntimeConflict({
                                    reason: `Could not scale '${serviceName}' to ${String(input.replicas)} replica(s): ${String(error)}`,
                                })
                            )
                        )
                    )

                const runningReplicas = yield* docker.swarmServices
                    .inspect(serviceName)
                    .pipe(
                        Effect.flatMap(() =>
                            docker.swarmServices.listTasks(serviceName)
                        ),
                        Effect.map(
                            (tasks) =>
                                tasks.filter(
                                    (task) => task.Status.State === 'running'
                                ).length
                        ),
                        Effect.catch(() => Effect.succeed(0))
                    )

                return {
                    serviceId: input.serviceId,
                    serviceName,
                    replicas: input.replicas,
                    runningReplicas,
                    message: `Scaled ${serviceName} to ${String(input.replicas)} replica(s)`,
                }
            })
        }
    }
}
