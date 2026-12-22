import { Context, Effect } from 'effect'

import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'
import { attempt } from '@deployer/shared/core/utils/effects'

import {
    resolveBuildInputs,
    resolveDeploymentRequest,
    type ResolvedDeploymentSettings,
    type SavedServiceConfig,
} from '../deployment/services/deployment-request-resolution/deployment-request-resolution'
import { applySettingsToSavedService } from '../deployment/services/settings-to-service-config/settings-to-service-config'
import { RunnerEnvPort } from '../runners/runners.ports'
import { ServiceScheduleRepository } from '../schedules/repositories/service-schedule.repository'
import { ScheduleDeploymentPort } from '../schedules/schedule.ports'
import { buildScheduleContainerPlan } from '../schedules/services/schedule-executor/schedule-executor.plan'
import {
    isServiceDraft,
    SERVICE_DRAFT_REASON,
} from '../deployment/rules/service-draft.guard'

import {
    dependencyMissing,
    executorRefused,
    type ScheduleExecutorDependencyMissing,
    type ScheduleExecutorRefused,
} from './schedule-executor.errors'
import type {
    ExecutorSchedule,
    ResolvedExternalWorkload,
} from './schedule-executor.rules'

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

export type ScheduleExecutorSourceShape = {
    readonly resolve: (
        schedule: ExecutorSchedule
    ) => Effect.Effect<
        ResolvedExternalWorkload,
        ScheduleExecutorRefused | ScheduleExecutorDependencyMissing
    >
}

/**
 * Resolves the service's real deployed image, command and runtime environment
 * using the same deployment request path the scheduler runner uses, then uses
 * the existing schedule plan builder for image/command/env sanitation.
 */
export class ScheduleExecutorSource extends Context.Service<
    ScheduleExecutorSource,
    ScheduleExecutorSourceShape
>()('runtime/ScheduleExecutorSource') {
    static readonly live = class ScheduleExecutorSourceImpl implements ScheduleExecutorSourceShape {
        resolve(
            schedule: ExecutorSchedule
        ): ReturnType<ScheduleExecutorSourceShape['resolve']> {
            return Effect.gen(function* () {
                const schedules = yield* ServiceScheduleRepository
                const serviceState = yield* schedules
                    .findServiceDeployState(schedule.serviceId)
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                if (isServiceDraft(serviceState)) {
                    return yield* Effect.fail(
                        executorRefused('service_draft', SERVICE_DRAFT_REASON)
                    )
                }
                const deployments = yield* ScheduleDeploymentPort
                const accessor = yield* RuntimeConfigurationAccessorService
                const env = yield* RunnerEnvPort

                const workload = yield* schedules
                    .findLatestWorkload(schedule.serviceId)
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                const reference = workload?.environment?.trim() ?? ''
                if (workload === null || reference === '') {
                    return yield* Effect.fail(
                        dependencyMissing({
                            dependency: 'successful-deployment',
                            manualPath:
                                'Deploy the service once into the environment the schedule should use, then retry provisioning the external executor.',
                            reason:
                                workload === null
                                    ? `Service '${schedule.serviceId}' has no successful deployment, so the executor has no image/environment to place`
                                    : `Deployment '${workload.deploymentId}' has no environment; redeploy it into the environment the schedule should use`,
                        })
                    )
                }
                const environment = yield* attempt(() =>
                    deployments.resolveEnvironment(
                        schedule.serviceId,
                        reference
                    )
                ).pipe(Effect.catch(() => Effect.succeed(null)))
                if (environment === null) {
                    return yield* Effect.fail(
                        dependencyMissing({
                            dependency: 'service-environment',
                            manualPath:
                                'Restore or deploy the service environment, then retry provisioning the external executor.',
                            reason: `Environment '${reference}' was not found for this service`,
                        })
                    )
                }
                const overlayKind =
                    environment.kind === 'preview' ? null : environment.type
                const seed = yield* attempt(() =>
                    deployments.getRuntimeConfigurationSeed(
                        schedule.serviceId,
                        overlayKind
                    )
                ).pipe(Effect.catch(() => Effect.succeed(null)))
                if (seed === null) {
                    return yield* Effect.fail(
                        executorRefused(
                            'workload_unavailable',
                            `Service '${schedule.serviceId}' could not be loaded for the external executor`
                        )
                    )
                }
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
                    return yield* Effect.fail(
                        executorRefused(
                            'source_unavailable',
                            `The service deployment request could not be resolved: ${messageOf(error)}`
                        )
                    )
                }
                const resolved = yield* accessor
                    .resolveForDeployment({
                        serviceId: schedule.serviceId,
                        projectId: seed.projectId,
                        environment: requestedEnvironment,
                        sourceType: settings.source.sourceType,
                        projectSettings: seed.projectSettings,
                        serviceRecord: storedService,
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            executorRefused(
                                'source_unavailable',
                                messageOf(error)
                            )
                        )
                    )
                const buildInputs = resolveBuildInputs({
                    builderConfig: storedService.builderConfig,
                    environment: resolved.effective.environment,
                    scopes: storedService.environmentVariableScopes,
                    secretKeys: storedService.secretEnvironmentVariables,
                })
                const plan = buildScheduleContainerPlan({
                    schedule: {
                        scheduleId: schedule.id,
                        serviceId: schedule.serviceId,
                        name: schedule.name,
                        command: schedule.command,
                        steps: (schedule.steps ?? []).map((step) => ({
                            ...step,
                            command: step.command ?? null,
                            name: step.name,
                            image: step.image ?? null,
                            env: step.env ?? {},
                            timeoutSeconds: step.timeoutSeconds ?? null,
                        })),
                        // Resolve workload/container details via the Docker plan path; the
                        // external placement manifest is built separately from these steps.
                        placement: { provider: 'docker' },
                        timeoutSeconds: schedule.timeoutSeconds,
                        ttlSeconds: schedule.ttlSeconds,
                        retries: schedule.retries,
                        retryBackoffSeconds: 0,
                    },
                    settings,
                    workload,
                    environment: buildInputs.runtimeEnvironment,
                    projectId: seed.projectId,
                    runId: 'external-executor',
                    platformPrefix: env.get('DEPLOYER_PREFIX'),
                    swarmActive: false,
                })
                if (!plan.ok) {
                    return yield* Effect.fail(
                        executorRefused('source_unavailable', plan.reason)
                    )
                }
                if (plan.plan.provider !== 'docker') {
                    return yield* Effect.fail(
                        executorRefused(
                            'source_unavailable',
                            'Expected the internal container plan while resolving the external executor workload'
                        )
                    )
                }
                if (plan.plan.steps.length !== 1) {
                    return yield* Effect.fail(
                        executorRefused(
                            'multi_step_unsupported',
                            'External schedule executors support one command or one step; multi-step schedules stay on Docker/Swarm'
                        )
                    )
                }
                const step = plan.plan.steps[0]
                if (step === undefined) {
                    return yield* Effect.fail(
                        executorRefused(
                            'workload_unavailable',
                            'The schedule resolved no executable step'
                        )
                    )
                }
                const envRecord: Record<string, string> = {}
                for (const entry of step.env) {
                    const at = entry.indexOf('=')
                    if (at <= 0) continue
                    envRecord[entry.slice(0, at)] = entry.slice(at + 1)
                }
                return {
                    image: step.image,
                    command: step.command,
                    env: envRecord,
                }
            }) as Effect.Effect<
                ResolvedExternalWorkload,
                ScheduleExecutorRefused | ScheduleExecutorDependencyMissing,
                never
            >
        }
    }
}
