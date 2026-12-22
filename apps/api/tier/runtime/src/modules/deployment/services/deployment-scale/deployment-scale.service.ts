/**
 * FEAT-034 — manual replica scaling.
 *
 * Scaling addresses the swarm SERVICE, not a deployment row: N replicas survive
 * the next deploy. The service name comes from the latest successful deployment's
 * `swarmIdentity` (written by the swarm runner); a non-swarm deployment has none
 * and is refused rather than guessed at.
 *
 * D01 Feature 2 — guardrails. `scale` and the read-only preview
 * (deployment-scale-preview.service.ts) gather the SAME facts via
 * `gatherScaleGuardrailFacts` and judge them with the ONE evaluator in
 * deployment-scale.guardrails.ts. Apply throws the evaluation's refusal as
 * the typed error its code maps to; preview returns the evaluation verbatim.
 * The pre-existing enforcement (project quota first, then the environment
 * replica range, DEPLOY-060) is preserved inside that shared precedence.
 */
import { Context, Effect } from 'effect'

import type { PlatformRole } from '@deployer/auth'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { requestedEnvironmentSchema } from '@deployer/shared/core/modules/configuration/schemas/runtime-configuration.schema'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'

import { attempt } from '@deployer/shared/core/utils/effects'
import {
    DeploymentRefused,
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
    RuntimeQuotaExceeded,
} from '../../../../core/runtime.errors'
import {
    evaluateReplicaQuota,
    parseCpuMillicores,
    parseMemoryBytes,
    projectQuotaFromSettings,
} from '../../../metering/quota.policy'
import { DeploymentRepositoryPort } from '../../ports/deployment.ports'
import {
    evaluateScaleGuardrails,
    nodeCapacityTotals,
    reservedCapacityFromServices,
    resolveAutoscalingForScale,
    resolveScaleToZeroDeclaration,
    swarmReplicatedReplicas,
    taskResourceLimits,
    type ScaleCapacityFacts,
    type ScaleGuardrailFacts,
} from './deployment-scale.guardrails'
import {
    isServiceDraft,
    SERVICE_DRAFT_REASON,
} from '../../rules/service-draft.guard'

import { DeploymentService } from '../deployment/deployment.service'

/** `DockerEngineShape` types `swarmNodes` as required, but lean test fakes and older clients may omit it. */
function optionalSwarmNodes(
    docker: DockerEngineShape
): DockerEngineShape['swarmNodes'] | undefined {
    return docker.swarmNodes
}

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
    /**
     * Whether the scale was recorded on the latest deployment row
     * (`metadata.manualScaling`, the same persisted mechanism the autoscaler
     * uses for `metadata.autoscaling`) after the engine write succeeded.
     * False when that write could not be made — never claimed otherwise.
     */
    auditRecorded: boolean
}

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

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * E03 (Worker C's project defaults): `projects.settings.defaultReplicas`
 * (`{min, max}`) is the project-wide replica bound, and a per-environment
 * `projects.settings.environments.<env>.replicas` that is missing or empty
 * (`{}`) means "inherit". The shared configuration accessor only reads the
 * per-environment rule, so the effective settings handed to
 * `resolveForDeployment` are built HERE: when the environment names no bound
 * of its own, its rule is copied with the project default filled in. An
 * environment rule that declares either bound is left exactly as saved.
 */
export function withDefaultReplicasFallback(
    projectSettings: Record<string, unknown> | null,
    environment: string
): Record<string, unknown> | null {
    if (projectSettings === null || !isRecord(projectSettings)) {
        return projectSettings
    }
    const environments = isRecord(projectSettings.environments)
        ? projectSettings.environments
        : undefined
    const envRule = isRecord(environments?.[environment])
        ? environments[environment]
        : undefined
    const envReplicas = isRecord(envRule?.replicas)
        ? envRule.replicas
        : undefined
    const hasBound = (replicas: Record<string, unknown> | undefined) =>
        replicas !== undefined &&
        (typeof replicas.min === 'number' || typeof replicas.max === 'number')
    if (hasBound(envReplicas)) return projectSettings

    const defaults = isRecord(projectSettings.defaultReplicas)
        ? projectSettings.defaultReplicas
        : undefined
    if (!hasBound(defaults) || defaults === undefined) return projectSettings

    return {
        ...projectSettings,
        environments: {
            ...(environments ?? {}),
            [environment]: {
                ...(envRule ?? {}),
                replicas: { ...defaults },
            },
        },
    }
}

export type DeploymentScaleGatherRequirements =
    | DeploymentRepositoryPort
    | DockerEngine
    | RuntimeConfigurationAccessorService

/**
 * Gather every fact the shared guardrail evaluation reads, without writing
 * anything: latest successful deployment, runtime-configuration seed,
 * environment replica bounds, project quota, declared autoscaling and
 * scale-to-zero policies, the engine's current desired count, and node
 * capacity (node totals, other services' reservations, this service's
 * per-replica limits). Reads that the engine or repository cannot answer
 * degrade to `null` facts with a stated reason — except the configuration
 * seed and environment resolution, whose failure the apply path has always
 * surfaced; those are carried as `seedErrorReason` for apply to rethrow
 * (preview reports them in the bounds/quota reasons instead).
 */
export function gatherScaleGuardrailFacts(input: {
    readonly serviceId: string
    readonly replicas: number
}): Effect.Effect<
    ScaleGuardrailFacts & { readonly seedErrorReason: string | null },
    unknown,
    DeploymentScaleGatherRequirements
> {
    return Effect.gen(function* () {
        const repository = yield* DeploymentRepositoryPort
        // A draft service cannot be scaled; check the lifecycle state before
        // reading the seed, which itself refuses draft with a typed error.
        const serviceState =
            typeof repository.getServiceDeployState === 'function'
                ? yield* attempt(() =>
                      repository.getServiceDeployState(input.serviceId)
                  ).pipe(Effect.catch(() => Effect.succeed(null)))
                : null
        if (isServiceDraft(serviceState)) {
            const draftReason = SERVICE_DRAFT_REASON
            return {
                serviceId: input.serviceId,
                targetReplicas: input.replicas,
                serviceName: null,
                serviceState,
                structuralRefusal: null,
                currentReplicas: null,
                currentReplicasReason: draftReason,
                environment: null,
                environmentActive: null,
                environmentActiveReason: draftReason,
                environmentMinReplicas: null,
                environmentMaxReplicas: null,
                environmentBoundsReason: draftReason,
                autoscalingMinReplicas: null,
                autoscalingMaxReplicas: null,
                autoscalingReason: draftReason,
                quotaLimitReplicas: null,
                quotaViolation: null,
                quotaReason: draftReason,
                scaleToZero: {
                    allowed: false,
                    source: 'none',
                    reason: draftReason,
                },
                capacity: {
                    eligibleNodeCount: null,
                    totalCpuNanoCpus: null,
                    totalMemoryBytes: null,
                    reservedOtherCpuNanoCpus: null,
                    reservedOtherMemoryBytes: null,
                    perReplicaCpuNanoCpus: null,
                    perReplicaMemoryBytes: null,
                    unknownReason: `Not evaluated: ${draftReason}`,
                },
                seedErrorReason: null,
            }
        }
        const latest = yield* attempt(() =>
            repository.findLatestSuccessfulDeployment(input.serviceId)
        )

        const structuralRefusal =
            latest === null
                ? {
                      code: 'no_successful_deployment' as const,
                      reason: `Service '${input.serviceId}' has no successful deployment to scale`,
                  }
                : resolveSwarmServiceName(latest) === null
                  ? {
                        code: 'non_swarm_service' as const,
                        reason: 'Only swarm services can be scaled; this deployment has no swarm identity',
                    }
                  : null
        const serviceName =
            latest === null ? null : resolveSwarmServiceName(latest)

        const unknownCapacity: ScaleCapacityFacts = {
            eligibleNodeCount: null,
            totalCpuNanoCpus: null,
            totalMemoryBytes: null,
            reservedOtherCpuNanoCpus: null,
            reservedOtherMemoryBytes: null,
            perReplicaCpuNanoCpus: null,
            perReplicaMemoryBytes: null,
            unknownReason:
                structuralRefusal !== null
                    ? `Not evaluated: ${structuralRefusal.reason}`
                    : null,
        }
        if (structuralRefusal !== null || latest === null) {
            const structuralFacts: ScaleGuardrailFacts & {
                readonly seedErrorReason: string | null
            } = {
                serviceId: input.serviceId,
                targetReplicas: input.replicas,
                serviceName,
                serviceState,
                structuralRefusal,
                currentReplicas: null,
                currentReplicasReason:
                    structuralRefusal?.reason ?? 'No successful deployment.',
                environment: null,
                environmentActive: null,
                environmentActiveReason:
                    structuralRefusal?.reason ?? 'No successful deployment.',
                environmentMinReplicas: null,
                environmentMaxReplicas: null,
                environmentBoundsReason:
                    structuralRefusal?.reason ?? 'No successful deployment.',
                autoscalingMinReplicas: null,
                autoscalingMaxReplicas: null,
                autoscalingReason:
                    structuralRefusal?.reason ?? 'No successful deployment.',
                quotaLimitReplicas: null,
                quotaViolation: null,
                quotaReason:
                    structuralRefusal?.reason ?? 'No successful deployment.',
                scaleToZero: {
                    allowed: false,
                    source: 'none',
                    reason: `Scale-to-zero cannot be evaluated: ${structuralRefusal?.reason ?? 'no successful deployment'}.`,
                },
                capacity: unknownCapacity,
                seedErrorReason: null,
            }
            return structuralFacts
        }

        const environment = requestedEnvironmentSchema.safeParse(
            latest.environment
        ).data

        const seedOutcome = yield* attempt(() =>
            repository.getRuntimeConfigurationSeed(input.serviceId)
        ).pipe(
            Effect.map((seed) => ({ seed, errorReason: null })),
            Effect.catch((error) =>
                Effect.succeed({
                    seed: null,
                    errorReason: `Could not read the runtime configuration for service '${input.serviceId}': ${String(error)}`,
                })
            )
        )
        const seed = seedOutcome.seed
        let seedErrorReason = seedOutcome.errorReason

        // The project quota applies to every scale, whether or not the
        // deployment row names an environment. It runs first so the
        // refusal names the operator's cap, not the environment range.
        const quotaPolicy =
            seed === null
                ? null
                : projectQuotaFromSettings(
                      seed.projectSettings,
                      seed.plan?.entitlements ?? null
                  )
        const quotaViolation =
            quotaPolicy === null
                ? null
                : evaluateReplicaQuota(quotaPolicy, input.replicas)
        const quotaLimitReplicas = quotaPolicy?.replicas ?? null
        const quotaReason =
            seed === null
                ? 'No runtime configuration seed: the project replica quota cannot be read.'
                : quotaLimitReplicas === null
                  ? 'No project replica quota is configured for this service.'
                  : quotaViolation === null
                    ? `Target ${String(input.replicas)} is within the project quota of ${String(quotaLimitReplicas)} replica(s) per service.`
                    : null

        // DEPLOY-060: the environment's replica rules bound what a scale may ask
        // for. Scaling is where an operator changes the count, so it is where the
        // ceiling has to be enforced — the deploy path only converges to it.
        let environmentMinReplicas: number | null = null
        let environmentMaxReplicas: number | null = null
        let environmentBoundsReason: string | null = null
        if (environment === undefined) {
            environmentBoundsReason =
                'The latest successful deployment does not name a known ' +
                'environment (production, staging, preview or development), ' +
                'so no environment replica range was resolved.'
        } else if (seed === null) {
            environmentBoundsReason =
                'No runtime configuration seed for this service, so no ' +
                'environment replica range was resolved.'
        } else {
            const accessor = yield* RuntimeConfigurationAccessorService
            const resolved = yield* accessor
                .resolveForDeployment({
                    serviceId: input.serviceId,
                    projectId: seed.projectId,
                    environment,
                    sourceType: 'custom',
                    // E03: an environment with no replica bound of its own
                    // inherits the project default (see the helper above).
                    projectSettings: withDefaultReplicasFallback(
                        seed.projectSettings,
                        environment
                    ),
                    serviceRecord: seed.service,
                })
                .pipe(
                    Effect.map((configuration) => ({
                        configuration,
                        errorReason: null,
                    })),
                    Effect.catch((error) =>
                        Effect.succeed({
                            configuration: null,
                            errorReason: `Could not resolve the runtime configuration for environment '${environment}': ${String(error)}`,
                        })
                    )
                )
            if (resolved.configuration !== null) {
                const bounds = resolved.configuration.effective.replicas
                environmentMinReplicas = bounds.min
                environmentMaxReplicas = bounds.max
            } else {
                environmentBoundsReason = resolved.errorReason
                seedErrorReason ??= resolved.errorReason
            }
        }

        // E03: the pause gate. The flag is read for the latest deployment's
        // environment, scoped to the seed's project; unknown (no row, no
        // seed, unreadable) is stated and is NOT paused — a scale is never
        // refused on a pause nobody actually read.
        let environmentActive: boolean | null = null
        let environmentActiveReason: string | null
        if (environment === undefined) {
            environmentActiveReason =
                'The latest successful deployment does not name a known ' +
                'environment, so its pause state is unknown; scale is not ' +
                'refused on pause grounds.'
        } else if (seed === null) {
            environmentActiveReason =
                'No runtime configuration seed for this service, so the ' +
                'environment pause state is unknown; scale is not refused ' +
                'on pause grounds.'
        } else if (
            typeof repository.findEnvironmentActiveState !== 'function'
        ) {
            environmentActiveReason =
                'The deployment repository does not expose environment ' +
                'pause state; scale is not refused on pause grounds.'
        } else {
            const activeOutcome = yield* attempt(() =>
                repository.findEnvironmentActiveState(
                    seed.projectId,
                    environment
                )
            ).pipe(
                Effect.map((row) => ({ row, errorReason: null })),
                Effect.catch((error) =>
                    Effect.succeed({
                        row: null,
                        errorReason: `Could not read the pause state of environment '${environment}': ${String(error)}`,
                    })
                )
            )
            if (activeOutcome.errorReason !== null) {
                environmentActiveReason = `${activeOutcome.errorReason}; scale is not refused on pause grounds.`
            } else if (activeOutcome.row === null) {
                environmentActiveReason =
                    `No environment named '${environment}' was found in ` +
                    'this project, so its pause state is unknown; scale ' +
                    'is not refused on pause grounds.'
            } else {
                environmentActive = activeOutcome.row.isActive
                environmentActiveReason = null
            }
        }

        const builderConfig = seed?.service.builderConfig ?? null
        const autoscaling = resolveAutoscalingForScale(builderConfig)
        const scaleToZero = resolveScaleToZeroDeclaration(
            builderConfig,
            environment ?? null
        )

        const docker = yield* DockerEngine
        const capacityReasons: string[] = []
        let currentReplicas: number | null = null
        let currentReplicasReason: string | null = null
        let inspectedId: string | null = null
        let perReplicaCpuNanoCpus: number | null = null
        let perReplicaMemoryBytes: number | null = null
        if (serviceName !== null) {
            const inspected = yield* docker.swarmServices
                .inspect(serviceName)
                .pipe(
                    Effect.map((summary) => ({
                        summary,
                        errorReason: null,
                    })),
                    Effect.catch((error) =>
                        Effect.succeed({
                            summary: null,
                            errorReason: `The engine could not inspect service '${serviceName}': ${String(error)}`,
                        })
                    )
                )
            if (inspected.summary !== null) {
                const current = swarmReplicatedReplicas(inspected.summary)
                currentReplicas = current.replicas
                currentReplicasReason = current.reason
                inspectedId =
                    typeof inspected.summary.ID === 'string'
                        ? inspected.summary.ID
                        : null
                const limits = taskResourceLimits(inspected.summary)
                perReplicaCpuNanoCpus = limits.cpuNanoCpus
                perReplicaMemoryBytes = limits.memoryBytes
            } else {
                currentReplicasReason = inspected.errorReason
            }
            if (perReplicaCpuNanoCpus === null) {
                const declaredCpu = parseCpuMillicores(
                    seed?.service.resourceLimits?.cpu ?? null
                )
                perReplicaCpuNanoCpus =
                    declaredCpu === null ? null : declaredCpu * 1_000_000
            }
            perReplicaMemoryBytes ??= parseMemoryBytes(
                seed?.service.resourceLimits?.memory ?? null
            )
            if (perReplicaCpuNanoCpus === null) {
                capacityReasons.push(
                    'this service reports no per-replica cpu limit'
                )
            }
            if (perReplicaMemoryBytes === null) {
                capacityReasons.push(
                    'this service reports no per-replica memory limit'
                )
            }
        }

        let eligibleNodeCount: number | null = null
        let totalCpuNanoCpus: number | null = null
        let totalMemoryBytes: number | null = null
        const swarmNodes = optionalSwarmNodes(docker)
        if (swarmNodes && typeof swarmNodes.list === 'function') {
            const nodes = yield* swarmNodes.list().pipe(
                Effect.map((summaries) => ({
                    summaries,
                    errorReason: null,
                })),
                Effect.catch((error) =>
                    Effect.succeed({
                        summaries: null,
                        errorReason: `The engine could not list swarm nodes: ${String(error)}`,
                    })
                )
            )
            if (nodes.summaries !== null) {
                const totals = nodeCapacityTotals(nodes.summaries)
                eligibleNodeCount = totals.eligibleNodeCount
                totalCpuNanoCpus = totals.totalCpuNanoCpus
                totalMemoryBytes = totals.totalMemoryBytes
                for (const reason of totals.unknownReasons) {
                    capacityReasons.push(reason)
                }
            } else {
                capacityReasons.push(nodes.errorReason)
            }
        } else {
            capacityReasons.push(
                'the engine client does not expose swarm node listing'
            )
        }

        let reservedOtherCpuNanoCpus: number | null = null
        let reservedOtherMemoryBytes: number | null = null
        const swarmServices = docker.swarmServices
        if (typeof swarmServices.list === 'function') {
            const services = yield* swarmServices.list().pipe(
                Effect.map((summaries) => ({
                    summaries,
                    errorReason: null,
                })),
                Effect.catch((error) =>
                    Effect.succeed({
                        summaries: null,
                        errorReason: `The engine could not list swarm services: ${String(error)}`,
                    })
                )
            )
            if (services.summaries !== null) {
                const reserved = reservedCapacityFromServices(
                    services.summaries,
                    { id: inspectedId, name: serviceName }
                )
                reservedOtherCpuNanoCpus = reserved.cpuNanoCpus
                reservedOtherMemoryBytes = reserved.memoryBytes
                for (const reason of reserved.unknownReasons) {
                    capacityReasons.push(reason)
                }
            } else {
                capacityReasons.push(services.errorReason)
            }
        } else {
            capacityReasons.push(
                'the engine client does not expose swarm service listing'
            )
        }

        return {
            serviceId: input.serviceId,
            targetReplicas: input.replicas,
            serviceName,
            serviceState,
            structuralRefusal: null,
            currentReplicas,
            currentReplicasReason,
            environment: environment ?? null,
            environmentActive,
            environmentActiveReason,
            environmentMinReplicas,
            environmentMaxReplicas,
            environmentBoundsReason,
            autoscalingMinReplicas: autoscaling.minReplicas,
            autoscalingMaxReplicas: autoscaling.maxReplicas,
            autoscalingReason: autoscaling.reason,
            quotaLimitReplicas,
            quotaViolation,
            quotaReason,
            scaleToZero,
            capacity: {
                eligibleNodeCount,
                totalCpuNanoCpus,
                totalMemoryBytes,
                reservedOtherCpuNanoCpus,
                reservedOtherMemoryBytes,
                perReplicaCpuNanoCpus,
                perReplicaMemoryBytes,
                unknownReason:
                    capacityReasons.length === 0
                        ? null
                        : capacityReasons.join('; '),
            },
            seedErrorReason,
        }
    })
}

export class DeploymentScaleService extends Context.Service<
    DeploymentScaleService,
    DeploymentScaleShape
>()('runtime/DeploymentScaleService') {
    static readonly live = class DeploymentScaleServiceImpl implements DeploymentScaleShape {
        scale(
            input: DeploymentScaleInput
        ): ReturnType<DeploymentScaleShape['scale']> {
            return Effect.gen(function* () {
                const deployments = yield* DeploymentService
                yield* deployments.assertServiceWriteAccess(
                    input.serviceId,
                    input.requesterId,
                    input.requesterPlatformRole
                )

                const facts = yield* gatherScaleGuardrailFacts({
                    serviceId: input.serviceId,
                    replicas: input.replicas,
                })
                const preview = evaluateScaleGuardrails(facts)
                if (!preview.allowed) {
                    const reason =
                        preview.refusalReason ?? 'Replica scale refused'
                    if (preview.refusalCode === 'service_draft') {
                        return yield* new DeploymentRefused({
                            code: 'service_draft',
                            reason,
                        })
                    }
                    if (preview.refusalCode === 'environment_paused') {
                        // E03: the guardrail's preview code is
                        // `environment_paused`; the apply path's existing
                        // typed refusal for a paused environment is
                        // `environment_inactive`, and the reason carries
                        // both the name and the literal `environment_paused`.
                        return yield* new DeploymentRefused({
                            code: 'environment_inactive',
                            reason,
                        })
                    }
                    if (preview.refusalCode === 'no_successful_deployment') {
                        return yield* new RuntimeNotFound({ reason })
                    }
                    if (preview.refusalCode === 'non_swarm_service') {
                        return yield* new RuntimeConflict({ reason })
                    }
                    if (
                        preview.refusalCode === 'quota_exceeded' &&
                        facts.quotaViolation !== null
                    ) {
                        return yield* new RuntimeQuotaExceeded(
                            facts.quotaViolation
                        )
                    }
                    if (preview.refusalCode === 'capacity_exceeded') {
                        return yield* new RuntimeConflict({ reason })
                    }
                    return yield* new RuntimeInvalid({ reason })
                }
                if (facts.seedErrorReason !== null) {
                    // The pre-guardrail path surfaced seed/resolution failures
                    // before touching the engine; keep that refusal rather
                    // than scale on unread configuration.
                    return yield* Effect.fail(new Error(facts.seedErrorReason))
                }
                const serviceName = facts.serviceName
                if (serviceName === null) {
                    return yield* new RuntimeConflict({
                        reason: 'Only swarm services can be scaled; this deployment has no swarm identity',
                    })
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

                // Record the manual scale on the deployment row it scaled,
                // through the same persisted metadata mechanism the
                // autoscaler uses. The engine write already succeeded, so an
                // audit-write failure is logged and reported as
                // `auditRecorded: false`, never disguised as a scale failure
                // or a recorded audit.
                const repository = yield* DeploymentRepositoryPort
                const latestId = yield* attempt(() =>
                    repository.findLatestSuccessfulDeployment(input.serviceId)
                ).pipe(
                    Effect.map((latest) => latest?.id ?? null),
                    Effect.catch(() => Effect.succeed(null))
                )
                const auditRecorded =
                    latestId !== null &&
                    typeof repository.mergeMetadata === 'function'
                        ? yield* attempt(() =>
                              repository.mergeMetadata(latestId, {
                                  manualScaling: {
                                      scaledAt: new Date().toISOString(),
                                      replicas: input.replicas,
                                      serviceName,
                                      requesterId: input.requesterId,
                                      source: 'manual',
                                  },
                              })
                          ).pipe(
                              Effect.map(() => true),
                              Effect.catch((error) =>
                                  Effect.logWarning(
                                      `Scaled '${serviceName}' but could not record the manual scale on deployment '${latestId}': ${String(error)}`
                                  ).pipe(Effect.as(false))
                              )
                          )
                        : false
                if (latestId !== null && !auditRecorded) {
                    yield* Effect.logWarning(
                        `Manual scale of '${serviceName}' to ${String(input.replicas)} replica(s) has no audit record on deployment '${latestId}'`
                    )
                }

                return {
                    serviceId: input.serviceId,
                    serviceName,
                    replicas: input.replicas,
                    runningReplicas,
                    message: `Scaled ${serviceName} to ${String(input.replicas)} replica(s)`,
                    auditRecorded,
                }
            })
        }
    }
}
