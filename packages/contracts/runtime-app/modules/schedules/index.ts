import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export const RUNTIME_SCHEDULE_NAME_MAX_LENGTH = 100
export const RUNTIME_SCHEDULE_DESCRIPTION_MAX_LENGTH = 500
export const RUNTIME_SCHEDULE_EXPRESSION_MAX_LENGTH = 128
export const RUNTIME_SCHEDULE_COMMAND_MAX_ARGS = 32
export const RUNTIME_SCHEDULE_RUNS_LIMIT_DEFAULT = 50
export const RUNTIME_SCHEDULE_RUNS_LIMIT_MAX = 100

export const runtimeScheduleKindSchema = z.enum(['cron', 'interval'])
export const runtimeScheduleOverlapSchema = z.enum(['skip', 'allow', 'replace'])
export const runtimeSchedulePlacementSchema = z.enum([
    'docker',
    'kubernetes',
    'nomad',
])
export const runtimeScheduleTriggerSchema = z.enum(['manual', 'schedule'])
export const runtimeScheduleActorTypeSchema = z.enum(['workload', 'scheduler'])
export const runtimeScheduleRunStatusSchema = z.enum([
    'enqueued',
    'succeeded',
    'failed',
    'skipped',
])

export const runtimeScheduleCommandSchema = z
    .array(z.string().trim().min(1).max(512))
    .max(RUNTIME_SCHEDULE_COMMAND_MAX_ARGS)

export const runtimeScheduleSchema = z.object({
    id: z.uuid(),
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    workloadId: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    kind: runtimeScheduleKindSchema,
    expression: z.string(),
    timezone: z.string().nullable(),
    overlap: runtimeScheduleOverlapSchema,
    command: z.array(z.string()),
    placement: runtimeSchedulePlacementSchema,
    enabled: z.boolean(),
    rowVersion: z.number().int().positive(),
    pausedAt: z.iso.datetime().nullable(),
    lastRunAt: z.iso.datetime().nullable(),
    nextRunAt: z.iso.datetime().nullable(),
    runCount: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeSchedule = z.infer<typeof runtimeScheduleSchema>

export const runtimeScheduleCreateInputSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1)
            .max(RUNTIME_SCHEDULE_NAME_MAX_LENGTH)
            .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
        description: z
            .string()
            .trim()
            .max(RUNTIME_SCHEDULE_DESCRIPTION_MAX_LENGTH)
            .optional(),
        kind: runtimeScheduleKindSchema,
        expression: z
            .string()
            .trim()
            .min(1)
            .max(RUNTIME_SCHEDULE_EXPRESSION_MAX_LENGTH),
        timezone: z.string().trim().min(1).max(64).optional(),
        overlap: runtimeScheduleOverlapSchema.default('skip'),
        command: runtimeScheduleCommandSchema.default([]),
        placement: runtimeSchedulePlacementSchema.default('docker'),
    })
    .strict()

export type RuntimeScheduleCreateInput = z.input<
    typeof runtimeScheduleCreateInputSchema
>

export const runtimeScheduleUpdateInputSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1)
            .max(RUNTIME_SCHEDULE_NAME_MAX_LENGTH)
            .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
            .optional(),
        description: z
            .string()
            .trim()
            .max(RUNTIME_SCHEDULE_DESCRIPTION_MAX_LENGTH)
            .nullable()
            .optional(),
        kind: runtimeScheduleKindSchema.optional(),
        expression: z
            .string()
            .trim()
            .min(1)
            .max(RUNTIME_SCHEDULE_EXPRESSION_MAX_LENGTH)
            .optional(),
        timezone: z.string().trim().min(1).max(64).nullable().optional(),
        overlap: runtimeScheduleOverlapSchema.optional(),
        command: runtimeScheduleCommandSchema.optional(),
        placement: runtimeSchedulePlacementSchema.optional(),
        rowVersion: z.number().int().positive().optional(),
    })
    .strict()

export type RuntimeScheduleUpdateInput = z.input<
    typeof runtimeScheduleUpdateInputSchema
>

export const runtimeScheduleActionInputSchema = z
    .object({
        rowVersion: z.number().int().positive().optional(),
    })
    .strict()

export type RuntimeScheduleActionInput = z.input<
    typeof runtimeScheduleActionInputSchema
>

export const runtimeScheduleListSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    schedules: z.array(runtimeScheduleSchema),
    generatedAt: z.iso.datetime(),
})

export type RuntimeScheduleList = z.infer<typeof runtimeScheduleListSchema>

export const runtimeScheduleRunSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid(),
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    trigger: runtimeScheduleTriggerSchema,
    actorType: runtimeScheduleActorTypeSchema,
    actorId: z.string().nullable(),
    status: runtimeScheduleRunStatusSchema,
    jobId: z.uuid().nullable(),
    scheduledFor: z.iso.datetime().nullable(),
    startedAt: z.iso.datetime().nullable(),
    finishedAt: z.iso.datetime().nullable(),
    error: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeScheduleRun = z.infer<typeof runtimeScheduleRunSchema>

export const runtimeScheduleRunsListQuerySchema = z.object({
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(RUNTIME_SCHEDULE_RUNS_LIMIT_MAX)
        .default(RUNTIME_SCHEDULE_RUNS_LIMIT_DEFAULT),
    cursor: z.string().max(256).optional(),
})

export const runtimeScheduleRunsListSchema = z.object({
    scheduleId: z.uuid(),
    runs: z.array(runtimeScheduleRunSchema),
    nextCursor: z.string().nullable(),
    truncated: z.boolean(),
    generatedAt: z.iso.datetime(),
})

export type RuntimeScheduleRunsList = z.infer<
    typeof runtimeScheduleRunsListSchema
>

export const runtimeScheduleIdParamsSchema = z.object({
    scheduleId: z.uuid(),
})

export const runtimeScheduleRunParamsSchema = z.object({
    scheduleId: z.uuid(),
    runId: z.uuid(),
})

export const runtimeSchedulesListContract = standard
    .zod(runtimeScheduleListSchema, 'runtimeScheduleList')
    .list()
    .path('/v1/schedules')
    .input((b) => b.query(z.object({})))
    .output(runtimeScheduleListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeScheduleListContract = runtimeSchedulesListContract

export const runtimeScheduleGetContract = standard
    .zod(runtimeScheduleSchema, 'runtimeSchedule')
    .list()
    .path('/v1/schedules/{scheduleId}')
    .input((b) => b.params(runtimeScheduleIdParamsSchema))
    .output(runtimeScheduleSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeScheduleCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/schedules',
})
    .input((b) => b.body(runtimeScheduleCreateInputSchema))
    .output(runtimeScheduleSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeScheduleUpdateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/schedules/{scheduleId}/update',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeScheduleIdParamsSchema)
            .body(runtimeScheduleUpdateInputSchema)
    )
    .output(runtimeScheduleSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeScheduleDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/v1/schedules/{scheduleId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeScheduleIdParamsSchema))
    .output(runtimeScheduleSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSchedulePauseContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/schedules/{scheduleId}/pause',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeScheduleIdParamsSchema)
            .body(runtimeScheduleActionInputSchema)
    )
    .output(runtimeScheduleSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeScheduleResumeContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/schedules/{scheduleId}/resume',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeScheduleIdParamsSchema)
            .body(runtimeScheduleActionInputSchema)
    )
    .output(runtimeScheduleSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeScheduleRunNowContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/schedules/{scheduleId}/run-now',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeScheduleIdParamsSchema)
            .body(runtimeScheduleActionInputSchema)
    )
    .output(runtimeScheduleRunSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeScheduleRunsContract = standard
    .zod(runtimeScheduleRunsListSchema, 'runtimeScheduleRunsList')
    .list()
    .path('/v1/schedules/{scheduleId}/runs')
    .input((b) =>
        b
            .params(runtimeScheduleIdParamsSchema)
            .query(runtimeScheduleRunsListQuerySchema)
    )
    .output(runtimeScheduleRunsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeScheduleRunGetContract = standard
    .zod(runtimeScheduleRunSchema, 'runtimeScheduleRun')
    .list()
    .path('/v1/schedules/{scheduleId}/runs/{runId}')
    .input((b) => b.params(runtimeScheduleRunParamsSchema))
    .output(runtimeScheduleRunSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSchedulesContract = oc.router({
    list: runtimeSchedulesListContract,
    get: runtimeScheduleGetContract,
    create: runtimeScheduleCreateContract,
    update: runtimeScheduleUpdateContract,
    delete: runtimeScheduleDeleteContract,
    pause: runtimeSchedulePauseContract,
    resume: runtimeScheduleResumeContract,
    runNow: runtimeScheduleRunNowContract,
    runs: runtimeScheduleRunsContract,
    getRun: runtimeScheduleRunGetContract,
})

export type RuntimeSchedulesContract = typeof runtimeSchedulesContract
