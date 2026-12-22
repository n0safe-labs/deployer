import { Context, Duration, Effect, Option, Schedule, Stream } from 'effect'

import type { DockerodeTaskSummary } from '@deployer/contracts-entities'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import type { ScheduleStepResult } from '@deployer/schema/global/runtime/schedule'

import {
    RegistryCredentials,
    type RegistryCredentialsRequirements,
} from '../../../runners/registry-credentials.service'
import {
    ServiceScheduleRepository,
    type ServiceScheduleRepositoryRequirements,
    type ServiceScheduleRepositoryShape,
} from '../../repositories/service-schedule.repository'

import {
    buildScheduleSwarmServiceSpec,
    scheduleSwarmServiceName,
    SWARM_SCHEDULE_POLL_INTERVAL_MS,
} from './schedule-executor.swarm-spec'

import type {
    ScheduleContainerPlan,
    ScheduleExecutionPlan,
    ScheduleStepPlan,
} from './schedule-executor.plan'

/** What one step's last attempt did, recorded in the run ledger. */
export type ScheduleStepSummary = ScheduleStepResult

/** What one run did, in the terms the run ledger stores. */
export type ScheduleExecutionResult = {
    /** The last attempt's exit code; null when no container ever ran. */
    readonly exitCode: number | null
    readonly containerId: string | null
    readonly error: string | null
    readonly timedOut: boolean
    /** Total container attempts started across all steps. */
    readonly attempts: number
    readonly durationMs: number
    /** Per-step outcomes in execution order; every plan step appears. */
    readonly steps: readonly ScheduleStepSummary[]
    /** The last 2000 characters of captured output; null when nothing was captured. */
    readonly logExcerpt: string | null
}

export type ScheduleExecutorShape = {
    /**
     * Runs the plan's steps SEQUENTIALLY in fresh containers and reports the outcome.
     *
     * A non-zero exit is a RESULT, not an error: the runner records it as a failed run,
     * and the remaining steps are recorded as skipped. Infrastructure failures are
     * reported the same way, so a run is always settled; the `error` field is the
     * sentence the operator reads.
     */
    readonly execute: (
        plan: ScheduleExecutionPlan
    ) => Effect.Effect<
        ScheduleExecutionResult,
        never,
        | DockerEngine
        | RegistryCredentials
        | RegistryCredentialsRequirements
        | ServiceScheduleRepository
        | ServiceScheduleRepositoryRequirements
    >
}

/** A job's output tail is enough to explain a failure; the log line is not a log store. */
const MAX_ERROR_CHARS = 2048
/** The ledger keeps at most this many lines per attempt. */
const MAX_LOG_LINES_PER_ATTEMPT = 200
/** The whole run's captured output is bounded, so no job can fill the table. */
const MAX_LOG_BYTES_PER_RUN = 256 * 1024
/** What a detail panel shows inline; the full ledger is paged separately. */
const MAX_LOG_EXCERPT_CHARS = 2000

type CapturedLogStream = 'stdout' | 'stderr'

type CapturedLogLine = {
    readonly stream: CapturedLogStream
    readonly text: string
}

type CapturedLogs = {
    /** The lines the engine exposed, in order. */
    readonly lines: readonly CapturedLogLine[]
    /** One system sentence when no output could be read; never fabricated output. */
    readonly note: string | null
    /** The raw text, for the failure sentence's tail. */
    readonly text: string
}

type AttemptOutcome = {
    readonly exitCode: number
    readonly timedOut: boolean
    readonly containerId: string | null
    readonly error: string | null
    readonly captured: CapturedLogs
}

type RunLogBudget = {
    bytes: number
    excerpt: string
}

const EMPTY_CAPTURE: CapturedLogs = { lines: [], note: null, text: '' }

/**
 * The delay before the next attempt: `min(300s, base × 2^(attempt-1))`, with attempt
 * being the one that just failed. Pure, so the policy is testable without sleeping.
 */
export function scheduleRetryDelayMs(
    baseSeconds: number,
    failedAttempt: number
): number {
    if (!Number.isFinite(baseSeconds) || baseSeconds <= 0) return 0
    const exponent = Math.max(0, Math.trunc(failedAttempt) - 1)
    return Math.min(300_000, Math.round(baseSeconds * 1000 * 2 ** exponent))
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** A captured line is stderr only when the engine's multiplexed prefix marked it so. */
function parseCapturedLines(text: string): CapturedLogLine[] {
    const lines: CapturedLogLine[] = []
    for (const raw of text.split('\n')) {
        const line = raw.replace(/\r$/, '')
        if (line.length === 0) continue
        lines.push(
            line.startsWith('[stderr] ')
                ? { stream: 'stderr', text: line.slice('[stderr] '.length) }
                : { stream: 'stdout', text: line }
        )
    }
    return lines
}

/** What a Swarm task list says about a one-shot step, once it says anything final. */
type SwarmTaskOutcome = {
    readonly timedOut: boolean
    readonly exitCode: number
    readonly containerId: string | null
    /** The task's own `Status.Err`, when it reported one. */
    readonly err: string | null
}

/**
 * Task states that mean the one-shot is over. `shutdown`/`remove` count because
 * the service was stopped under the task rather than because it finished.
 */
const TERMINAL_TASK_STATES = new Set([
    'complete',
    'failed',
    'rejected',
    'orphaned',
    'shutdown',
    'remove',
])

/**
 * The first terminal task's outcome, or null while the task is still being
 * scheduled or running.
 *
 * `Status.ContainerStatus.ExitCode` is the engine's own exit record. It is
 * absent while a task never started (rejected, orphaned), which is why a
 * terminal state still yields a code: `complete` → 0, `failed` → 1, anything
 * else → -1, so the ledger never reports a success it cannot prove.
 */
function readSwarmTaskOutcome(
    tasks: readonly DockerodeTaskSummary[]
): SwarmTaskOutcome | null {
    const task = tasks.find((candidate) =>
        TERMINAL_TASK_STATES.has(candidate.Status.State)
    )
    if (task === undefined) return null

    const state = task.Status.State
    const containerStatus = task.Status.ContainerStatus as unknown as
        { ExitCode?: unknown; ContainerID?: unknown } | undefined
    const recorded =
        typeof containerStatus?.ExitCode === 'number' &&
        Number.isInteger(containerStatus.ExitCode)
            ? containerStatus.ExitCode
            : null
    return {
        timedOut: false,
        exitCode:
            recorded ??
            (state === 'complete' ? 0 : state === 'failed' ? 1 : -1),
        containerId:
            typeof containerStatus?.ContainerID === 'string' &&
            containerStatus.ContainerID.length > 0
                ? containerStatus.ContainerID
                : null,
        err: task.Status.Err ?? task.Status.Message ?? null,
    }
}

export class ScheduleExecutor extends Context.Service<
    ScheduleExecutor,
    ScheduleExecutorShape
>()('runtime/ScheduleExecutor') {
    static readonly live = class ScheduleExecutorImpl implements ScheduleExecutorShape {
        /**
         * Read the engine's output without ever failing the attempt: a container that
         * has already been removed, or an engine that has not flushed its log yet,
         * yields one `system` line instead of inventing output.
         */
        private captureLogs(
            read: Effect.Effect<string, unknown>
        ): Effect.Effect<CapturedLogs> {
            return read.pipe(
                Effect.map((text) => {
                    const lines = parseCapturedLines(text)
                    return {
                        lines,
                        text,
                        note:
                            lines.length === 0
                                ? 'no output was retrievable when the attempt finished'
                                : null,
                    }
                }),
                Effect.catch((error) =>
                    Effect.succeed({
                        lines: [],
                        text: '',
                        note: `output was not retrievable: ${messageOf(error).slice(0, 300)}`,
                    })
                )
            )
        }

        /**
         * Append one attempt's output to the run ledger. Best effort: a failed write
         * never fails the run, and the run-wide byte budget is enforced here because
         * the repository's cap is per call.
         */
        private appendCaptured(
            repository: ServiceScheduleRepositoryShape,
            runId: string,
            stepName: string,
            attempt: number,
            captured: CapturedLogs,
            budget: RunLogBudget
        ): Effect.Effect<void, never, ServiceScheduleRepositoryRequirements> {
            return Effect.gen(function* () {
                const entries: {
                    stepName: string
                    attempt: number
                    stream: CapturedLogStream | 'system'
                    chunk: string
                    truncated: boolean
                }[] = []
                const capturedTexts: string[] = []

                const lines = captured.lines.slice(-MAX_LOG_LINES_PER_ATTEMPT)
                for (const line of lines) {
                    const bytes = new TextEncoder().encode(line.text).length
                    if (budget.bytes + bytes > MAX_LOG_BYTES_PER_RUN) break
                    budget.bytes += bytes
                    capturedTexts.push(line.text)
                    entries.push({
                        stepName,
                        attempt,
                        stream: line.stream,
                        chunk: line.text.slice(0, 8192),
                        truncated: line.text.length > 8192,
                    })
                }

                if (captured.note !== null) {
                    capturedTexts.push(captured.note)
                    entries.push({
                        stepName,
                        attempt,
                        stream: 'system',
                        chunk: captured.note,
                        truncated: false,
                    })
                }
                if (entries.length === 0) return
                yield* repository
                    .appendRunLogs(runId, entries)
                    .pipe(Effect.ignore)
                budget.excerpt =
                    `${budget.excerpt}\n${capturedTexts.join('\n')}`.slice(
                        -MAX_LOG_EXCERPT_CHARS
                    )
            })
        }

        private ledgerSkippedStep(
            repository: ServiceScheduleRepositoryShape,
            runId: string | null,
            stepName: string,
            error: string
        ): Effect.Effect<void, never, ServiceScheduleRepositoryRequirements> {
            if (runId === null) return Effect.void
            const now = new Date()
            return repository
                .startAttempt({ runId, stepName, attempt: 1, startedAt: now })
                .pipe(
                    Effect.flatMap((started) =>
                        repository.finishAttempt(started.id, {
                            status: 'skipped',
                            error,
                            finishedAt: now,
                        })
                    ),
                    Effect.asVoid,
                    Effect.ignore
                )
        }

        /**
         * Local path: one container, `restart: no`, the workload's network and mounts,
         * no host ports unless the service publishes them, killed when its timeout
         * fires. It is always removed — a finished job must not look like a workload
         * to the sweeps.
         */
        private runLocalAttempt(
            plan: ScheduleContainerPlan,
            step: ScheduleStepPlan,
            stepIndex: number,
            attempt: number
        ): Effect.Effect<
            AttemptOutcome,
            never,
            DockerEngine | RegistryCredentials | RegistryCredentialsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const credentials = yield* RegistryCredentials

                const registryAuth = yield* credentials
                    .authForImage(step.image)
                    .pipe(
                        Effect.catch((error) =>
                            Effect.fail(
                                error instanceof Error
                                    ? error
                                    : new Error(String(error))
                            )
                        )
                    )

                const created = yield* docker.containers.create({
                    Image: step.image,
                    name: `${plan.containerName}-s${String(stepIndex + 1)}-${String(attempt)}`,
                    ...(step.command === null
                        ? {}
                        : { Cmd: ['/bin/sh', '-lc', step.command] }),
                    ...(step.env.length > 0 ? { Env: [...step.env] } : {}),
                    Labels: {
                        ...plan.labels,
                        'deployer.schedule_step': step.name,
                        'deployer.image_ref': step.image,
                    },
                    ...(plan.ports.length > 0
                        ? {
                              ExposedPorts: Object.fromEntries(
                                  plan.ports.map((port) => [
                                      `${String(port.containerPort)}/${port.protocol}`,
                                      {},
                                  ])
                              ),
                          }
                        : {}),
                    HostConfig: {
                        NetworkMode: plan.networkMode,
                        // A job that exits is done; restarting it would run the same work again.
                        RestartPolicy: { Name: 'no', MaximumRetryCount: 0 },
                        ...(plan.ports.some(
                            (port) => port.hostPort !== undefined
                        )
                            ? {
                                  PortBindings: Object.fromEntries(
                                      plan.ports
                                          .filter(
                                              (port) =>
                                                  port.hostPort !== undefined
                                          )
                                          .map((port) => [
                                              `${String(port.containerPort)}/${port.protocol}`,
                                              [
                                                  {
                                                      HostPort: String(
                                                          port.hostPort
                                                      ),
                                                  },
                                              ],
                                          ])
                                  ),
                              }
                            : {}),
                        ...(plan.mounts.length > 0
                            ? {
                                  Mounts: plan.mounts.map((mount) => ({
                                      Type: mount.type,
                                      Source: mount.source,
                                      Target: mount.target,
                                      ReadOnly: mount.readOnly,
                                  })),
                              }
                            : {}),
                    },
                    Tty: false,
                    ...(registryAuth ? { registryAuth } : {}),
                })

                const outcome = yield* Effect.gen({ self: this }, function* () {
                    const exit = yield* docker.containers
                        .start(created.id)
                        .pipe(
                            Effect.andThen(docker.containers.wait(created.id)),
                            Effect.map((code) => ({
                                exitCode: code,
                                timedOut: false,
                            })),
                            Effect.timeoutOrElse({
                                duration: step.timeoutMs,
                                orElse: () =>
                                    docker.containers.kill(created.id).pipe(
                                        Effect.ignore,
                                        Effect.as({
                                            exitCode: -1,
                                            timedOut: true,
                                        })
                                    ),
                            })
                        )

                    // Read the output BEFORE the container is removed, for a success
                    // too: the run ledger is the only place the operator can see it.
                    const captured = yield* this.captureLogs(
                        docker.logs.read(created.id, {
                            stdout: true,
                            stderr: true,
                            tail: 500,
                        })
                    )

                    const error =
                        exit.exitCode === 0
                            ? null
                            : exit.timedOut
                              ? `step '${step.name}' attempt ${String(attempt)} exceeded its ${String(
                                    step.timeoutMs / 1000
                                )}s timeout and was killed`
                              : (() => {
                                    const tail =
                                        captured.text.slice(-MAX_ERROR_CHARS)
                                    const prefix = `step '${step.name}' attempt ${String(attempt)} exited with code ${String(exit.exitCode)}`
                                    return tail.trim().length === 0
                                        ? prefix
                                        : `${prefix}: ${tail.trim()}`
                                })()

                    return {
                        ...exit,
                        containerId: created.id,
                        error,
                        captured,
                    }
                }).pipe(
                    // Removing it here cannot hide the output: the logs are read above. It
                    // runs on a timeout interruption too, so no job container outlives its run.
                    Effect.ensuring(
                        docker.containers.remove(created.id).pipe(Effect.ignore)
                    )
                )

                return outcome
            }).pipe(
                // A create/start failure settles the attempt; there is no container whose
                // output could be read, so the ledger gets exactly one system line.
                Effect.catch((error) => {
                    const message = messageOf(error)
                    return Effect.succeed({
                        exitCode: -1,
                        timedOut: false,
                        containerId: null,
                        error: message,
                        captured: {
                            ...EMPTY_CAPTURE,
                            note: `the attempt could not start: ${message.slice(0, 300)}`,
                        },
                    })
                })
            )
        }

        /**
         * Waits for the one-shot service's task to settle. Bounded by the caller's
         * step timeout, not by a poll count: a big image may take a while to pull
         * and the timeout is what the schedule promised. The cadence is a native
         * `Schedule.spaced` feeding a `Stream`, so there is no hand-rolled timer.
         */
        private awaitSwarmTask(
            docker: DockerEngineShape,
            serviceId: string
        ): Effect.Effect<SwarmTaskOutcome> {
            const polls = Stream.concat(
                Stream.succeed(undefined),
                Stream.fromSchedule(
                    Schedule.spaced(
                        Duration.millis(SWARM_SCHEDULE_POLL_INTERVAL_MS)
                    )
                )
            )
            return polls.pipe(
                Stream.mapEffect(() =>
                    docker.swarmServices
                        .listTasks(serviceId)
                        .pipe(Effect.orElseSucceed(() => []))
                ),
                Stream.map(readSwarmTaskOutcome),
                Stream.filter(
                    (outcome): outcome is SwarmTaskOutcome => outcome !== null
                ),
                Stream.runHead,
                Effect.map(Option.getOrNull),
                Effect.map(
                    (outcome) =>
                        outcome ?? {
                            timedOut: false,
                            exitCode: -1,
                            containerId: null,
                            err: 'the task list ended before a terminal task',
                        }
                )
            )
        }

        /**
         * Swarm path: each step is a one-shot service on the cluster.
         *
         * The credential comes from the same seam a deployment uses, forwarded as
         * `X-Registry-Auth` so a node that never built the image can still pull it.
         * The service is removed in an `ensuring`, so a timeout, a rejected task or
         * a failed create never leaves a service behind.
         */
        private runSwarmAttempt(
            plan: ScheduleContainerPlan,
            step: ScheduleStepPlan,
            stepIndex: number,
            attempt: number
        ): Effect.Effect<
            AttemptOutcome,
            never,
            DockerEngine | RegistryCredentials | RegistryCredentialsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const credentials = yield* RegistryCredentials

                const registryAuth = yield* credentials
                    .authForImage(step.image)
                    .pipe(
                        Effect.catch((error) =>
                            Effect.fail(
                                error instanceof Error
                                    ? error
                                    : new Error(String(error))
                            )
                        )
                    )

                const serviceName = scheduleSwarmServiceName(
                    plan,
                    stepIndex,
                    attempt
                )
                const timeoutOutcome: SwarmTaskOutcome = {
                    timedOut: true,
                    exitCode: -1,
                    containerId: null,
                    err: null,
                }

                return yield* Effect.gen({ self: this }, function* () {
                    const serviceSpec = buildScheduleSwarmServiceSpec(
                        plan,
                        step,
                        stepIndex,
                        attempt
                    )
                    const created = yield* docker.swarmServices.create(
                        serviceSpec,
                        registryAuth ?? undefined
                    )
                    const serviceId = created.ID
                    if (serviceId === undefined) {
                        return yield* Effect.fail(
                            new Error(
                                `Swarm service ${serviceName} was created without an ID`
                            )
                        )
                    }

                    const settled = yield* this.awaitSwarmTask(
                        docker,
                        serviceId
                    ).pipe(
                        Effect.timeoutOrElse({
                            duration: step.timeoutMs,
                            orElse: () => Effect.succeed(timeoutOutcome),
                        })
                    )

                    // The one-shot service still exists at this point: read the
                    // aggregated task output BEFORE the `ensuring` removes it.
                    const captured = yield* this.captureLogs(
                        docker.swarmServices.logs(serviceName, {
                            stdout: true,
                            stderr: true,
                            tail: 500,
                        })
                    )

                    let error: string | null = null
                    if (settled.exitCode !== 0) {
                        if (settled.timedOut) {
                            error = `step '${step.name}' attempt ${String(attempt)} exceeded its ${String(
                                step.timeoutMs / 1000
                            )}s timeout and was removed`
                        } else {
                            const tail = captured.text
                                .slice(-MAX_ERROR_CHARS)
                                .trim()
                            const prefix = `step '${step.name}' attempt ${String(attempt)} exited with code ${String(settled.exitCode)}`
                            const reason = settled.err?.trim() ?? ''
                            error =
                                tail.length > 0
                                    ? `${prefix}: ${tail}`
                                    : reason.length > 0
                                      ? `${prefix}: ${reason}`
                                      : prefix
                        }
                    }

                    return {
                        exitCode: settled.exitCode,
                        timedOut: settled.timedOut,
                        containerId: settled.containerId ?? serviceId,
                        error,
                        captured,
                    }
                }).pipe(
                    // Removing by NAME (not id) is deliberate: when `create` itself
                    // fails, the engine may still have made the service before an
                    // inspect failed, and the name is the only handle left.
                    Effect.ensuring(
                        docker.swarmServices
                            .remove(serviceName)
                            .pipe(Effect.ignore)
                    )
                )
            }).pipe(
                Effect.catch((error) => {
                    const message = messageOf(error)
                    return Effect.succeed({
                        exitCode: -1,
                        timedOut: false,
                        containerId: null,
                        error: message,
                        captured: {
                            ...EMPTY_CAPTURE,
                            note: `the attempt could not start: ${message.slice(0, 300)}`,
                        },
                    })
                })
            )
        }

        /** Runs one step attempt on the engine this plan was built for. */
        private runAttempt(
            plan: ScheduleContainerPlan,
            step: ScheduleStepPlan,
            stepIndex: number,
            attempt: number
        ): Effect.Effect<
            AttemptOutcome,
            never,
            DockerEngine | RegistryCredentials | RegistryCredentialsRequirements
        > {
            return plan.swarm
                ? this.runSwarmAttempt(plan, step, stepIndex, attempt)
                : this.runLocalAttempt(plan, step, stepIndex, attempt)
        }

        execute(
            plan: ScheduleExecutionPlan
        ): ReturnType<ScheduleExecutorShape['execute']> {
            if (plan.provider === 'kubernetes' || plan.provider === 'nomad') {
                const startedAt = Date.now()
                const reason =
                    plan.provider === 'kubernetes'
                        ? 'kubernetes schedule executor is not available: batch/v1 Job execution over the Kubernetes API client is not wired in this runtime; use placement provider docker or run the job manually'
                        : 'nomad schedule executor is not available: batch job submission and allocation log capture are not wired in this runtime; use placement provider docker or run the job manually'
                const steps: ScheduleStepSummary[] = plan.jobs.map(
                    (job: { readonly name: string }) => ({
                        name: job.name,
                        status: 'failed' as const,
                        exitCode: null,
                        containerId: null,
                        error: reason,
                        attempts: 0,
                        startedAt: new Date(startedAt).toISOString(),
                        finishedAt: new Date(startedAt).toISOString(),
                        durationMs: 0,
                    })
                )
                return Effect.succeed({
                    exitCode: -1,
                    containerId: null,
                    error: reason,
                    timedOut: false,
                    attempts: 0,
                    durationMs: Date.now() - startedAt,
                    steps,
                    logExcerpt: null,
                })
            }

            const containerPlan = plan
            return Effect.gen({ self: this }, function* () {
                const startedAt = Date.now()
                const repository = yield* ServiceScheduleRepository
                const runId =
                    containerPlan.labels['deployer.schedule_run_id'] ?? null
                const budget: RunLogBudget = { bytes: 0, excerpt: '' }
                // Shared with the TTL branch below: a run cut short still reports every
                // step it got to, so the operator sees where it stopped.
                const steps: ScheduleStepSummary[] = []
                const ttlExpired: ScheduleExecutionResult = {
                    exitCode: null,
                    containerId: null,
                    error: `the run exceeded its ${String(
                        containerPlan.ttlMs / 1000
                    )}s TTL and was stopped`,
                    timedOut: true,
                    attempts: 0,
                    durationMs: containerPlan.ttlMs,
                    steps,
                    logExcerpt: null,
                }

                return yield* Effect.gen({ self: this }, function* () {
                    let failed = false
                    let totalAttempts = 0
                    let last: AttemptOutcome | null = null
                    let lastStepName: string | null = null

                    for (const [index, step] of containerPlan.steps.entries()) {
                        const stepStartedAt = new Date()
                        if (failed) {
                            yield* this.ledgerSkippedStep(
                                repository,
                                runId,
                                step.name,
                                'a previous step failed'
                            )
                            steps.push({
                                name: step.name,
                                status: 'skipped',
                                exitCode: null,
                                containerId: null,
                                error: 'a previous step failed',
                                attempts: 0,
                                startedAt: stepStartedAt.toISOString(),
                                finishedAt: stepStartedAt.toISOString(),
                                durationMs: 0,
                            })
                            continue
                        }

                        // Push the tentative record BEFORE starting: if the run's TTL
                        // interrupts this step, this is the entry that survives.
                        steps.push({
                            name: step.name,
                            status: 'failed',
                            exitCode: null,
                            containerId: null,
                            error: 'interrupted by the run TTL',
                            attempts: 0,
                            startedAt: stepStartedAt.toISOString(),
                            finishedAt: stepStartedAt.toISOString(),
                            durationMs: 0,
                        })

                        let stepAttempts = 0
                        let outcome: AttemptOutcome | null = null
                        for (
                            let attempt = 1;
                            attempt <= containerPlan.attempts;
                            attempt += 1
                        ) {
                            stepAttempts = attempt
                            totalAttempts += 1

                            // The attempt row exists BEFORE the container does, so a
                            // crash mid-start leaves a `running` attempt to explain.
                            const attemptId =
                                runId === null
                                    ? null
                                    : yield* repository
                                          .startAttempt({
                                              runId,
                                              stepName: step.name,
                                              attempt,
                                              startedAt: new Date(),
                                          })
                                          .pipe(
                                              Effect.map(
                                                  (started) => started.id
                                              ),
                                              Effect.orElseSucceed(() => null)
                                          )

                            outcome = yield* this.runAttempt(
                                containerPlan,
                                step,
                                index,
                                attempt
                            )

                            if (attemptId !== null) {
                                yield* repository
                                    .finishAttempt(attemptId, {
                                        status: outcome.timedOut
                                            ? 'timeout'
                                            : outcome.exitCode === 0
                                              ? 'success'
                                              : 'failed',
                                        exitCode: outcome.exitCode,
                                        containerId: outcome.containerId,
                                        error: outcome.error,
                                        finishedAt: new Date(),
                                    })
                                    .pipe(Effect.ignore)
                            }
                            if (runId !== null) {
                                yield* this.appendCaptured(
                                    repository,
                                    runId,
                                    step.name,
                                    attempt,
                                    outcome.captured,
                                    budget
                                )
                            }

                            if (outcome.exitCode === 0) break
                            if (attempt < containerPlan.attempts) {
                                const delayMs = scheduleRetryDelayMs(
                                    containerPlan.retryBackoffSeconds,
                                    attempt
                                )
                                if (delayMs > 0) {
                                    yield* Effect.sleep(
                                        Duration.millis(delayMs)
                                    )
                                }
                            }
                        }

                        const finishedAt = new Date()
                        steps[steps.length - 1] = {
                            name: step.name,
                            status:
                                outcome?.exitCode === 0 ? 'success' : 'failed',
                            exitCode: outcome?.exitCode ?? null,
                            containerId: outcome?.containerId ?? null,
                            error: outcome?.error ?? null,
                            attempts: stepAttempts,
                            startedAt: stepStartedAt.toISOString(),
                            finishedAt: finishedAt.toISOString(),
                            durationMs:
                                finishedAt.getTime() - stepStartedAt.getTime(),
                        }
                        last = outcome
                        lastStepName = step.name
                        if (outcome?.exitCode !== 0) failed = true
                    }

                    return {
                        exitCode: failed ? (last?.exitCode ?? -1) : 0,
                        containerId: last?.containerId ?? null,
                        error: failed
                            ? (last?.error ??
                              `step '${lastStepName ?? 'unknown'}' failed`)
                            : null,
                        timedOut: last?.timedOut ?? false,
                        attempts: totalAttempts,
                        durationMs: Date.now() - startedAt,
                        steps,
                        logExcerpt:
                            budget.excerpt.trim().length === 0
                                ? null
                                : budget.excerpt.slice(-MAX_LOG_EXCERPT_CHARS),
                    }
                }).pipe(
                    // The TTL bounds every step together: an interrupted attempt is
                    // removed by its own `runAttempt` cleanup, so no container outlives it.
                    Effect.timeoutOrElse({
                        duration: containerPlan.ttlMs,
                        orElse: () =>
                            Effect.succeed({
                                ...ttlExpired,
                                durationMs: Date.now() - startedAt,
                                steps,
                                logExcerpt:
                                    budget.excerpt.trim().length === 0
                                        ? null
                                        : budget.excerpt.slice(
                                              -MAX_LOG_EXCERPT_CHARS
                                          ),
                            }),
                    })
                )
            })
        }
    }
}
