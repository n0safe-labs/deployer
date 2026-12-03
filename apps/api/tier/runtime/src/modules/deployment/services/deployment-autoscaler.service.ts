import { Context, Effect } from 'effect'

import { autoscalingPolicySchema } from '@deployer/contracts-entities'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { DeploymentRepositoryPort } from '../deployment.ports'

import {
    autoscalingEngineForRunner,
    decideAutoscaling,
    type AutoscalingMetrics,
} from './autoscaling.policy'
import { resolveSwarmServiceName } from './deployment-scale.service'

/** How often the loop samples every autoscaled service. */
function autoscalingIntervalMs(): number {
    const parsed = Number(process.env.AUTOSCALER_INTERVAL_SECONDS ?? 30)
    return Number.isFinite(parsed) && parsed > 0 ? parsed * 1000 : 30_000
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sealedRunner(manifest: unknown): string | null {
    const plan =
        isRecord(manifest) && isRecord(manifest.plan) ? manifest.plan : null
    return plan !== null && typeof plan.runner === 'string' ? plan.runner : null
}

function lastScaleAt(metadata: unknown): string | null {
    if (!isRecord(metadata)) return null
    const state = metadata.autoscaling
    return isRecord(state) && typeof state.lastScaleAt === 'string'
        ? state.lastScaleAt
        : null
}

/**
 * One Docker stats sample → CPU and memory percentages for a task. CPU is
 * normalized by the host's online core count so `targetCpuPercent` means
 * "percentage of one core", not an ever-smaller share of a large host. Memory
 * excludes the page cache, which Docker counts in `usage` but which the
 * workload can reclaim.
 */
export function taskMetricsFromStats(sample: Record<string, unknown>): {
    cpuPercent: number | null
    memoryPercent: number | null
} {
    const cpu = sample.cpu_stats
    const pre = sample.precpu_stats
    const cpuStats = isRecord(cpu) ? cpu : null
    const preStats = isRecord(pre) ? pre : null
    const usage = isRecord(cpuStats?.cpu_usage)
        ? cpuStats.cpu_usage.total_usage
        : undefined
    const preUsage = isRecord(preStats?.cpu_usage)
        ? preStats.cpu_usage.total_usage
        : undefined
    const systemUsage = cpuStats?.system_cpu_usage
    const preSystemUsage = preStats?.system_cpu_usage
    const onlineCpus =
        typeof cpuStats?.online_cpus === 'number' ? cpuStats.online_cpus : 1

    const cpuPercent = (() => {
        if (
            typeof usage !== 'number' ||
            typeof preUsage !== 'number' ||
            typeof systemUsage !== 'number' ||
            typeof preSystemUsage !== 'number'
        ) {
            return null
        }
        const cpuDelta = usage - preUsage
        const systemDelta = systemUsage - preSystemUsage
        if (!(cpuDelta > 0) || !(systemDelta > 0)) return 0
        return (cpuDelta / systemDelta) * 100 * onlineCpus
    })()

    const memory = sample.memory_stats
    const memoryStats = isRecord(memory) ? memory : null
    const used = memoryStats?.usage
    const limit = memoryStats?.limit
    const cache = isRecord(memoryStats?.stats)
        ? memoryStats.stats.cache
        : undefined
    const memoryPercent = (() => {
        if (
            typeof used !== 'number' ||
            typeof limit !== 'number' ||
            !(limit > 0)
        ) {
            return null
        }
        const workingSet = Math.max(
            0,
            used - (typeof cache === 'number' ? cache : 0)
        )
        return (workingSet / limit) * 100
    })()

    return { cpuPercent, memoryPercent }
}

function average(values: readonly number[]): number | null {
    return values.length === 0
        ? null
        : values.reduce((sum, value) => sum + value, 0) / values.length
}

/** Sample every running task of one swarm service. */
function sampleServiceMetrics(
    docker: DockerEngineShape,
    serviceName: string
): Effect.Effect<AutoscalingMetrics> {
    return Effect.gen(function* () {
        const tasks = yield* docker.swarmServices
            .listTasks(serviceName)
            .pipe(Effect.catch(() => Effect.succeed([])))
        const containerIds: string[] = []
        for (const task of tasks) {
            const containerId = task.Status.ContainerStatus?.ContainerID
            if (
                task.Status.State === 'running' &&
                typeof containerId === 'string' &&
                containerId.length > 0
            ) {
                containerIds.push(containerId)
            }
        }
        if (containerIds.length === 0) {
            return { cpuPercent: null, memoryPercent: null, sampleCount: 0 }
        }

        const samples = yield* Effect.forEach(
            containerIds,
            (containerId) =>
                docker.containers
                    .stats(containerId)
                    .pipe(Effect.catch(() => Effect.succeed(null))),
            { concurrency: 4 }
        )
        const readings = samples
            .filter(
                (sample): sample is Record<string, unknown> => sample !== null
            )
            .map(taskMetricsFromStats)
        return {
            cpuPercent: average(
                readings
                    .map((reading) => reading.cpuPercent)
                    .filter((value): value is number => value !== null)
            ),
            memoryPercent: average(
                readings
                    .map((reading) => reading.memoryPercent)
                    .filter((value): value is number => value !== null)
            ),
            sampleCount: readings.length,
        }
    })
}

/**
 * The runtime autoscaler.
 *
 * It samples the newest successful release of every service/environment whose
 * saved config enables autoscaling, and moves the swarm service's desired
 * replica count with the same engine call the manual scale path uses. The
 * policy is service-level, but each environment keeps its own deployment, so
 * each is evaluated independently.
 *
 * It is honest about what it cannot do: a non-swarm runner, a deployment with
 * no swarm identity, or an engine that is not an active swarm is logged as
 * UNSUPPORTED. A hold (cooldown, bounds, missing metrics) is logged at debug
 * level; nothing here pretends a write happened.
 */
export type DeploymentAutoscalerRequirements =
    DeploymentRepositoryPort | DockerEngine

export type DeploymentAutoscalerShape =
    ServiceLifecycleShape<DeploymentAutoscalerRequirements> & {
        /** One pass. Returns the number of services actually scaled. */
        readonly sweep: () => Effect.Effect<
            number,
            never,
            DeploymentAutoscalerRequirements
        >
    }

export class DeploymentAutoscaler extends Context.Service<
    DeploymentAutoscaler,
    DeploymentAutoscalerShape
>()('runtime/DeploymentAutoscaler') {
    static readonly live = class DeploymentAutoscalerImpl implements DeploymentAutoscalerShape {
        onStart(): Effect.Effect<void> {
            return Effect.void
        }

        onStop(): Effect.Effect<void> {
            return Effect.void
        }

        run(): Effect.Effect<void, unknown, DeploymentAutoscalerRequirements> {
            return Effect.forever(
                this.sweep()
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Autoscaling sweep failed: ${String(error)}`
                            )
                        )
                    )
                    .pipe(Effect.andThen(Effect.sleep(autoscalingIntervalMs())))
            )
        }

        sweep(): ReturnType<DeploymentAutoscalerShape['sweep']> {
            return Effect.gen(function* () {
                const repository = yield* DeploymentRepositoryPort
                const docker = yield* DockerEngine
                const candidates = yield* Effect.promise(() =>
                    repository.listAutoscalingCandidates()
                )
                const now = new Date()
                let scaled = 0

                for (const candidate of candidates) {
                    const policy = autoscalingPolicySchema.safeParse(
                        candidate.builderConfig?.autoscaling
                    )
                    if (!policy.success || !policy.data.enabled) continue

                    const { deployment } = candidate
                    const label = `${deployment.serviceId}/${deployment.environment}`
                    const engine = autoscalingEngineForRunner(
                        sealedRunner(deployment.releaseManifest)
                    )
                    if (engine !== 'swarm') {
                        yield* Effect.logWarning(
                            `Autoscaling for ${label} is UNSUPPORTED: the sealed runner is '${sealedRunner(deployment.releaseManifest) ?? 'unknown'}', and only an active swarm scales horizontally.`
                        )
                        continue
                    }
                    const serviceName = resolveSwarmServiceName(deployment)
                    if (serviceName === null) {
                        yield* Effect.logWarning(
                            `Autoscaling for ${label} is UNSUPPORTED: the deployment has no swarm identity.`
                        )
                        continue
                    }

                    const inspected = yield* docker.swarmServices
                        .inspect(serviceName)
                        .pipe(
                            Effect.map((summary) => ({
                                ok: true as const,
                                summary,
                            })),
                            Effect.catch((error) =>
                                Effect.succeed({
                                    ok: false as const,
                                    error,
                                })
                            )
                        )
                    if (!inspected.ok) {
                        yield* Effect.logWarning(
                            `Autoscaling for ${label} is UNSUPPORTED: swarm service '${serviceName}' could not be inspected (${String(inspected.error)}).`
                        )
                        continue
                    }
                    const replicated = inspected.summary.Spec.Mode?.Replicated
                    if (replicated === undefined) {
                        yield* Effect.logWarning(
                            `Autoscaling for ${label} is UNSUPPORTED: '${serviceName}' is not a replicated swarm service.`
                        )
                        continue
                    }

                    const metrics = yield* sampleServiceMetrics(
                        docker,
                        serviceName
                    )
                    const decision = decideAutoscaling({
                        policy: policy.data,
                        engine,
                        currentReplicas: replicated.Replicas ?? 1,
                        metrics,
                        lastScaleAt: lastScaleAt(deployment.metadata),
                        now,
                    })
                    if (decision.action === 'unsupported') {
                        yield* Effect.logWarning(
                            `Autoscaling for ${label} is UNSUPPORTED: ${decision.reason}`
                        )
                        continue
                    }
                    if (decision.action === 'hold') {
                        yield* Effect.logDebug(
                            `Autoscaling for ${label} holds at ${String(decision.desiredReplicas)}: ${decision.reason}`
                        )
                        continue
                    }

                    const write = yield* docker.swarmServices
                        .scale(serviceName, decision.desiredReplicas)
                        .pipe(
                            Effect.map(() => ({ ok: true as const })),
                            Effect.catch((error) =>
                                Effect.succeed({
                                    ok: false as const,
                                    error,
                                })
                            )
                        )
                    if (!write.ok) {
                        yield* Effect.logWarning(
                            `Autoscaling for ${label} could not scale '${serviceName}' to ${String(decision.desiredReplicas)}: ${String(write.error)}`
                        )
                        continue
                    }
                    scaled += 1
                    yield* Effect.promise(() =>
                        repository.mergeMetadata(deployment.id, {
                            autoscaling: {
                                lastScaleAt: now.toISOString(),
                                lastDesiredReplicas: decision.desiredReplicas,
                                lastAction: decision.direction,
                                lastReason: decision.reason,
                            },
                        })
                    )
                    yield* Effect.logInfo(
                        `Autoscaling ${label}: ${decision.direction} to ${String(decision.desiredReplicas)} replica(s) (${decision.reason})`
                    )
                }
                return scaled
            })
        }
    }
}
