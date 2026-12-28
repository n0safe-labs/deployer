import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import { EffectHost } from '@deployer/nest-effect'
import type { ScheduleStepDefinition } from '@deployer/schema/global/runtime/schedule'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'
import { OperatorWebhookNotifier } from '@deployer/shared/core/modules/notifications/operator-webhook/operator-webhook.notifier'
import { SwarmCluster } from '@deployer/swarm'

import {
    resolveBuildInputs,
    resolveDeploymentRequest,
    type ResolvedDeploymentSettings,
    type SavedServiceConfig,
} from '../../../deployment/services/deployment-request-resolution/deployment-request-resolution'
import { applySettingsToSavedService } from '../../../deployment/services/settings-to-service-config/settings-to-service-config'
import {
    RegistryCredentials,
    type RegistryCredentialsRequirements,
} from '../../../runners/registry-credentials.service'
import { RunnerEnvPort } from '../../../runners/runners.ports'
import {
    ServiceScheduleRepository,
    type ServiceSchedule,
    type ServiceScheduleRepositoryRequirements,
    type ServiceScheduleRun,
} from '../../repositories/service-schedule.repository'
import { ScheduleDeploymentPort } from '../../schedule.ports'

import {
    buildScheduleContainerPlan,
    type SchedulePlanResult,
} from '../schedule-executor/schedule-executor.plan'
import { ScheduleExecutor } from '../schedule-executor/schedule-executor.service'
import { ServiceScheduleWakeup } from '../service-schedule-wakeup.service'

export type ServiceScheduleRunnerShape = {
    /**
     * Claims a run and hands it to the fiber host.
     *
     * Claiming is the only step a caller must see complete: the row exists before the
     * fiber starts, so a crash between the two leaves a `queued` run the TTL reaper
     * settles instead of a silently missing tick. `replaceRunId` settles the run the
     * overlap policy decided to replace, in the same step.
     */
    readonly startRun: (input: {
        readonly scheduleId: string
        readonly trigger: 'clock' | 'manual' | 'webhook'
        /** The account that asked for a manual run; null for clock/webhook. */
        readonly actor: string | null
        /** The occurrence this run consumes; null for a manual/peer run. */
        readonly scheduledFor: Date | null
        readonly replaceRunId?: string | null
    }) => Effect.Effect<
        ServiceScheduleRun | null,
        never,
        | ServiceScheduleRepository
        | ServiceScheduleRepositoryRequirements
        | ServiceScheduleRunner
        | EffectHost
    >
    /**
     * Executes a run that was already claimed (`startRun`).
     *
     * Never fails: every outcome — a refusal to build the container, a non-zero exit, a
     * timeout — settles the run row with the sentence an operator needs. A run that
     * cannot be started is the record of WHY, not a crashed fiber.
     */
    readonly executeRun: (input: {
        readonly scheduleId: string
        readonly runId: string
    }) => Effect.Effect<
        void,
        never,
        | ServiceScheduleRepository
        | ServiceScheduleRepositoryRequirements
        | ScheduleDeploymentPort
        | RuntimeConfigurationAccessorService
        | ScheduleExecutor
        | DockerEngine
        | SwarmCluster
        | RegistryCredentials
        | RegistryCredentialsRequirements
        | RunnerEnvPort
        | OperatorWebhookNotifier
        | ServiceScheduleWakeup
    >
    /**
     * Resolve the same deployed image/environment/settings a schedule uses for
     * one ad-hoc one-shot job (no schedule-run ledger row). Never fails; a
     * refusal carries the safe sentence explaining why there is no plan.
     */
    readonly planOneShot: (
        input: OneShotJobSpec,
        runId: string
    ) => Effect.Effect<
        ResolvedSchedulePlan,
        never,
        | ServiceScheduleRepository
        | ServiceScheduleRepositoryRequirements
        | ScheduleDeploymentPort
        | RuntimeConfigurationAccessorService
        | RunnerEnvPort
        | DockerEngine
        | SwarmCluster
    >
}

export type OneShotJobSpec = {
    readonly jobId: string
    readonly serviceId: string
    readonly name: string
    readonly command: string
    readonly timeoutSeconds: number
    readonly ttlSeconds: number
    readonly retries?: number
    readonly retryBackoffSeconds?: number
}

export type ResolvedSchedulePlan = SchedulePlanResult & {
    /** The service environment the run resolved to, carried to the operator notice. */
    readonly environment: string
}

type ResolvedPlanInput = {
    readonly scheduleId: string
    readonly serviceId: string
    readonly name: string
    readonly command: string | null
    readonly steps: readonly ScheduleStepDefinition[]
    readonly timeoutSeconds: number
    readonly ttlSeconds: number
    readonly retries: number
    readonly retryBackoffSeconds: number
    readonly ledger: boolean
}

/**
 * The ONE place a saved service becomes a one-shot container.
 *
 * It resolves through the deployment path's own functions — the stored service, the
 * settings patch, `resolveDeploymentRequest`, the runtime configuration accessor and
 * `resolveBuildInputs` — so the image, environment and command of a scheduled job are the
 * same ones a deploy would use. `buildScheduleContainerPlan` then makes the pure container
 * decision; the executor only talks to Docker.
 */
export class ServiceScheduleRunner extends Context.Service<
    ServiceScheduleRunner,
    ServiceScheduleRunnerShape
>()('runtime/ServiceScheduleRunner') {
    static readonly live = class ServiceScheduleRunnerImpl implements ServiceScheduleRunnerShape {
        /** The resolved container plan, or the sentence explaining why there is none. */
        private planResolved(
            input: ResolvedPlanInput,
            runId: string
        ): Effect.Effect<
            ResolvedSchedulePlan,
            never,
            | ServiceScheduleRepository
            | ServiceScheduleRepositoryRequirements
            | ScheduleDeploymentPort
            | RuntimeConfigurationAccessorService
            | RunnerEnvPort
            | DockerEngine
            | SwarmCluster
        > {
            // The operator notice needs a label even when the run is refused before
            // an environment was resolved. It says "unknown", never "production":
            // this runner does not assume an environment.
            let environmentName = 'unknown'
            return Effect.gen({ self: this }, function* () {
                const schedules = yield* ServiceScheduleRepository
                const deployments = yield* ScheduleDeploymentPort
                const accessor = yield* RuntimeConfigurationAccessorService
                const docker = yield* DockerEngine
                const cluster = yield* SwarmCluster
                // An active swarm makes each step a one-shot Swarm service, so the
                // job lands on the cluster instead of only on the manager node.
                const swarmActive = yield* cluster.assertClusterReady().pipe(
                    Effect.provideService(DockerEngine, docker),
                    Effect.as(true),
                    Effect.catch(() => Effect.succeed(false))
                )

                const workload = yield* schedules
                    .findLatestWorkload(input.serviceId)
                    .pipe(Effect.orElseSucceed(() => null))
                // A schedule runs in the environment of the deployment it mirrors.
                // There is no fallback: running a scheduled job in `production`
                // because the workload never named one would be a silent promotion.
                const reference = workload?.environment ?? null
                if (
                    workload === null ||
                    reference === null ||
                    reference.trim() === ''
                ) {
                    return {
                        ok: false as const,
                        reason:
                            workload === null
                                ? `Service '${input.serviceId}' has no successful deployment, so the schedule has no environment; deploy it once before scheduling`
                                : `Deployment '${workload.deploymentId}' has no environment; redeploy it into the environment the schedule should use`,
                        environment: environmentName,
                    }
                }
                environmentName = reference
                const environment = yield* deployments.resolveEnvironment(
                    input.serviceId,
                    reference
                )
                if (environment === null) {
                    return {
                        ok: false as const,
                        reason: `Environment '${reference}' was not found for this service; choose an environment and redeploy it before scheduling`,
                        environment: environmentName,
                    }
                }
                const overlayKind =
                    environment.kind === 'preview' ? null : environment.type
                const seed = yield* deployments.getRuntimeConfigurationSeed(
                    input.serviceId,
                    overlayKind
                )
                if (seed === null) {
                    return {
                        ok: false as const,
                        reason: `Service '${input.serviceId}' not found`,
                        environment: environmentName,
                    }
                }

                // The registry rows the operator saved are the last word over the legacy
                // columns; applying them here is what makes a saved setting reach a job.
                const storedSettings = seed.settings ?? {}
                const storedService: SavedServiceConfig =
                    Object.keys(storedSettings).length === 0
                        ? seed.service
                        : applySettingsToSavedService(seed.service, {
                              set: storedSettings,
                              unset: [],
                          })

                const requestedEnvironment =
                    environment.kind === 'preview'
                        ? 'preview'
                        : environment.type
                let settings: ResolvedDeploymentSettings
                try {
                    settings = resolveDeploymentRequest({
                        service: storedService,
                        environment: requestedEnvironment,
                    })
                } catch (error) {
                    return {
                        ok: false as const,
                        reason:
                            error instanceof Error
                                ? error.message
                                : String(error),
                        environment: environmentName,
                    }
                }

                environmentName = requestedEnvironment
                const resolved = yield* accessor.resolveForDeployment({
                    serviceId: input.serviceId,
                    projectId: seed.projectId,
                    environment: requestedEnvironment,
                    sourceType: settings.source.sourceType,
                    projectSettings: seed.projectSettings,
                    serviceRecord: storedService,
                })
                // PROJ-025: a `build`-scoped key is not a runtime variable. The job gets
                // exactly what the workload would run with.
                const buildInputs = resolveBuildInputs({
                    builderConfig: storedService.builderConfig,
                    environment: resolved.effective.environment,
                    scopes: storedService.environmentVariableScopes,
                    secretKeys: storedService.secretEnvironmentVariables,
                })

                const env = yield* RunnerEnvPort
                const plan = buildScheduleContainerPlan({
                    schedule: {
                        scheduleId: input.scheduleId,
                        serviceId: input.serviceId,
                        name: input.name,
                        command: input.command,
                        steps: input.steps.map((step) => ({
                            ...step,
                            command: step.command ?? null,
                            name: step.name,
                            image: step.image ?? null,
                            env: step.env ?? {},
                            timeoutSeconds: step.timeoutSeconds ?? null,
                        })),
                        timeoutSeconds: input.timeoutSeconds,
                        ttlSeconds: input.ttlSeconds,
                        retries: input.retries,
                        retryBackoffSeconds: input.retryBackoffSeconds,
                    },
                    settings,
                    workload,
                    environment: buildInputs.runtimeEnvironment,
                    projectId: seed.projectId,
                    runId,
                    platformPrefix: env.get('DEPLOYER_PREFIX'),
                    swarmActive,
                    ledger: input.ledger,
                })
                return { ...plan, environment: environmentName }
            }).pipe(
                Effect.catch((error) =>
                    Effect.succeed({
                        ok: false as const,
                        reason:
                            error instanceof Error
                                ? error.message
                                : String(error),
                        environment: environmentName,
                    })
                )
            )
        }

        private planFor(
            schedule: ServiceSchedule,
            runId: string
        ): Effect.Effect<
            ResolvedSchedulePlan,
            never,
            | ServiceScheduleRepository
            | ServiceScheduleRepositoryRequirements
            | ScheduleDeploymentPort
            | RuntimeConfigurationAccessorService
            | RunnerEnvPort
            | DockerEngine
            | SwarmCluster
        > {
            return this.planResolved(
                {
                    scheduleId: schedule.id,
                    serviceId: schedule.serviceId,
                    name: schedule.name,
                    command: schedule.command,
                    steps: schedule.steps ?? [],
                    timeoutSeconds: schedule.timeoutSeconds,
                    ttlSeconds: schedule.ttlSeconds,
                    retries: schedule.retries,
                    retryBackoffSeconds: schedule.retryBackoffSeconds,
                    ledger: true,
                },
                runId
            )
        }

        planOneShot(
            input: OneShotJobSpec,
            runId: string
        ): ReturnType<ServiceScheduleRunnerShape['planOneShot']> {
            return this.planResolved(
                {
                    scheduleId: input.jobId,
                    serviceId: input.serviceId,
                    name: input.name,
                    command: input.command,
                    steps: [],
                    timeoutSeconds: input.timeoutSeconds,
                    ttlSeconds: input.ttlSeconds,
                    retries: input.retries ?? 0,
                    retryBackoffSeconds: input.retryBackoffSeconds ?? 0,
                    ledger: false,
                },
                runId
            )
        }

        startRun(
            input: Parameters<ServiceScheduleRunnerShape['startRun']>[0]
        ): ReturnType<ServiceScheduleRunnerShape['startRun']> {
            return Effect.gen({ self: this }, function* () {
                const schedules = yield* ServiceScheduleRepository
                const host = yield* EffectHost

                if (
                    input.replaceRunId !== undefined &&
                    input.replaceRunId !== null
                ) {
                    yield* schedules
                        .finishRun(input.replaceRunId, {
                            status: 'failed',
                            finishedAt: new Date(),
                            error: 'replaced by a newer occurrence (overlap: replace)',
                        })
                        .pipe(Effect.ignore)
                }

                const run = yield* schedules
                    .createRun({
                        scheduleId: input.scheduleId,
                        trigger: input.trigger,
                        status: 'queued',
                        actor: input.actor,
                        scheduledFor: input.scheduledFor,
                        attempt: 1,
                    })
                    .pipe(Effect.orDie)

                // The slot was already claimed (a peer woke for the same occurrence):
                // the existing run is the record, so there is nothing to fork.
                if (run === null) return null

                host.fork(
                    `runtime/schedule-run/${run.id}`,
                    this.executeRun({
                        scheduleId: input.scheduleId,
                        runId: run.id,
                    })
                )

                return run
            })
        }

        executeRun(
            input: Parameters<ServiceScheduleRunnerShape['executeRun']>[0]
        ): ReturnType<ServiceScheduleRunnerShape['executeRun']> {
            return Effect.gen({ self: this }, function* () {
                const schedules = yield* ServiceScheduleRepository
                const schedule = yield* schedules
                    .find(input.scheduleId)
                    .pipe(Effect.orElseSucceed(() => null))
                if (schedule === null) {
                    yield* Effect.logWarning(
                        `Scheduled run ${input.runId} skipped: schedule ${input.scheduleId} no longer exists`
                    )
                    return
                }
                const notifier = yield* OperatorWebhookNotifier

                const startedAt = new Date()
                yield* schedules
                    .finishRun(input.runId, {
                        status: 'running',
                        startedAt,
                    })
                    .pipe(Effect.ignore)

                const resolved = yield* this.planFor(schedule, input.runId)
                if (!resolved.ok) {
                    yield* schedules
                        .finishRun(input.runId, {
                            status: 'failed',
                            finishedAt: new Date(),
                            error: resolved.reason,
                        })
                        .pipe(Effect.ignore)
                    yield* Effect.logWarning(
                        `Scheduled run ${input.runId} refused: ${resolved.reason}`
                    )
                    // Fire-and-forget: the run row is already the record.
                    yield* Effect.sync(() => {
                        void notifier.notify({
                            event: 'schedule.failed',
                            serviceId: schedule.serviceId,
                            environment: resolved.environment,
                            scheduleId: schedule.id,
                            status: 'failed',
                            message: resolved.reason,
                        })
                    })
                    return
                }

                const executor = yield* ScheduleExecutor
                const result = yield* executor.execute(resolved.plan)
                yield* schedules
                    .finishRun(input.runId, {
                        status: result.exitCode === 0 ? 'success' : 'failed',
                        finishedAt: new Date(),
                        exitCode: result.exitCode,
                        containerId: result.containerId,
                        error: result.error,
                        stepResults: [...result.steps],
                        logExcerpt: result.logExcerpt,
                    })
                    .pipe(Effect.ignore)
                if (result.exitCode !== 0) {
                    yield* Effect.sync(() => {
                        void notifier.notify({
                            event: 'schedule.failed',
                            serviceId: schedule.serviceId,
                            environment: resolved.environment,
                            scheduleId: schedule.id,
                            status: 'failed',
                            message: result.error ?? 'Scheduled run failed',
                        })
                    })
                    yield* Effect.logWarning(
                        `Scheduled run ${input.runId} failed: ${result.error ?? 'no exit code'}`
                    )
                }
            }).pipe(
                // A finished (or interrupted) run changes overlap/anchoring for the next
                // occurrence; the peer that owns the clock recomputes from the run row.
                Effect.ensuring(
                    Effect.gen(function* () {
                        const wakeup = yield* ServiceScheduleWakeup
                        yield* wakeup.publish()
                    })
                )
            )
        }
    }
}
