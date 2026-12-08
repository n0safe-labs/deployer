import { Context, Duration, Effect, Option, Schedule, Stream } from 'effect'

import type { DockerodeTaskSummary } from '@deployer/contracts-entities'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import type { ScheduleStepResult } from '@deployer/nest-schema/global/runtime/schedule'

import {
    RegistryCredentials,
    type RegistryCredentialsRequirements,
} from '../../runners/registry-credentials.service'

import {
    buildScheduleSwarmServiceSpec,
    scheduleSwarmServiceName,
    SWARM_SCHEDULE_POLL_INTERVAL_MS,
} from './schedule-executor.swarm-spec'

import type {
    ScheduleContainerPlan,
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
        plan: ScheduleContainerPlan
    ) => Effect.Effect<
        ScheduleExecutionResult,
        never,
        DockerEngine | RegistryCredentials | RegistryCredentialsRequirements
    >
}

/** A job's output tail is enough to explain a failure; the log line is not a log store. */
const MAX_ERROR_CHARS = 2048

type AttemptOutcome = {
    readonly exitCode: number
    readonly timedOut: boolean
    readonly containerId: string | null
    readonly error: string | null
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
            return Effect.gen(function* () {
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

                const outcome = yield* Effect.gen(function* () {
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

                    const error =
                        exit.exitCode === 0
                            ? null
                            : exit.timedOut
                              ? `step '${step.name}' attempt ${String(attempt)} exceeded its ${String(
                                    step.timeoutMs / 1000
                                )}s timeout and was killed`
                              : yield* docker.logs
                                    .read(created.id, {
                                        stdout: true,
                                        stderr: true,
                                        tail: 200,
                                    })
                                    .pipe(
                                        Effect.orElseSucceed(() => ''),
                                        Effect.map((logs) => {
                                            const tail =
                                                logs.slice(-MAX_ERROR_CHARS)
                                            const prefix = `step '${step.name}' attempt ${String(attempt)} exited with code ${String(exit.exitCode)}`
                                            return tail.trim().length === 0
                                                ? prefix
                                                : `${prefix}: ${tail.trim()}`
                                        })
                                    )

                    return { ...exit, containerId: created.id, error }
                }).pipe(
                    // Removing it here cannot hide the output: the logs are read above. It
                    // runs on a timeout interruption too, so no job container outlives its run.
                    Effect.ensuring(
                        docker.containers.remove(created.id).pipe(Effect.ignore)
                    )
                )

                return outcome
            }).pipe(
                // Removing it here cannot hide the output: the logs are read above.
                Effect.catch((error) =>
                    Effect.succeed({
                        exitCode: -1,
                        timedOut: false,
                        containerId: null,
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    })
                )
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

                    let error: string | null = null
                    if (settled.exitCode !== 0) {
                        if (settled.timedOut) {
                            error = `step '${step.name}' attempt ${String(attempt)} exceeded its ${String(
                                step.timeoutMs / 1000
                            )}s timeout and was removed`
                        } else {
                            const logs = yield* docker.swarmServices.logs(
                                serviceId,
                                { stdout: true, stderr: true, tail: 200 }
                            )
                            const tail = logs.slice(-MAX_ERROR_CHARS).trim()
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
                Effect.catch((error) =>
                    Effect.succeed({
                        exitCode: -1,
                        timedOut: false,
                        containerId: null,
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    })
                )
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
            plan: ScheduleContainerPlan
        ): ReturnType<ScheduleExecutorShape['execute']> {
            return Effect.gen({ self: this }, function* () {
                const startedAt = Date.now()
                // Shared with the TTL branch below: a run cut short still reports every
                // step it got to, so the operator sees where it stopped.
                const steps: ScheduleStepSummary[] = []
                const ttlExpired: ScheduleExecutionResult = {
                    exitCode: null,
                    containerId: null,
                    error: `the run exceeded its ${String(
                        plan.ttlMs / 1000
                    )}s TTL and was stopped`,
                    timedOut: true,
                    attempts: 0,
                    durationMs: plan.ttlMs,
                    steps,
                }

                return yield* Effect.gen({ self: this }, function* () {
                    let failed = false
                    let totalAttempts = 0
                    let last: AttemptOutcome | null = null
                    let lastStepName: string | null = null

                    for (const [index, step] of plan.steps.entries()) {
                        const stepStartedAt = new Date()
                        if (failed) {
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
                            attempt <= plan.attempts;
                            attempt += 1
                        ) {
                            stepAttempts = attempt
                            totalAttempts += 1
                            outcome = yield* this.runAttempt(
                                plan,
                                step,
                                index,
                                attempt
                            )
                            if (outcome.exitCode === 0) break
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
                    }
                }).pipe(
                    // The TTL bounds every step together: an interrupted attempt is
                    // removed by its own `runAttempt` cleanup, so no container outlives it.
                    Effect.timeoutOrElse({
                        duration: plan.ttlMs,
                        orElse: () =>
                            Effect.succeed({
                                ...ttlExpired,
                                durationMs: Date.now() - startedAt,
                                steps,
                            }),
                    })
                )
            })
        }
    }
}
