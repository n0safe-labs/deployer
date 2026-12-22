import { Clock, Context, Duration, Effect } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'
import { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import {
    DeploymentScheduleRepository,
    type DeploymentScheduleRepositoryRequirements,
    type DueDeploymentSchedule,
} from '../../repositories/deployment-schedule.repository'
import { ScheduleDeploymentDispatchPort } from '../../schedule.ports'
import { ScheduleDeploymentTriggerSource } from '../../schedule-deployment-trigger.source'
import {
    isServiceDraft,
    SERVICE_DRAFT_REASON,
} from '../../../deployment/rules/service-draft.guard'

import {
    deploymentScheduleOf,
    dueDeploymentSchedule,
    slotOf,
    type DeploymentSchedule,
} from '../deployment-schedule/deployment-schedule.plan'
import {
    ServiceScheduleWakeup,
    type ServiceScheduleWakeupShape,
} from '../service-schedule-wakeup.service'

type SchedulerRequirements =
    | DeploymentScheduleRepository
    | DeploymentScheduleRepositoryRequirements
    | ScheduleDeploymentDispatchPort
    | LocalNodeConfig
    | ControlPlaneLeaderService

export type DeploymentScheduleSchedulerShape = {
    /** One decision cycle, with the instant it must wake again. Never fails. */
    readonly runCycle: () => Effect.Effect<
        Date | null,
        never,
        SchedulerRequirements
    >
    /** The clock's life: cycle, then wait for the next occurrence or a doorbell. */
    readonly run: () => Effect.Effect<
        never,
        never,
        SchedulerRequirements | ServiceScheduleWakeup
    >
}

/** The bounded safety wake: a policy persisted after this read must not sleep forever. */
const RECOVERY_DELAY_MS = 30_000

/**
 * Release policies are saved by the project service, which does not ring this clock's
 * doorbell (only workload-schedule mutations do). A bounded re-read is what makes an edited
 * cron take effect without a restart; it is a handful of queries per hour, not a hot loop.
 */
const MAX_WAKE_MS = 5 * 60_000

/**
 * A write that failed after the cycle read a due occurrence comes straight back rather
 * than waiting for the next occurrence: the state row is the durable record, and losing a
 * slot to one transient write failure would be the worse answer.
 */
const RECORD_RETRY_MS = 5_000

/**
 * The duty lease this clock holds. It must NOT share `runtime/service-schedules`: an
 * unrelated supervisor winning that lock would gate one clock and not the other, and this
 * clock winning it would keep the workload scheduler out.
 */
const DEPLOYMENT_SCHEDULE_LEASE = 'runtime/deployment-schedules'

/** The identity recorded on every release this clock starts. */
const SYSTEM_ACTOR = 'schedule:deployment'

const earliest = (a: Date | null, b: Date | null): Date | null => {
    if (a === null) return b
    if (b === null) return a
    return a.getTime() <= b.getTime() ? a : b
}

const boundedReason = (cause: unknown): string => {
    const text = cause instanceof Error ? cause.message : String(cause)
    return text.length <= 500 ? text : `${text.slice(0, 497)}...`
}

/** The service's saved deployment target; never invented. */
const environmentOf = (
    providerConfig: Record<string, unknown> | null
): string | null => {
    if (providerConfig === null) return null
    const environment = providerConfig.environment
    return typeof environment === 'string' && environment.trim() !== ''
        ? environment.trim()
        : null
}

type CandidateOutcome = {
    readonly nextAt: Date | null
    /** A durable write failed; come back sooner than the next occurrence. */
    readonly retry: boolean
}

export class DeploymentScheduleScheduler extends Context.Service<
    DeploymentScheduleScheduler,
    DeploymentScheduleSchedulerShape
>()('runtime/DeploymentScheduleScheduler') {
    static readonly live = class DeploymentScheduleSchedulerImpl implements DeploymentScheduleSchedulerShape {
        /** The pure tick→input mapper; the same source the trigger registry registers. */
        private readonly source = new ScheduleDeploymentTriggerSource()

        private nodeConfigured(): Effect.Effect<
            boolean,
            never,
            LocalNodeConfig
        > {
            return Effect.gen(function* () {
                const node = yield* LocalNodeConfig
                const row = yield* node
                    .find()
                    .pipe(Effect.orElseSucceed(() => null))
                return row?.setupState === 'setup_done'
            })
        }

        private holdsLease(): Effect.Effect<
            boolean,
            never,
            ControlPlaneLeaderService
        > {
            return Effect.gen(function* () {
                const leader = yield* ControlPlaneLeaderService
                if (leader.isLeader(DEPLOYMENT_SCHEDULE_LEASE)) return true
                return yield* leader
                    .tryAcquire(DEPLOYMENT_SCHEDULE_LEASE)
                    .pipe(Effect.orElseSucceed(() => false))
            })
        }

        private releaseLease(): Effect.Effect<
            void,
            never,
            ControlPlaneLeaderService
        > {
            return Effect.gen(function* () {
                const leader = yield* ControlPlaneLeaderService
                yield* leader.release(DEPLOYMENT_SCHEDULE_LEASE)
            })
        }

        private now(): Effect.Effect<Date> {
            return Effect.map(Clock.currentTimeMillis, (ms) => new Date(ms))
        }

        private readCandidates(now: Date): Effect.Effect<
            {
                readonly candidates: DueDeploymentSchedule[]
                readonly failed: boolean
            },
            never,
            | DeploymentScheduleRepository
            | DeploymentScheduleRepositoryRequirements
        > {
            return Effect.gen(function* () {
                const repository = yield* DeploymentScheduleRepository
                return yield* repository.dueSchedules(now).pipe(
                    Effect.map((candidates) => ({
                        candidates,
                        failed: false,
                    })),
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Deployment schedule cycle could not read services: ${String(error)}`
                        ).pipe(Effect.as({ candidates: [], failed: true }))
                    )
                )
            })
        }

        private record(input: {
            readonly candidate: DueDeploymentSchedule
            readonly slot: string
            readonly now: Date
            readonly outcome: 'deployed' | 'skipped' | 'failed'
            readonly reason: string | null
            readonly deploymentId?: string | null
            readonly nextRunAt: Date | null
        }): Effect.Effect<
            boolean,
            never,
            | DeploymentScheduleRepository
            | DeploymentScheduleRepositoryRequirements
        > {
            return Effect.gen(function* () {
                const repository = yield* DeploymentScheduleRepository
                return yield* repository
                    .recordOutcome({
                        serviceId: input.candidate.serviceId,
                        slot: input.slot,
                        ranAt: input.now,
                        outcome: input.outcome,
                        reason: input.reason,
                        deploymentId: input.deploymentId ?? null,
                        nextRunAt: input.nextRunAt,
                    })
                    .pipe(
                        Effect.as(true),
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Deployment schedule state for service ${input.candidate.serviceId} could not be written: ${String(error)}`
                            ).pipe(Effect.as(false))
                        )
                    )
            })
        }

        /** Read-only wake for a replica that does not hold the duty. */
        private nextWake(
            candidate: DueDeploymentSchedule,
            now: Date
        ): Effect.Effect<Date | null> {
            return Effect.sync(() => {
                const schedule = deploymentScheduleOf(candidate.providerConfig)
                if (schedule === null) return null
                return dueDeploymentSchedule({
                    schedule,
                    anchor: candidate.lastRunAt ?? candidate.createdAt,
                    now,
                    lastSlot: candidate.lastSlot,
                }).nextAt
            })
        }

        private apply(
            candidate: DueDeploymentSchedule,
            now: Date
        ): Effect.Effect<
            CandidateOutcome,
            never,
            | DeploymentScheduleRepository
            | DeploymentScheduleRepositoryRequirements
            | ScheduleDeploymentDispatchPort
        > {
            return Effect.gen({ self: this }, function* () {
                const schedule: DeploymentSchedule | null =
                    deploymentScheduleOf(candidate.providerConfig)
                if (schedule === null) {
                    return { nextAt: null, retry: false }
                }

                const decision = dueDeploymentSchedule({
                    schedule,
                    anchor: candidate.lastRunAt ?? candidate.createdAt,
                    now,
                    lastSlot: candidate.lastSlot,
                })

                // Defensive: the repository excludes drafts, but a candidate that
                // raced into draft still never deploys; its due slot is recorded as skipped.
                if (isServiceDraft(candidate.serviceState)) {
                    const slotAt = decision.skippedAt ?? decision.dueAt
                    if (slotAt === null) {
                        return { nextAt: decision.nextAt, retry: false }
                    }
                    const recorded = yield* this.record({
                        candidate,
                        slot: slotOf(slotAt),
                        now,
                        outcome: 'skipped',
                        reason: 'service_draft',
                        nextRunAt: decision.nextAt,
                    })
                    yield* Effect.logInfo(
                        `Deployment schedule for service ${candidate.serviceId} skipped: ${SERVICE_DRAFT_REASON}`
                    )
                    return { nextAt: decision.nextAt, retry: !recorded }
                }

                // A missed slot under `skip` is history: recording it moves the anchor so it
                // is not re-decided on the next wake.
                if (decision.skippedAt !== null) {
                    const recorded = yield* this.record({
                        candidate,
                        slot: slotOf(decision.skippedAt),
                        now,
                        outcome: 'skipped',
                        reason: 'catch_up_skip',
                        nextRunAt: decision.nextAt,
                    })
                    yield* Effect.logInfo(
                        `Deployment schedule for service ${candidate.serviceId} skipped missed slot ${slotOf(decision.skippedAt)} (catch-up policy is skip)`
                    )
                    return {
                        nextAt: decision.nextAt,
                        retry: !recorded,
                    }
                }

                if (decision.dueAt === null) {
                    return { nextAt: decision.nextAt, retry: false }
                }

                const slot = slotOf(decision.dueAt)
                const environment = environmentOf(candidate.providerConfig)
                if (environment === null) {
                    // No saved target means no release. Inventing `production` here would be
                    // the one unrecoverable mistake: a cron would promote something nobody
                    // pointed at this environment.
                    const recorded = yield* this.record({
                        candidate,
                        slot,
                        now,
                        outcome: 'skipped',
                        reason: 'no_environment',
                        nextRunAt: decision.nextAt,
                    })
                    yield* Effect.logInfo(
                        `Deployment schedule for service ${candidate.serviceId} skipped slot ${slot}: no environment is configured`
                    )
                    return { nextAt: decision.nextAt, retry: !recorded }
                }

                const inputs = yield* this.source
                    .toTriggerInput({
                        provider: 'schedule',
                        eventName: 'tick',
                        payload: {
                            serviceId: candidate.serviceId,
                            environment,
                            slot,
                        },
                    })
                    .pipe(Effect.orElseSucceed(() => null))
                const input = inputs?.[0]
                if (input === undefined) {
                    const recorded = yield* this.record({
                        candidate,
                        slot,
                        now,
                        outcome: 'failed',
                        reason: 'invalid_schedule_payload',
                        nextRunAt: decision.nextAt,
                    })
                    return { nextAt: decision.nextAt, retry: !recorded }
                }

                // Consume the slot BEFORE dispatching. If the node dies between the queue write
                // and the "deployed" update, the state says `dispatching` (a failure), not
                // "nothing happened": the next cycle must not queue the same release twice.
                const claimed = yield* this.record({
                    candidate,
                    slot,
                    now,
                    outcome: 'failed',
                    reason: 'dispatching',
                    nextRunAt: decision.nextAt,
                })
                if (!claimed) {
                    return { nextAt: decision.nextAt, retry: true }
                }

                const dispatcher = yield* ScheduleDeploymentDispatchPort
                const result = yield* dispatcher
                    .triggerDeploymentAsSystem(input, SYSTEM_ACTOR)
                    .pipe(
                        Effect.map((deployment) => ({
                            ok: true as const,
                            deployment,
                        })),
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Deployment schedule slot ${slot} for service ${candidate.serviceId} failed to dispatch: ${boundedReason(error)}`
                            ).pipe(Effect.as({ ok: false as const, error }))
                        )
                    )

                if (!result.ok) {
                    const recorded = yield* this.record({
                        candidate,
                        slot,
                        now,
                        outcome: 'failed',
                        reason: boundedReason(result.error),
                        nextRunAt: decision.nextAt,
                    })
                    return { nextAt: decision.nextAt, retry: !recorded }
                }

                const recorded = yield* this.record({
                    candidate,
                    slot,
                    now,
                    outcome: 'deployed',
                    reason: null,
                    deploymentId: result.deployment.id,
                    nextRunAt: decision.nextAt,
                })
                if (recorded) {
                    yield* Effect.logInfo(
                        `Deployment ${result.deployment.id} queued by ${SYSTEM_ACTOR} for service ` +
                            `${candidate.serviceId} at slot ${slot} ` +
                            `(delivery=schedule:${candidate.serviceId}:${slot})`
                    )
                }
                return { nextAt: decision.nextAt, retry: !recorded }
            })
        }

        runCycle(): ReturnType<DeploymentScheduleSchedulerShape['runCycle']> {
            return Effect.gen({ self: this }, function* () {
                const now = yield* this.now()
                // The node gate runs BEFORE the lease, exactly like the workload scheduler:
                // an unconfigured node must not hold a session lock it never uses.
                const nodeConfigured = yield* this.nodeConfigured()
                let leader = false
                if (nodeConfigured) {
                    leader = yield* this.holdsLease()
                } else {
                    yield* this.releaseLease()
                }

                const read = yield* this.readCandidates(now)
                if (read.failed) {
                    return new Date(now.getTime() + RECOVERY_DELAY_MS)
                }

                if (!nodeConfigured) {
                    return new Date(now.getTime() + RECOVERY_DELAY_MS)
                }

                if (!leader) {
                    let wake: Date | null = null
                    for (const candidate of read.candidates) {
                        wake = earliest(
                            wake,
                            yield* this.nextWake(candidate, now)
                        )
                    }
                    return wake ?? new Date(now.getTime() + RECOVERY_DELAY_MS)
                }

                let wake: Date | null = null
                let retry = false
                for (const candidate of read.candidates) {
                    const outcome = yield* this.apply(candidate, now)
                    wake = earliest(wake, outcome.nextAt)
                    if (outcome.retry) retry = true
                }

                if (retry) {
                    return new Date(now.getTime() + RECORD_RETRY_MS)
                }
                return wake ?? new Date(now.getTime() + RECOVERY_DELAY_MS)
            })
        }

        run(): ReturnType<DeploymentScheduleSchedulerShape['run']> {
            return Effect.gen({ self: this }, function* () {
                const wakeup: ServiceScheduleWakeupShape =
                    yield* ServiceScheduleWakeup
                yield* Effect.forever(
                    Effect.gen({ self: this }, function* () {
                        const startedAt = yield* this.now()
                        const next = yield* this.runCycle().pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `Deployment schedule cycle failed; retrying after the bounded recovery delay: ${String(cause)}`
                                ).pipe(
                                    Effect.as(
                                        new Date(
                                            startedAt.getTime() +
                                                RECOVERY_DELAY_MS
                                        )
                                    )
                                )
                            )
                        )
                        const now = yield* this.now()
                        const delayMs =
                            next === null
                                ? RECOVERY_DELAY_MS
                                : Math.min(
                                      MAX_WAKE_MS,
                                      Math.max(
                                          0,
                                          next.getTime() - now.getTime()
                                      )
                                  )
                        yield* Effect.raceFirst(
                            wakeup.await(),
                            Effect.sleep(Duration.millis(delayMs))
                        )
                    })
                )
                return yield* Effect.never
            })
        }
    }
}

export const DEPLOYMENT_SCHEDULE_LOOP = Symbol(
    'runtime:deployment-schedule-loop'
)

/** Fork the release-policy clock with the module and stop it with the application. */
export function startDeploymentScheduleScheduler(host: EffectHostShape) {
    const stop = host.fork(
        'runtime/deployment-schedule-scheduler',
        Effect.gen(function* () {
            const scheduler = yield* DeploymentScheduleScheduler
            yield* scheduler.run()
        })
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
