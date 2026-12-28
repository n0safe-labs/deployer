import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    serviceScheduleCreateBodySchema,
    serviceScheduleRunDetailSchema,
    serviceScheduleRunLogsSchema,
    serviceScheduleRunSchema,
    serviceScheduleSchema,
    serviceScheduleUpdateBodySchema,
    serviceScheduleValidateInputSchema,
    serviceScheduleValidationSchema,
} from './schemas'

/**
 * Scheduled workloads of a service, served by the runtime itself.
 *
 * ── WHY INTERNAL ───────────────────────────────────────────────────────────
 * A schedule is configuration of a workload the runtime executes, so it lives beside the
 * deployment that owns the image. The BFF composes the screens; it adds no rule here.
 * `runNow` runs the job on the replica that received the call; `trigger` is the peer door
 * a signed system actor uses (the platform's claim IS the signature), not a public hook.
 */

const scheduleOps = standard.zod(serviceScheduleSchema, 'schedule')
const runOps = standard.zod(serviceScheduleRunSchema, 'scheduleRun')

export const scheduleListContract = scheduleOps
    .list()
    .path('/schedules')
    .input((b) => b.query(z.object({ serviceId: z.uuid() })))
    .output(z.object({ data: z.array(serviceScheduleSchema) }))
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const scheduleCreateContract = scheduleOps
    .create()
    .path('/schedules')
    .input((b) => b.body(serviceScheduleCreateBodySchema))
    .output(serviceScheduleSchema)
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const scheduleUpdateContract = scheduleOps
    .patch()
    .path('/schedules/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(serviceScheduleUpdateBodySchema)
    )
    .output(serviceScheduleSchema)
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const scheduleDeleteContract = scheduleOps
    .delete()
    .path('/schedules/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const scheduleListRunsContract = runOps
    .read()
    .path('/schedules/{id}/runs')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).query(
            z.object({
                limit: z.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(z.object({ data: z.array(serviceScheduleRunSchema) }))
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Run the schedule NOW, once, through the same executor the clock uses.
 *
 * A manual run is not an occurrence: it does not move the cron anchor, and it is recorded
 * with `trigger: 'manual'`. Overlap still applies, so a manual run cannot silently double a
 * running job.
 */
export const scheduleRunNowContract = runOps
    .create()
    .path('/schedules/{id}/run')
    .input((b) => b.params(z.object({ id: z.uuid() })).body(z.object({})))
    .output(serviceScheduleRunSchema)
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The system-actor door, for a fleet-side or webhook relay that holds no session. */
export const scheduleTriggerContract = runOps
    .create()
    .path('/schedules/{id}/trigger')
    .input((b) => b.params(z.object({ id: z.uuid() })).body(z.object({})))
    .output(serviceScheduleRunSchema)
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Preview an expression with the ONE parser the clock uses.
 *
 * A screen that wrote its own cron reader would accept what the server refuses; this
 * procedure answers the exact sentence the parser produces, plus the next occurrences.
 */
const validationOps = standard.zod(
    serviceScheduleValidationSchema,
    'scheduleValidation'
)
export const scheduleValidateContract = validationOps
    .create()
    .path('/schedules/validate')
    .input((b) => b.body(serviceScheduleValidateInputSchema))
    .output(serviceScheduleValidationSchema)
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Hold the clock without deleting the configuration. Idempotent: pausing an already
 * paused schedule answers it unchanged instead of bumping the row a second time.
 */
export const schedulePauseContract = scheduleOps
    .create()
    .path('/schedules/{id}/pause')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(z.object({ reason: z.string().max(200).optional() }))
    )
    .output(serviceScheduleSchema)
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const scheduleResumeContract = scheduleOps
    .create()
    .path('/schedules/{id}/resume')
    .input((b) => b.params(z.object({ id: z.uuid() })).body(z.object({})))
    .output(serviceScheduleSchema)
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const runDetailOps = standard.zod(
    serviceScheduleRunDetailSchema,
    'scheduleRunDetail'
)
export const scheduleGetRunContract = runDetailOps
    .read({ idFieldName: 'runId', idSchema: z.uuid() })
    .path('/schedules/{id}/runs/{runId}')
    .input((b) => b.params(z.object({ id: z.uuid(), runId: z.uuid() })))
    .output(serviceScheduleRunDetailSchema)
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const runLogsOps = standard.zod(serviceScheduleRunLogsSchema, 'scheduleRunLogs')
export const scheduleRunLogsContract = runLogsOps
    .read({ idFieldName: 'runId', idSchema: z.uuid() })
    .path('/schedules/{id}/runs/{runId}/logs')
    .input((b) =>
        b.params(z.object({ id: z.uuid(), runId: z.uuid() })).query(
            z.object({
                afterSequence: z.number().int().min(0).optional(),
                limit: z.number().int().min(1).max(500).default(200),
            })
        )
    )
    .output(serviceScheduleRunLogsSchema)
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const scheduleContract = oc
    // Paths below are already absolute (`/schedules`, `/schedules/:id`); a prefix here would
    // produce `/schedules/schedules/...` in the OpenAPI walk.
    .meta(openapi({ tags: ['Schedules'] }))
    .router({
        list: scheduleListContract,
        create: scheduleCreateContract,
        update: scheduleUpdateContract,
        delete: scheduleDeleteContract,
        listRuns: scheduleListRunsContract,
        runNow: scheduleRunNowContract,
        trigger: scheduleTriggerContract,
        validate: scheduleValidateContract,
        pause: schedulePauseContract,
        resume: scheduleResumeContract,
        getRun: scheduleGetRunContract,
        runLogs: scheduleRunLogsContract,
    })

export type ScheduleContract = typeof scheduleContract

export * from './schemas'
export * from './internal'
