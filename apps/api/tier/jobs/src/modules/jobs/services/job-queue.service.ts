import { nextRunAt } from '@deployer/capabilities'
import { Context, Effect } from 'effect'

import type {
    JobQueueCancelInput,
    JobQueueCancelOutput,
    JobQueueClaimInput,
    JobQueueClaimOutput,
    JobQueueCompleteInput,
    JobQueueCompleteOutput,
    JobQueueDeadLetterListInput,
    JobQueueDeadLetterListOutput,
    JobQueueDeadLetterReplayInput,
    JobQueueDeadLetterReplayOutput,
    JobQueueEnqueueInput,
    JobQueueEnqueueOutput,
    JobQueueFailInput,
    JobQueueFailOutput,
    JobQueueGetInput,
    JobQueueGetOutput,
    JobQueueHeartbeatInput,
    JobQueueHeartbeatOutput,
    JobQueueListInput,
    JobQueueListOutput,
    JobQueueReapInput,
    JobQueueReapOutput,
    JobQueueScheduleDeleteInput,
    JobQueueScheduleDeleteOutput,
    JobQueueScheduleInput,
    JobQueueScheduleListInput,
    JobQueueScheduleListOutput,
    JobQueueScheduleUpsertOutput,
} from '@deployer/jobs-contracts'
import type {
    BackgroundDatabasePort,
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { InvalidScheduleFailure } from '../jobs.errors'
import { toScheduleSpec } from '../job-queue.policy'
import { JobQueueRepository } from '../repositories/job-queue.repository'

type RequestRequirements = JobQueueRepository | DatabasePort
type BackgroundRequirements = JobQueueRepository | BackgroundDatabasePort

export type JobQueueServiceShape = {
    readonly enqueue: (
        input: JobQueueEnqueueInput
    ) => Effect.Effect<
        JobQueueEnqueueOutput,
        StorageFailure,
        RequestRequirements
    >
    readonly claim: (
        input: JobQueueClaimInput
    ) => Effect.Effect<JobQueueClaimOutput, StorageFailure, RequestRequirements>
    readonly heartbeat: (
        input: JobQueueHeartbeatInput
    ) => Effect.Effect<
        JobQueueHeartbeatOutput,
        StorageFailure,
        RequestRequirements
    >
    readonly complete: (
        input: JobQueueCompleteInput
    ) => Effect.Effect<
        JobQueueCompleteOutput,
        StorageFailure,
        RequestRequirements
    >
    readonly fail: (
        input: JobQueueFailInput
    ) => Effect.Effect<JobQueueFailOutput, StorageFailure, RequestRequirements>
    readonly cancel: (
        input: JobQueueCancelInput
    ) => Effect.Effect<
        JobQueueCancelOutput,
        StorageFailure,
        RequestRequirements
    >
    readonly get: (
        input: JobQueueGetInput
    ) => Effect.Effect<JobQueueGetOutput, StorageFailure, RequestRequirements>
    readonly list: (
        input: JobQueueListInput
    ) => Effect.Effect<JobQueueListOutput, StorageFailure, RequestRequirements>
    readonly reap: (
        input: JobQueueReapInput
    ) => Effect.Effect<
        JobQueueReapOutput,
        StorageFailure,
        BackgroundRequirements
    >
    readonly deadLettersList: (
        input: JobQueueDeadLetterListInput
    ) => Effect.Effect<
        JobQueueDeadLetterListOutput,
        StorageFailure,
        RequestRequirements
    >
    readonly deadLettersReplay: (
        input: JobQueueDeadLetterReplayInput
    ) => Effect.Effect<
        JobQueueDeadLetterReplayOutput,
        StorageFailure,
        RequestRequirements
    >
    readonly schedulesUpsert: (
        input: JobQueueScheduleInput
    ) => Effect.Effect<
        JobQueueScheduleUpsertOutput,
        StorageFailure | InvalidScheduleFailure,
        RequestRequirements
    >
    readonly schedulesList: (
        input: JobQueueScheduleListInput
    ) => Effect.Effect<
        JobQueueScheduleListOutput,
        StorageFailure,
        RequestRequirements
    >
    readonly schedulesDelete: (
        input: JobQueueScheduleDeleteInput
    ) => Effect.Effect<
        JobQueueScheduleDeleteOutput,
        StorageFailure,
        RequestRequirements
    >
}

/**
 * The durable job queue's domain service. Validates schedule specs before the
 * repository persists them; every other operation forwards to the queue store.
 */
export class JobQueueService extends Context.Service<
    JobQueueService,
    JobQueueServiceShape
>()('jobs/JobQueueService') {
    static readonly live = class JobQueueServiceImpl implements JobQueueServiceShape {
        enqueue(
            input: JobQueueEnqueueInput
        ): ReturnType<JobQueueServiceShape['enqueue']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.enqueue(input)
            })
        }

        claim(
            input: JobQueueClaimInput
        ): ReturnType<JobQueueServiceShape['claim']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.claim(input)
            })
        }

        heartbeat(
            input: JobQueueHeartbeatInput
        ): ReturnType<JobQueueServiceShape['heartbeat']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.heartbeat(input)
            })
        }

        complete(
            input: JobQueueCompleteInput
        ): ReturnType<JobQueueServiceShape['complete']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.complete(input)
            })
        }

        fail(
            input: JobQueueFailInput
        ): ReturnType<JobQueueServiceShape['fail']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.fail(input)
            })
        }

        cancel(
            input: JobQueueCancelInput
        ): ReturnType<JobQueueServiceShape['cancel']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.cancel(input)
            })
        }

        get(input: JobQueueGetInput): ReturnType<JobQueueServiceShape['get']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.get(input)
            })
        }

        list(
            input: JobQueueListInput
        ): ReturnType<JobQueueServiceShape['list']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.list(input)
            })
        }

        reap(
            input: JobQueueReapInput
        ): ReturnType<JobQueueServiceShape['reap']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.reapExpiredLeases(input)
            })
        }

        deadLettersList(
            input: JobQueueDeadLetterListInput
        ): ReturnType<JobQueueServiceShape['deadLettersList']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.listDeadLetters(input)
            })
        }

        deadLettersReplay(
            input: JobQueueDeadLetterReplayInput
        ): ReturnType<JobQueueServiceShape['deadLettersReplay']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.replayDeadLetter(input)
            })
        }

        schedulesUpsert(
            input: JobQueueScheduleInput
        ): ReturnType<JobQueueServiceShape['schedulesUpsert']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                const spec = toScheduleSpec(
                    input.schedule.kind,
                    input.schedule.expression,
                    input.schedule.timezone
                )
                const result = nextRunAt(spec, new Date())
                if (!result.ok) {
                    return yield* Effect.fail(
                        new InvalidScheduleFailure({ reason: result.reason })
                    )
                }
                return yield* repository.upsertSchedule(input, result.at)
            })
        }

        schedulesList(
            input: JobQueueScheduleListInput
        ): ReturnType<JobQueueServiceShape['schedulesList']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.listSchedules(input)
            })
        }

        schedulesDelete(
            input: JobQueueScheduleDeleteInput
        ): ReturnType<JobQueueServiceShape['schedulesDelete']> {
            return Effect.gen(function* () {
                const repository = yield* JobQueueRepository
                return yield* repository.deleteSchedule(input)
            })
        }
    }
}
