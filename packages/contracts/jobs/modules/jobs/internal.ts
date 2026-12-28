import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    jobQueueCancelInputSchema,
    jobQueueCancelOutputSchema,
    jobQueueClaimInputSchema,
    jobQueueClaimOutputSchema,
    jobQueueCompleteInputSchema,
    jobQueueCompleteOutputSchema,
    jobQueueDeadLetterListInputSchema,
    jobQueueDeadLetterListOutputSchema,
    jobQueueDeadLetterReplayInputSchema,
    jobQueueDeadLetterReplayOutputSchema,
    jobQueueEnqueueInputSchema,
    jobQueueEnqueueOutputSchema,
    jobQueueFailInputSchema,
    jobQueueFailOutputSchema,
    jobQueueGetInputSchema,
    jobQueueGetOutputSchema,
    jobQueueHeartbeatInputSchema,
    jobQueueHeartbeatOutputSchema,
    jobQueueListInputSchema,
    jobQueueListOutputSchema,
    jobQueueReapInputSchema,
    jobQueueReapOutputSchema,
    jobQueueScheduleDeleteInputSchema,
    jobQueueScheduleDeleteOutputSchema,
    jobQueueScheduleInputSchema,
    jobQueueScheduleListInputSchema,
    jobQueueScheduleListOutputSchema,
    jobQueueScheduleUpsertOutputSchema,
} from './schemas'

/**
 * Internal job queue contract.
 *
 * Durable queues, dead letters and schedules are jobs-service owned. These
 * procedures require a signed system-actor claim and are never composed into
 * the public BFF router.
 */

const enqueueOps = standard.zod(
    jobQueueEnqueueOutputSchema,
    'jobsInternalEnqueue'
)
const claimOps = standard.zod(jobQueueClaimOutputSchema, 'jobsInternalClaim')
const heartbeatOps = standard.zod(
    jobQueueHeartbeatOutputSchema,
    'jobsInternalHeartbeat'
)
const completeOps = standard.zod(
    jobQueueCompleteOutputSchema,
    'jobsInternalComplete'
)
const failOps = standard.zod(jobQueueFailOutputSchema, 'jobsInternalFail')
const cancelOps = standard.zod(jobQueueCancelOutputSchema, 'jobsInternalCancel')
const getOps = standard.zod(jobQueueGetOutputSchema, 'jobsInternalGet')
const listOps = standard.zod(jobQueueListOutputSchema, 'jobsInternalList')
const reapOps = standard.zod(jobQueueReapOutputSchema, 'jobsInternalReap')
const deadLetterListOps = standard.zod(
    jobQueueDeadLetterListOutputSchema,
    'jobsInternalDeadLettersList'
)
// `standard.zod` requires an object entity shape; the procedure overrides the
// output with the nullable schema below.
const deadLetterReplayOps = standard.zod(
    jobQueueDeadLetterReplayOutputSchema.unwrap(),
    'jobsInternalDeadLettersReplay'
)
const scheduleUpsertOps = standard.zod(
    jobQueueScheduleUpsertOutputSchema,
    'jobsInternalSchedulesUpsert'
)
const scheduleListOps = standard.zod(
    jobQueueScheduleListOutputSchema,
    'jobsInternalSchedulesList'
)
const scheduleDeleteOps = standard.zod(
    jobQueueScheduleDeleteOutputSchema,
    'jobsInternalSchedulesDelete'
)

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const jobsInternalContract = oc
    .meta(openapi({ tags: ['Jobs (internal)'], prefix: '/internal/jobs' }))
    .router({
        enqueue: enqueueOps
            .create()
            .path('/enqueue')
            .input((b) => b.body(jobQueueEnqueueInputSchema))
            .output(jobQueueEnqueueOutputSchema)
            .errors(errors)
            .build(),
        claim: claimOps
            .create()
            .path('/claim')
            .input((b) => b.body(jobQueueClaimInputSchema))
            .output(jobQueueClaimOutputSchema)
            .errors(errors)
            .build(),
        heartbeat: heartbeatOps
            .create()
            .path('/heartbeat')
            .input((b) => b.body(jobQueueHeartbeatInputSchema))
            .output(jobQueueHeartbeatOutputSchema)
            .errors(errors)
            .build(),
        complete: completeOps
            .create()
            .path('/complete')
            .input((b) => b.body(jobQueueCompleteInputSchema))
            .output(jobQueueCompleteOutputSchema)
            .errors(errors)
            .build(),
        fail: failOps
            .create()
            .path('/fail')
            .input((b) => b.body(jobQueueFailInputSchema))
            .output(jobQueueFailOutputSchema)
            .errors(errors)
            .build(),
        cancel: cancelOps
            .create()
            .path('/cancel')
            .input((b) => b.body(jobQueueCancelInputSchema))
            .output(jobQueueCancelOutputSchema)
            .errors(errors)
            .build(),
        get: getOps
            .create()
            .path('/get')
            .input((b) => b.body(jobQueueGetInputSchema))
            .output(jobQueueGetOutputSchema)
            .errors(errors)
            .build(),
        list: listOps
            .create()
            .path('/list')
            .input((b) => b.body(jobQueueListInputSchema))
            .output(jobQueueListOutputSchema)
            .errors(errors)
            .build(),
        reap: reapOps
            .create()
            .path('/reap')
            .input((b) => b.body(jobQueueReapInputSchema))
            .output(jobQueueReapOutputSchema)
            .errors(errors)
            .build(),
        deadLetters: oc.router({
            list: deadLetterListOps
                .create()
                .path('/dead-letters/list')
                .input((b) => b.body(jobQueueDeadLetterListInputSchema))
                .output(jobQueueDeadLetterListOutputSchema)
                .errors(errors)
                .build(),
            replay: deadLetterReplayOps
                .create()
                .path('/dead-letters/replay')
                .input((b) => b.body(jobQueueDeadLetterReplayInputSchema))
                .output(jobQueueDeadLetterReplayOutputSchema)
                .errors(errors)
                .build(),
        }),
        schedules: oc.router({
            upsert: scheduleUpsertOps
                .create()
                .path('/schedules/upsert')
                .input((b) => b.body(jobQueueScheduleInputSchema))
                .output(jobQueueScheduleUpsertOutputSchema)
                .errors(errors)
                .build(),
            list: scheduleListOps
                .create()
                .path('/schedules/list')
                .input((b) => b.body(jobQueueScheduleListInputSchema))
                .output(jobQueueScheduleListOutputSchema)
                .errors(errors)
                .build(),
            delete: scheduleDeleteOps
                .create()
                .path('/schedules/delete')
                .input((b) => b.body(jobQueueScheduleDeleteInputSchema))
                .output(jobQueueScheduleDeleteOutputSchema)
                .errors(errors)
                .build(),
        }),
    })

export type JobsInternalContract = typeof jobsInternalContract
