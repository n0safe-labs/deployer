import { Clock, Context, Duration, Effect } from 'effect'
import { fromAbortable } from '@n0safe-labs/effect-core'

import type { PlatformRole } from '@deployer/auth'
import { DockerEngine } from '@deployer/docker'
import type {
    RunbookActionKind,
    RunbookActionOutcome,
    RunbookActionRow,
    RunbookActionRunRow,
    RunbookApprovalRow,
    RunbookRow,
} from '@deployer/schema/global/runtime/runbook'
import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { resolveSwarmServiceName } from '../../../../deployment/services/deployment-scale/deployment-scale.service'
import {
    RunbookRepository,
    type RunbookDeploymentSummary,
    type RunbookRepositoryRequirements,
    type RunbookRepositoryShape,
} from '../../repositories/runbook.repository'
import { RunbookDeploymentPort } from '../../runbook.ports'
import {
    getRunbookActionHandler,
    type RunbookHandlerRuntime,
} from '../../runbook.handlers'
import {
    aggregateRunStatus,
    boundedText,
    buildRunSummary,
    effectiveRetries,
    effectiveTimeoutSeconds,
    isRetryable,
    normalizeActionConfig,
    planDryRun,
    redactHeaders,
    redactText,
    SKIPPED_AFTER_FAILURE,
    type RunbookActionStatus,
} from '../../runbook.rules'

/**
 * The runbook executor.
 *
 * ── THE ONE RULE ───────────────────────────────────────────────────────────
 * No action may silently claim success. Every adapter returns an outcome; a
 * failure, a timeout, an unsupported engine path, a non-2xx webhook and a
 * non-zero command are all written to `runbook_action_runs` before the run is
 * aggregated. The aggregate is `partial` when something succeeded AND something
 * failed, and `failed` when nothing succeeded.
 *
 * ── WHY THE RUN ROW COMES FIRST ────────────────────────────────────────────
 * A restart or a redeploy is a real side effect. The run is created by the
 * trigger and marked `running` here BEFORE the first adapter call, so a crash
 * leaves a run an operator can find rather than an unexplained change.
 *
 * ── WHY ACTIONS ARE SEQUENTIAL ─────────────────────────────────────────────
 * Position is the operator's order: a rollback must not race the restart that
 * follows it. `continue_on_failure` decides whether the next action runs; the
 * remaining actions are recorded as `skipped`, never omitted.
 */

type Requirements =
    | RunbookRepository
    | RunbookRepositoryRequirements
    | RunbookDeploymentPort
    | DockerEngine

export type RunbookExecutorShape = {
    /**
     * Execute one queued run. Never fails: an infrastructure failure is turned
     * into a persisted `failed` outcome, because a dead fiber with a `queued`
     * row is a lie an operator cannot see.
     */
    readonly executeRun: (
        runId: string
    ) => Effect.Effect<void, never, Requirements>
}

type ActionExecution = {
    readonly status: 'succeeded' | 'failed' | 'unsupported' | 'dry_run'
    readonly summary: string
    readonly details: Record<string, unknown>
    readonly error: string | null
    readonly timedOut: boolean
}

type AttemptResult = {
    readonly attempt: number
    readonly status: 'succeeded' | 'failed' | 'unsupported' | 'dry_run'
    readonly error: string | null
    readonly durationMs: number
}

type ContainerSummary = {
    readonly id: string
    readonly name: string
    readonly status: string
}

const TERMINAL_RUN_STATUS = new Set([
    'succeeded',
    'partial',
    'failed',
    'cancelled',
    'dry_run',
])

const DEFAULT_RUN_COMMAND_TIMEOUT_SECONDS = 60
const MAX_WEBHOOK_RESPONSE_CHARS = 2_048

const succeeded = (
    summary: string,
    details: Record<string, unknown>
): ActionExecution => ({
    status: 'succeeded',
    summary,
    details,
    error: null,
    timedOut: false,
})

const failed = (
    summary: string,
    error: string,
    details: Record<string, unknown> = {}
): ActionExecution => ({
    status: 'failed',
    summary,
    details,
    error,
    timedOut: false,
})

const unsupported = (
    summary: string,
    error: string,
    details: Record<string, unknown> = {}
): ActionExecution => ({
    status: 'unsupported',
    summary,
    details,
    error,
    timedOut: false,
})

const messageOf = (cause: unknown): string =>
    cause instanceof Error ? cause.message : String(cause)

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

function stringConfig(
    config: Readonly<Record<string, unknown>>,
    key: string
): string | null {
    const value = config[key]
    return typeof value === 'string' && value.length > 0 ? value : null
}

function numberConfig(
    config: Readonly<Record<string, unknown>>,
    key: string
): number | null {
    const value = config[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export class RunbookExecutor extends Context.Service<
    RunbookExecutor,
    RunbookExecutorShape
>()('runtime/RunbookExecutor') {
    static readonly live = class RunbookExecutorImpl implements RunbookExecutorShape {
        /** Overridable in a spec: the webhook adapter is the only network call. */
        protected doFetch(
            input: string | URL | Request,
            init?: RequestInit
        ): Promise<Response> {
            return fetch(input, init)
        }

        private now(): Effect.Effect<Date> {
            return Effect.map(Clock.currentTimeMillis, (ms) => new Date(ms))
        }

        private latestDeployment(
            serviceId: string
        ): Effect.Effect<RunbookDeploymentSummary | null, never, Requirements> {
            return Effect.gen(function* () {
                const repository = yield* RunbookRepository
                return yield* repository
                    .findLatestSuccessfulDeployment(serviceId)
                    .pipe(Effect.orDie)
            })
        }

        private containers(
            deploymentId: string
        ): Effect.Effect<ContainerSummary[], never, Requirements> {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                return yield* docker.containers
                    .listByDeployment(deploymentId)
                    .pipe(Effect.orElseSucceed(() => []))
            })
        }

        private runningContainer(
            deploymentId: string
        ): Effect.Effect<ContainerSummary | null, never, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const containers = yield* this.containers(deploymentId)
                return (
                    containers.find(
                        (container) => container.status === 'running'
                    ) ?? null
                )
            })
        }

        private rollbackTarget(
            runbook: RunbookRow,
            config: Readonly<Record<string, unknown>>
        ): Effect.Effect<string | null, never, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const configured = stringConfig(config, 'targetDeploymentId')
                if (configured !== null) return configured
                if (runbook.serviceId === null) return null
                const repository = yield* RunbookRepository
                const recent = yield* repository
                    .listRecentSuccessfulDeployments(runbook.serviceId, 2)
                    .pipe(Effect.orDie)
                return recent[1]?.id ?? null
            })
        }

        private resolveRedeployEnvironment(
            runbook: RunbookRow,
            config: Readonly<Record<string, unknown>>
        ): Effect.Effect<
            {
                readonly environment: string | null
                readonly environmentId: string | null
                readonly deploymentId: string | null
            },
            never,
            Requirements
        > {
            return Effect.gen({ self: this }, function* () {
                const configuredEnvironment = stringConfig(
                    config,
                    'environment'
                )
                const configuredEnvironmentId = stringConfig(
                    config,
                    'environmentId'
                )
                if (
                    configuredEnvironment !== null ||
                    configuredEnvironmentId !== null
                ) {
                    return {
                        environment: configuredEnvironment,
                        environmentId: configuredEnvironmentId,
                        deploymentId: null,
                    }
                }
                if (runbook.serviceId === null) {
                    return {
                        environment: null,
                        environmentId: null,
                        deploymentId: null,
                    }
                }
                const latest = yield* this.latestDeployment(runbook.serviceId)
                return {
                    environment: latest?.environment ?? null,
                    environmentId: latest?.environmentId ?? null,
                    deploymentId: latest?.id ?? null,
                }
            })
        }

        private swarmReplicaCount(
            serviceName: string
        ): Effect.Effect<number | null, never, Requirements> {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                return yield* docker.swarmServices.listTasks(serviceName).pipe(
                    Effect.map(
                        (tasks) =>
                            tasks.filter(
                                (task) => task.Status.State === 'running'
                            ).length
                    ),
                    Effect.orElseSucceed(() => null)
                )
            })
        }

        private planDryRunAction(
            runbook: RunbookRow,
            action: RunbookActionRow,
            config: Readonly<Record<string, unknown>>
        ): Effect.Effect<ActionExecution, never, Requirements> {
            return Effect.gen({ self: this }, function* () {
                let target: Parameters<typeof planDryRun>[2] = {}
                if (action.kind === 'restart' && runbook.serviceId !== null) {
                    const latest = yield* this.latestDeployment(
                        runbook.serviceId
                    )
                    if (latest !== null) {
                        target = {
                            ...target,
                            deploymentId: latest.id,
                            containers: yield* this.containers(latest.id),
                        }
                    }
                } else if (
                    (action.kind === 'redeploy' ||
                        action.kind === 'rollback') &&
                    runbook.serviceId !== null
                ) {
                    const environment = yield* this.resolveRedeployEnvironment(
                        runbook,
                        config
                    )
                    target = {
                        ...target,
                        deploymentId: environment.deploymentId,
                        environment: environment.environment,
                        targetDeploymentId:
                            action.kind === 'rollback'
                                ? yield* this.rollbackTarget(runbook, config)
                                : null,
                    }
                } else if (
                    action.kind === 'scale' &&
                    runbook.serviceId !== null
                ) {
                    const latest = yield* this.latestDeployment(
                        runbook.serviceId
                    )
                    const serviceName =
                        latest === null
                            ? null
                            : resolveSwarmServiceName({
                                  containerName: latest.containerName,
                                  metadata: latest.metadata,
                              })
                    target = {
                        ...target,
                        deploymentId: latest?.id ?? null,
                        swarmServiceName: serviceName,
                        currentReplicas:
                            serviceName === null
                                ? null
                                : yield* this.swarmReplicaCount(serviceName),
                    }
                } else if (
                    action.kind === 'run_command' &&
                    runbook.serviceId !== null
                ) {
                    const configuredContainer = stringConfig(
                        config,
                        'containerId'
                    )
                    const latest = yield* this.latestDeployment(
                        runbook.serviceId
                    )
                    const running =
                        latest === null
                            ? null
                            : yield* this.runningContainer(latest.id)
                    target = {
                        ...target,
                        deploymentId: latest?.id ?? null,
                        containerId: configuredContainer ?? running?.id ?? null,
                    }
                } else if (action.kind === 'webhook') {
                    target = {
                        ...target,
                        webhook: {
                            url: stringConfig(config, 'url') ?? '',
                            method: stringConfig(config, 'method') ?? 'POST',
                            headers: isRecord(config.headers)
                                ? Object.fromEntries(
                                      Object.entries(config.headers).filter(
                                          (entry): entry is [string, string] =>
                                              typeof entry[1] === 'string'
                                      )
                                  )
                                : {},
                        },
                    }
                }

                const handler = getRunbookActionHandler(action.kind)
                if (handler === null) {
                    return unsupported(
                        `Action kind '${action.kind}' is not supported`,
                        `No adapter exists for action kind '${action.kind}'`
                    )
                }
                const plan = handler.planDryRun(config, target)
                return {
                    status: 'dry_run',
                    summary: plan.summary,
                    details: {
                        ...plan.details,
                        ...(plan.warning === null
                            ? {}
                            : { warning: plan.warning }),
                    },
                    error: null,
                    timedOut: false,
                }
            })
        }

        private runRestart(
            runbook: RunbookRow
        ): Effect.Effect<ActionExecution, never, Requirements> {
            return Effect.gen({ self: this }, function* () {
                if (runbook.serviceId === null) {
                    return failed(
                        'restart has no service',
                        'restart requires the runbook to be scoped to a service'
                    )
                }
                const latest = yield* this.latestDeployment(runbook.serviceId)
                if (latest === null) {
                    return failed(
                        'restart found no deployment',
                        `Service '${runbook.serviceId}' has no successful deployment to restart`
                    )
                }
                const containers = yield* this.containers(latest.id)
                const running = containers.filter(
                    (container) => container.status === 'running'
                )
                if (running.length === 0) {
                    return failed(
                        'restart found no running container',
                        `Deployment '${latest.id}' has no running container`,
                        { deploymentId: latest.id }
                    )
                }
                const docker = yield* DockerEngine
                const restarted: { id: string; name: string }[] = []
                const refusals: { id: string; name: string; error: string }[] =
                    []
                for (const container of running) {
                    const result = yield* docker.containers
                        .restart(container.id)
                        .pipe(Effect.result)
                    if (result._tag === 'Failure') {
                        refusals.push({
                            id: container.id,
                            name: container.name,
                            error: messageOf(result.failure),
                        })
                    } else {
                        restarted.push({
                            id: container.id,
                            name: container.name,
                        })
                    }
                }
                if (refusals.length > 0) {
                    return failed(
                        `restart failed for ${String(refusals.length)} of ${String(running.length)} container(s)`,
                        refusals.map((entry) => entry.error).join('; '),
                        { deploymentId: latest.id, restarted, refusals }
                    )
                }
                return succeeded(
                    `Restarted ${String(restarted.length)} container(s) of deployment '${latest.id}'`,
                    { deploymentId: latest.id, restarted }
                )
            })
        }

        private runRedeploy(
            runbook: RunbookRow,
            config: Readonly<Record<string, unknown>>
        ): Effect.Effect<ActionExecution, never, Requirements> {
            return Effect.gen({ self: this }, function* () {
                if (runbook.serviceId === null) {
                    return failed(
                        'redeploy has no service',
                        'redeploy requires the runbook to be scoped to a service'
                    )
                }
                const environment = yield* this.resolveRedeployEnvironment(
                    runbook,
                    config
                )
                if (
                    environment.environment === null &&
                    environment.environmentId === null
                ) {
                    return failed(
                        'redeploy found no environment',
                        `Service '${runbook.serviceId}' has no successful deployment naming an environment, and the action names none`
                    )
                }
                const input: DeploymentTriggerInput = {
                    serviceId: runbook.serviceId,
                    ...(environment.environmentId === null
                        ? { environment: environment.environment ?? undefined }
                        : { environmentId: environment.environmentId }),
                }
                const deployments = yield* RunbookDeploymentPort
                const result = yield* deployments
                    .triggerDeploymentAsSystem(input, `runbook/${runbook.id}`)
                    .pipe(Effect.result)
                if (result._tag === 'Failure') {
                    return failed(
                        'redeploy was refused',
                        messageOf(result.failure),
                        {
                            environment: environment.environment,
                            environmentId: environment.environmentId,
                        }
                    )
                }
                return succeeded(
                    `Queued deployment '${result.success.id}' for '${environment.environment ?? environment.environmentId ?? 'unknown'}'`,
                    {
                        deploymentId: result.success.id,
                        environment: environment.environment,
                        environmentId: environment.environmentId,
                        status: result.success.status,
                    }
                )
            })
        }

        private runScale(
            runbook: RunbookRow,
            config: Readonly<Record<string, unknown>>
        ): Effect.Effect<ActionExecution, never, Requirements> {
            return Effect.gen({ self: this }, function* () {
                if (runbook.serviceId === null) {
                    return failed(
                        'scale has no service',
                        'scale requires the runbook to be scoped to a service'
                    )
                }
                const replicas = numberConfig(config, 'replicas')
                if (
                    replicas === null ||
                    !Number.isInteger(replicas) ||
                    replicas < 0
                ) {
                    return failed(
                        'scale has no replica count',
                        'scale.replicas must be a non-negative integer'
                    )
                }
                const latest = yield* this.latestDeployment(runbook.serviceId)
                if (latest === null) {
                    return failed(
                        'scale found no deployment',
                        `Service '${runbook.serviceId}' has no successful deployment to scale`
                    )
                }
                const serviceName = resolveSwarmServiceName({
                    containerName: latest.containerName,
                    metadata: latest.metadata,
                })
                if (serviceName === null) {
                    return unsupported(
                        'scale is not available for this deployment',
                        'Only swarm services can be scaled; the latest deployment has no swarm identity'
                    )
                }
                const before = yield* this.swarmReplicaCount(serviceName)
                const docker = yield* DockerEngine
                const result = yield* docker.swarmServices
                    .scale(serviceName, replicas)
                    .pipe(Effect.result)
                if (result._tag === 'Failure') {
                    return failed(
                        `Could not scale '${serviceName}'`,
                        messageOf(result.failure),
                        { serviceName, from: before, to: replicas }
                    )
                }
                const after = yield* this.swarmReplicaCount(serviceName)
                return succeeded(
                    `Scaled '${serviceName}' to ${String(replicas)} replica(s)`,
                    {
                        serviceName,
                        from: before,
                        to: replicas,
                        runningAfter: after,
                    }
                )
            })
        }

        private runRollback(
            runbook: RunbookRow,
            config: Readonly<Record<string, unknown>>
        ): Effect.Effect<ActionExecution, never, Requirements> {
            return Effect.gen({ self: this }, function* () {
                if (runbook.serviceId === null) {
                    return failed(
                        'rollback has no service',
                        'rollback requires the runbook to be scoped to a service'
                    )
                }
                const latest = yield* this.latestDeployment(runbook.serviceId)
                if (latest === null) {
                    return failed(
                        'rollback found no deployment',
                        `Service '${runbook.serviceId}' has no successful deployment to roll back from`
                    )
                }
                const target = yield* this.rollbackTarget(runbook, config)
                if (target === null) {
                    return failed(
                        'rollback found no target',
                        'No previous successful deployment was found; provide rollback.targetDeploymentId or create a second successful deployment'
                    )
                }
                const deployments = yield* RunbookDeploymentPort
                const result = yield* deployments
                    .rollbackDeployment(
                        latest.id,
                        target,
                        null,
                        `runbook '${runbook.name}' (${runbook.id})`,
                        // The caller is a verified system actor; operator authority
                        // keeps the deployment's membership gate from failing a run
                        // that has no session to check.
                        'operator' satisfies PlatformRole
                    )
                    .pipe(Effect.result)
                if (result._tag === 'Failure') {
                    return failed(
                        'rollback was refused',
                        messageOf(result.failure),
                        {
                            fromDeploymentId: latest.id,
                            targetDeploymentId: target,
                        }
                    )
                }
                return succeeded(`Rolled back to deployment '${target}'`, {
                    fromDeploymentId: latest.id,
                    targetDeploymentId: target,
                    rollbackDeploymentId: result.success.id,
                })
            })
        }

        private runCommand(
            runbook: RunbookRow,
            config: Readonly<Record<string, unknown>>
        ): Effect.Effect<ActionExecution, never, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const command = stringConfig(config, 'command')
                if (command === null) {
                    return failed(
                        'run_command has no command',
                        'run_command.command is required'
                    )
                }
                const configuredContainer = stringConfig(config, 'containerId')
                let containerId = configuredContainer
                if (containerId === null) {
                    if (runbook.serviceId === null) {
                        return failed(
                            'run_command found no container',
                            'run_command requires containerId or a service with a running deployment'
                        )
                    }
                    const latest = yield* this.latestDeployment(
                        runbook.serviceId
                    )
                    if (latest === null) {
                        return failed(
                            'run_command found no deployment',
                            `Service '${runbook.serviceId}' has no successful deployment to run in`
                        )
                    }
                    const running = yield* this.runningContainer(latest.id)
                    containerId = running?.id ?? null
                }
                if (containerId === null) {
                    return failed(
                        'run_command found no running container',
                        'No running container was resolved for the command'
                    )
                }
                const docker = yield* DockerEngine
                const result = yield* docker.exec
                    .capture(containerId, ['/bin/sh', '-lc', command])
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.succeed({
                                exitCode: -1,
                                output: messageOf(cause),
                            })
                        )
                    )
                const output = boundedText(redactText(result.output))
                const details = {
                    containerId,
                    exitCode: result.exitCode,
                    output,
                }
                if (result.exitCode !== 0) {
                    return failed(
                        `Command exited with code ${String(result.exitCode)}`,
                        output.trim().length === 0
                            ? `Command exited with code ${String(result.exitCode)} without output`
                            : boundedText(
                                  `Command exited with code ${String(result.exitCode)}: ${output.trim()}`,
                                  1_000
                              ),
                        details
                    )
                }
                return succeeded('Command exited with code 0', details)
            })
        }

        private runWebhook(
            config: Readonly<Record<string, unknown>>
        ): Effect.Effect<ActionExecution, never, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const url = stringConfig(config, 'url')
                if (url === null) {
                    return failed(
                        'webhook has no URL',
                        'webhook.url is required'
                    )
                }
                const method = (
                    stringConfig(config, 'method') ?? 'POST'
                ).toUpperCase()
                const headers: Record<string, string> = isRecord(config.headers)
                    ? Object.fromEntries(
                          Object.entries(config.headers).filter(
                              (entry): entry is [string, string] =>
                                  typeof entry[1] === 'string'
                          )
                      )
                    : {}
                const body =
                    typeof config.body === 'string' ? config.body : undefined
                const storedHeaders = redactHeaders(headers)
                const storedUrl = redactText(url)

                const result = yield* Effect.tryPromise({
                    try: (signal) =>
                        this.doFetch(url, {
                            method,
                            headers,
                            ...(method === 'GET' || body === undefined
                                ? {}
                                : { body }),
                            // A redirect is a second destination nobody approved.
                            redirect: 'manual',
                            signal,
                        }),
                    catch: (cause) => cause,
                }).pipe(Effect.result)

                if (result._tag === 'Failure') {
                    return failed(
                        `Webhook ${method} ${storedUrl} failed`,
                        boundedText(
                            redactText(messageOf(result.failure)),
                            1_000
                        ),
                        { url: storedUrl, method, headers: storedHeaders }
                    )
                }

                const response = result.success
                const responseText = yield* fromAbortable(
                    () => response.text(),
                    () => new Error('response body could not be read')
                ).pipe(Effect.orElseSucceed(() => ''))
                const preview = boundedText(
                    redactText(responseText.slice(0, 8_192)),
                    MAX_WEBHOOK_RESPONSE_CHARS
                )
                const details = {
                    url: storedUrl,
                    method,
                    statusCode: response.status,
                    ok: response.ok,
                    headers: storedHeaders,
                    responsePreview: preview,
                }
                if (!response.ok) {
                    return failed(
                        `Webhook answered HTTP ${String(response.status)}`,
                        `Webhook ${method} ${storedUrl} answered HTTP ${String(response.status)}`,
                        details
                    )
                }
                return succeeded(
                    `Webhook answered HTTP ${String(response.status)}`,
                    details
                )
            })
        }

        private handlerRuntime(runbook: RunbookRow): RunbookHandlerRuntime {
            return {
                restart: () =>
                    this.runRestart(runbook) as Effect.Effect<
                        ActionExecution,
                        never,
                        never
                    >,
                redeploy: (config) =>
                    this.runRedeploy(runbook, config) as Effect.Effect<
                        ActionExecution,
                        never,
                        never
                    >,
                scale: (config) =>
                    this.runScale(runbook, config) as Effect.Effect<
                        ActionExecution,
                        never,
                        never
                    >,
                rollback: (config) =>
                    this.runRollback(runbook, config) as Effect.Effect<
                        ActionExecution,
                        never,
                        never
                    >,
                runCommand: (config) =>
                    this.runCommand(runbook, config) as Effect.Effect<
                        ActionExecution,
                        never,
                        never
                    >,
                webhook: (config) =>
                    this.runWebhook(config) as Effect.Effect<
                        ActionExecution,
                        never,
                        never
                    >,
            }
        }

        private runOnce(
            runbook: RunbookRow,
            action: RunbookActionRow,
            config: Readonly<Record<string, unknown>>
        ): Effect.Effect<ActionExecution, never, Requirements> {
            const handler = getRunbookActionHandler(action.kind)
            if (handler === null) {
                return Effect.succeed(
                    unsupported(
                        `Action kind '${action.kind}' is not supported`,
                        `No adapter exists for action kind '${action.kind}'`
                    )
                )
            }
            return handler.execute({
                runbook,
                action,
                config,
                runtime: this.handlerRuntime(runbook),
            })
        }

        private existingActionRuns(
            repository: RunbookRepositoryShape,
            runId: string
        ): Effect.Effect<RunbookActionRunRow[], never, Requirements> {
            return repository
                .listActionRuns(runId)
                .pipe(Effect.orElseSucceed(() => []))
        }

        private actionApproval(
            repository: RunbookRepositoryShape,
            actionRunId: string
        ): Effect.Effect<RunbookApprovalRow | null, never, Requirements> {
            return repository
                .findApprovalForActionRun(actionRunId)
                .pipe(Effect.orElseSucceed(() => null))
        }

        private outcome(
            kind: RunbookActionKind,
            execution: ActionExecution,
            startedAt: Date,
            attempts: readonly AttemptResult[]
        ): RunbookActionOutcome {
            const finishedAt = new Date()
            return {
                status: execution.status,
                kind,
                summary: execution.summary,
                details: execution.details,
                error: execution.error,
                timedOut: execution.timedOut,
                attempts: [...attempts],
                startedAt: startedAt.toISOString(),
                finishedAt: finishedAt.toISOString(),
                durationMs: finishedAt.getTime() - startedAt.getTime(),
            }
        }

        private attemptWithTimeout(
            action: RunbookActionRow,
            timeoutSeconds: number,
            run: Effect.Effect<ActionExecution, never, Requirements>
        ): Effect.Effect<ActionExecution, never, Requirements> {
            return run.pipe(
                Effect.catchCause((cause) =>
                    Effect.succeed(
                        failed(
                            `Action '${action.kind}' crashed`,
                            boundedText(redactText(messageOf(cause)), 1_000)
                        )
                    )
                ),
                Effect.timeoutOrElse({
                    duration: Duration.seconds(timeoutSeconds),
                    orElse: () =>
                        Effect.succeed({
                            status: 'failed',
                            summary: `Action '${action.kind}' exceeded its ${String(timeoutSeconds)}s timeout`,
                            details: { timeoutSeconds },
                            error: `Action '${action.kind}' exceeded its ${String(timeoutSeconds)}s timeout and was interrupted`,
                            timedOut: true,
                        } satisfies ActionExecution),
                })
            )
        }

        executeRun(
            runId: string
        ): ReturnType<RunbookExecutorShape['executeRun']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RunbookRepository
                const run = yield* repository.findRun(runId).pipe(Effect.orDie)
                if (run === null) return
                if (TERMINAL_RUN_STATUS.has(run.status)) return

                const runbook = yield* repository
                    .findAny(run.runbookId)
                    .pipe(Effect.orDie)
                if (runbook === null) {
                    yield* repository
                        .finishRun(runId, {
                            status: 'failed',
                            finishedAt: new Date(),
                            error: `Runbook '${run.runbookId}' no longer exists`,
                        })
                        .pipe(Effect.orDie)
                    return
                }

                const actions = yield* repository
                    .listActions(runbook.id)
                    .pipe(Effect.orDie)
                if (actions.length === 0) {
                    yield* repository
                        .finishRun(runId, {
                            status: 'failed',
                            finishedAt: new Date(),
                            error: 'The runbook has no actions; refusing to report an empty run as success',
                        })
                        .pipe(Effect.orDie)
                    yield* repository
                        .appendEvent({
                            runId,
                            runbookId: runbook.id,
                            kind: 'runbook.finished',
                            actor: null,
                            detail: { status: 'failed', reason: 'no-actions' },
                        })
                        .pipe(Effect.orDie)
                    return
                }

                const startedAt = yield* this.now()
                const started = yield* repository
                    .startRun(runId, startedAt)
                    .pipe(Effect.orDie)
                // Null means someone else started it, or it was cancelled first.
                if (started === null) return

                yield* repository
                    .appendEvent({
                        runId,
                        runbookId: runbook.id,
                        kind: 'runbook.status-changed',
                        actor: null,
                        detail: {
                            status: 'running',
                            dryRun: run.dryRun,
                        },
                    })
                    .pipe(Effect.orDie)

                const existingActionRuns = yield* this.existingActionRuns(
                    repository,
                    runId
                )
                const existingByPosition = new Map<
                    number,
                    RunbookActionRunRow
                >()
                for (const row of existingActionRuns) {
                    if (!existingByPosition.has(row.position)) {
                        existingByPosition.set(row.position, row)
                    }
                }

                const statuses: RunbookActionStatus[] = []
                let cancelled = false
                let firstError: string | null = null

                for (const [position, action] of actions.entries()) {
                    if (cancelled) {
                        yield* repository
                            .createActionRun({
                                runId,
                                actionId: action.id,
                                position,
                                kind: action.kind,
                                status: 'skipped',
                                attempts: 0,
                                outcome: null,
                                error: 'the run was cancelled',
                                startedAt: null,
                            })
                            .pipe(Effect.orDie)
                        statuses.push('skipped')
                        continue
                    }

                    const current = yield* repository
                        .findRun(runId)
                        .pipe(Effect.orDie)
                    if (current?.status === 'cancelled') {
                        cancelled = true
                        yield* repository
                            .createActionRun({
                                runId,
                                actionId: action.id,
                                position,
                                kind: action.kind,
                                status: 'skipped',
                                attempts: 0,
                                outcome: null,
                                error: 'the run was cancelled',
                                startedAt: null,
                            })
                            .pipe(Effect.orDie)
                        statuses.push('skipped')
                        continue
                    }

                    const existing = existingByPosition.get(position)
                    if (existing !== undefined) {
                        if (
                            existing.kind === 'approval' &&
                            existing.status === 'pending'
                        ) {
                            const approval = yield* this.actionApproval(
                                repository,
                                existing.id
                            )
                            if (
                                approval === null ||
                                approval.status === 'pending'
                            ) {
                                yield* repository
                                    .parkRunForApproval(runId)
                                    .pipe(Effect.orDie)
                                return
                            }
                            const kind = action.kind as RunbookActionKind
                            const finishedAt = yield* this.now()
                            if (approval.status === 'approved') {
                                const execution = succeeded(
                                    `Approved by ${approval.decidedBy ?? 'an approver'}`,
                                    {
                                        approvalId: approval.id,
                                        actionRunId: existing.id,
                                        decidedBy: approval.decidedBy,
                                        decidedAt:
                                            approval.decidedAt?.toISOString() ??
                                            null,
                                    }
                                )
                                const startedAtAction =
                                    existing.startedAt ?? finishedAt
                                const attempt: AttemptResult = {
                                    attempt: 1,
                                    status: 'succeeded',
                                    error: null,
                                    durationMs: Math.max(
                                        0,
                                        finishedAt.getTime() -
                                            startedAtAction.getTime()
                                    ),
                                }
                                const outcome = this.outcome(
                                    kind,
                                    execution,
                                    startedAtAction,
                                    [attempt]
                                )
                                yield* repository
                                    .updateActionRun(existing.id, {
                                        status: 'succeeded',
                                        attempts: 1,
                                        outcome,
                                        error: null,
                                        finishedAt,
                                    })
                                    .pipe(Effect.orDie)
                                yield* repository
                                    .appendEvent({
                                        runId,
                                        runbookId: runbook.id,
                                        kind: 'runbook.action-finished',
                                        actor: approval.decidedBy,
                                        detail: {
                                            position,
                                            kind: action.kind,
                                            status: 'succeeded',
                                            attempts: 1,
                                            approvalId: approval.id,
                                        },
                                    })
                                    .pipe(Effect.orDie)
                                statuses.push('succeeded')
                                continue
                            }
                            const reason = `Approval action was ${approval.status} and did not execute`
                            const execution = failed(
                                'Approval was not granted',
                                reason,
                                {
                                    approvalId: approval.id,
                                    actionRunId: existing.id,
                                    status: approval.status,
                                }
                            )
                            const attempt: AttemptResult = {
                                attempt: 1,
                                status: 'failed',
                                error: reason,
                                durationMs: Math.max(
                                    0,
                                    finishedAt.getTime() -
                                        (
                                            existing.startedAt ?? finishedAt
                                        ).getTime()
                                ),
                            }
                            const outcome = this.outcome(
                                kind,
                                execution,
                                existing.startedAt ?? finishedAt,
                                [attempt]
                            )
                            yield* repository
                                .updateActionRun(existing.id, {
                                    status: 'failed',
                                    attempts: 1,
                                    outcome,
                                    error: reason,
                                    finishedAt,
                                })
                                .pipe(Effect.orDie)
                            yield* repository
                                .appendEvent({
                                    runId,
                                    runbookId: runbook.id,
                                    kind: 'runbook.action-finished',
                                    actor: approval.decidedBy,
                                    detail: {
                                        position,
                                        kind: action.kind,
                                        status: 'failed',
                                        attempts: 1,
                                        error: reason,
                                    },
                                })
                                .pipe(Effect.orDie)
                            statuses.push('failed')
                            firstError = reason
                            if (!action.continueOnFailure) break
                            continue
                        }

                        if (
                            existing.status === 'succeeded' ||
                            existing.status === 'failed' ||
                            existing.status === 'skipped' ||
                            existing.status === 'dry_run' ||
                            existing.status === 'unsupported'
                        ) {
                            statuses.push(existing.status)
                            if (existing.error !== null) {
                                firstError = existing.error
                            }
                            if (
                                (existing.status === 'failed' ||
                                    existing.status === 'unsupported' ||
                                    existing.status === 'skipped') &&
                                !action.continueOnFailure
                            ) {
                                break
                            }
                            continue
                        }

                        const finishedAt = yield* this.now()
                        const reason = `action '${action.kind}' was interrupted before finishing`
                        yield* repository
                            .updateActionRun(existing.id, {
                                status: 'failed',
                                error: reason,
                                finishedAt,
                            })
                            .pipe(Effect.orDie)
                        statuses.push('failed')
                        firstError = reason
                        if (!action.continueOnFailure) break
                        continue
                    }

                    // The CHECK constraint guarantees the vocabulary; the cast is
                    // the boundary between the stored text and the typed adapter.
                    const kind = action.kind as RunbookActionKind
                    const normalized = normalizeActionConfig(
                        kind,
                        isRecord(action.config) ? action.config : {}
                    )
                    const actionStartedAt = yield* this.now()
                    const actionRun = yield* repository
                        .createActionRun({
                            runId,
                            actionId: action.id,
                            position,
                            kind: action.kind,
                            status: 'running',
                            attempts: 0,
                            outcome: null,
                            error: null,
                            startedAt: actionStartedAt,
                        })
                        .pipe(Effect.orDie)

                    if (!normalized.ok) {
                        // A dry run still returns a typed planned outcome: the
                        // configuration is reported, nothing is executed.
                        const execution: ActionExecution = run.dryRun
                            ? {
                                  status: 'dry_run',
                                  summary: `Would not run '${action.kind}': the action is not configured correctly`,
                                  details: { warning: normalized.reason },
                                  error: null,
                                  timedOut: false,
                              }
                            : failed(
                                  `Action '${action.kind}' is not configured correctly`,
                                  normalized.reason
                              )
                        const attempt: AttemptResult = {
                            attempt: 1,
                            status: execution.status,
                            error: execution.error,
                            durationMs: 0,
                        }
                        const finishedAt = yield* this.now()
                        const outcome = this.outcome(
                            kind,
                            execution,
                            actionStartedAt,
                            [attempt]
                        )
                        const actionStatus =
                            execution.status === 'dry_run'
                                ? 'dry_run'
                                : 'failed'
                        yield* repository
                            .updateActionRun(actionRun.id, {
                                status: actionStatus,
                                attempts: 1,
                                outcome,
                                error: execution.error,
                                finishedAt,
                            })
                            .pipe(Effect.orDie)
                        statuses.push(actionStatus)
                        if (execution.status === 'failed') {
                            firstError = execution.error
                        }
                        yield* repository
                            .appendEvent({
                                runId,
                                runbookId: runbook.id,
                                kind: 'runbook.action-finished',
                                actor: null,
                                detail: {
                                    position,
                                    kind: action.kind,
                                    status: actionStatus,
                                    error: execution.error,
                                },
                            })
                            .pipe(Effect.orDie)
                        if (
                            execution.status === 'failed' &&
                            !action.continueOnFailure
                        ) {
                            break
                        }
                        continue
                    }

                    if (kind === 'approval' && !run.dryRun) {
                        const rawApprovers = normalized.config.approverUserIds
                        const approvers = Array.isArray(rawApprovers)
                            ? rawApprovers.filter(
                                  (entry): entry is string =>
                                      typeof entry === 'string' &&
                                      entry.trim().length > 0
                              )
                            : []
                        if (approvers.length === 0) {
                            const reason =
                                'approval_unavailable: approval action has no approvers and cannot be auto-approved'
                            const execution = failed(
                                'Approval has no approvers',
                                reason
                            )
                            const attempt: AttemptResult = {
                                attempt: 1,
                                status: 'failed',
                                error: reason,
                                durationMs: 0,
                            }
                            const finishedAt = yield* this.now()
                            const outcome = this.outcome(
                                kind,
                                execution,
                                actionStartedAt,
                                [attempt]
                            )
                            yield* repository
                                .updateActionRun(actionRun.id, {
                                    status: 'failed',
                                    attempts: 1,
                                    outcome,
                                    error: reason,
                                    finishedAt,
                                })
                                .pipe(Effect.orDie)
                            statuses.push('failed')
                            firstError = reason
                            if (!action.continueOnFailure) break
                            continue
                        }
                        const ttlSeconds =
                            typeof normalized.config.ttlSeconds === 'number'
                                ? normalized.config.ttlSeconds
                                : 3_600
                        const now = yield* this.now()
                        const expiresAt = new Date(
                            now.getTime() + ttlSeconds * 1_000
                        )
                        yield* repository
                            .updateActionRun(actionRun.id, {
                                status: 'pending',
                                error: null,
                                outcome: null,
                                startedAt: actionStartedAt,
                            })
                            .pipe(Effect.orDie)
                        const approval = yield* repository
                            .createApproval({
                                runbookId: runbook.id,
                                runId,
                                actionRunId: actionRun.id,
                                requestedBy: run.actor?.userId ?? null,
                                approverUserIds: approvers,
                                expiresAt,
                            })
                            .pipe(Effect.orDie)
                        yield* repository
                            .appendEvent({
                                runId,
                                runbookId: runbook.id,
                                kind: 'runbook.approval-requested',
                                actor: null,
                                detail: {
                                    approvalId: approval.id,
                                    actionRunId: actionRun.id,
                                    position,
                                    kind: action.kind,
                                    approvers: approval.approverUserIds,
                                    expiresAt:
                                        approval.expiresAt?.toISOString() ??
                                        expiresAt.toISOString(),
                                },
                            })
                            .pipe(Effect.orDie)
                        yield* repository
                            .parkRunForApproval(runId)
                            .pipe(Effect.orDie)
                        yield* repository
                            .appendEvent({
                                runId,
                                runbookId: runbook.id,
                                kind: 'runbook.status-changed',
                                actor: null,
                                detail: {
                                    status: 'pending_approval',
                                    reason: 'action-approval',
                                    position,
                                    actionRunId: actionRun.id,
                                },
                            })
                            .pipe(Effect.orDie)
                        return
                    }

                    const configuredTimeout = numberConfig(
                        normalized.config,
                        'timeoutSeconds'
                    )
                    const timeoutSeconds = effectiveTimeoutSeconds(
                        action.timeoutSeconds ??
                            configuredTimeout ??
                            (action.kind === 'run_command'
                                ? DEFAULT_RUN_COMMAND_TIMEOUT_SECONDS
                                : null),
                        runbook.timeoutSeconds
                    )

                    const maxAttempts =
                        1 + effectiveRetries(action.retries, runbook.retryLimit)
                    const attempts: AttemptResult[] = []
                    let last: ActionExecution | null = null

                    for (
                        let attempt = 1;
                        attempt <= maxAttempts;
                        attempt += 1
                    ) {
                        const attemptStartedAt = yield* this.now()
                        const execution = run.dryRun
                            ? yield* this.attemptWithTimeout(
                                  action,
                                  timeoutSeconds,
                                  this.planDryRunAction(
                                      runbook,
                                      action,
                                      normalized.config
                                  )
                              )
                            : yield* this.attemptWithTimeout(
                                  action,
                                  timeoutSeconds,
                                  this.runOnce(
                                      runbook,
                                      action,
                                      normalized.config
                                  )
                              )
                        const attemptFinishedAt = yield* this.now()
                        attempts.push({
                            attempt,
                            status: execution.status,
                            error: execution.error,
                            durationMs:
                                attemptFinishedAt.getTime() -
                                attemptStartedAt.getTime(),
                        })
                        last = execution
                        yield* repository
                            .appendEvent({
                                runId,
                                runbookId: runbook.id,
                                kind: 'runbook.action-attempt',
                                actor: null,
                                detail: {
                                    position,
                                    kind: action.kind,
                                    attempt,
                                    status: execution.status,
                                    error: execution.error,
                                },
                            })
                            .pipe(Effect.orDie)
                        if (!isRetryable(execution.status)) break
                    }

                    const final =
                        last ??
                        ({
                            status: 'failed',
                            summary: `Action '${action.kind}' never started`,
                            details: {},
                            error: 'the action never started',
                            timedOut: false,
                        } satisfies ActionExecution)
                    const finishedAt = yield* this.now()
                    const outcome = {
                        ...this.outcome(kind, final, actionStartedAt, attempts),
                        durationMs:
                            finishedAt.getTime() - actionStartedAt.getTime(),
                        finishedAt: finishedAt.toISOString(),
                    }
                    yield* repository
                        .updateActionRun(actionRun.id, {
                            status: final.status,
                            attempts: attempts.length,
                            outcome,
                            error: final.error,
                            finishedAt,
                        })
                        .pipe(Effect.orDie)
                    statuses.push(final.status)
                    if (final.error !== null) firstError = final.error

                    yield* repository
                        .appendEvent({
                            runId,
                            runbookId: runbook.id,
                            kind: 'runbook.action-finished',
                            actor: null,
                            detail: {
                                position,
                                kind: action.kind,
                                status: final.status,
                                attempts: attempts.length,
                                error: final.error,
                            },
                        })
                        .pipe(Effect.orDie)

                    if (
                        final.status !== 'succeeded' &&
                        final.status !== 'dry_run' &&
                        !action.continueOnFailure
                    ) {
                        break
                    }
                }

                // Every action after the stop point is recorded, never omitted.
                for (
                    let position = statuses.length;
                    position < actions.length;
                    position += 1
                ) {
                    const action = actions[position]
                    if (action === undefined) continue
                    yield* repository
                        .createActionRun({
                            runId,
                            actionId: action.id,
                            position,
                            kind: action.kind,
                            status: 'skipped',
                            attempts: 0,
                            outcome: null,
                            error: SKIPPED_AFTER_FAILURE,
                            startedAt: null,
                        })
                        .pipe(Effect.orDie)
                    statuses.push('skipped')
                }

                const finalStatus = aggregateRunStatus({
                    dryRun: run.dryRun,
                    cancelled,
                    actionStatuses: statuses,
                })
                const summary = buildRunSummary({
                    actionStatuses: statuses,
                    ...(typeof run.summary.scheduledFor === 'string'
                        ? { scheduledFor: run.summary.scheduledFor }
                        : {}),
                    ...(typeof run.summary.dedupeKey === 'string'
                        ? { dedupeKey: run.summary.dedupeKey }
                        : {}),
                })
                const settled = yield* repository
                    .finishRun(runId, {
                        status: finalStatus,
                        finishedAt: new Date(),
                        error:
                            finalStatus === 'failed' ||
                            finalStatus === 'partial'
                                ? firstError
                                : null,
                        summary,
                    })
                    .pipe(Effect.orDie)
                // A settled null means the run was cancelled while we worked; the
                // cancel path recorded that transition already.
                if (settled !== null) {
                    yield* repository
                        .appendEvent({
                            runId,
                            runbookId: runbook.id,
                            kind: 'runbook.finished',
                            actor: null,
                            detail: { status: finalStatus, summary },
                        })
                        .pipe(Effect.orDie)
                }
            })
        }
    }
}
