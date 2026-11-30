import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * SERVICE SCHEDULES — the console's view of a service's scheduled workloads.
 *
 * The runtime owns the rules (cron/interval validation, overlap, the swarm refusal, the runs).
 * This contract is the screen shape the browser binds: the service is in the path because the
 * screen is a service's tab, and `trigger` is deliberately absent — it is the signed system-actor
 * door, not something a browser session may call.
 *
 * Every exported symbol is prefixed `serviceSchedule` because `index.ts` re-exports every module.
 */

export const serviceScheduleKindSchema = z.enum(['cron', 'interval'])
export type ServiceScheduleKind = z.output<typeof serviceScheduleKindSchema>

export const serviceScheduleOverlapSchema = z.enum([
    'skip',
    'allow',
    'replace',
])
export type ServiceScheduleOverlap = z.output<
    typeof serviceScheduleOverlapSchema
>

export const serviceScheduleRunStatusSchema = z.enum([
    'queued',
    'running',
    'success',
    'failed',
    'skipped',
])
export type ServiceScheduleRunStatus = z.output<
    typeof serviceScheduleRunStatusSchema
>

export const serviceScheduleRunTriggerSchema = z.enum([
    'clock',
    'manual',
    'webhook',
])
export type ServiceScheduleRunTrigger = z.output<
    typeof serviceScheduleRunTriggerSchema
>

export const serviceScheduleStepStatusSchema = z.enum([
    'success',
    'failed',
    'skipped',
])

/** One ordered step of a multi-step schedule. */
export const serviceScheduleStepSchema = z
    .object({
        name: z
            .string()
            .min(1)
            .max(64)
            .regex(
                /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/,
                'letters, digits, - and _, starting with a letter or digit'
            ),
        image: z
            .string()
            .trim()
            .min(1)
            .max(500)
            .regex(
                /^(?:[a-z0-9]+(?:[._-][a-z0-9]+)*(?::\d+)?\/)?[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/i,
                'not a valid container image reference'
            )
            .nullable()
            .optional(),
        /** Omitted runs the image's own entrypoint. */
        command: z.string().max(1024).nullable().optional(),
        env: z
            .record(
                z
                    .string()
                    .min(1)
                    .max(128)
                    .regex(
                        /^[A-Za-z_][A-Za-z0-9_]*$/,
                        'not a valid environment variable name'
                    ),
                z.string().max(8192)
            )
            .nullable()
            .optional(),
        timeoutSeconds: z
            .number()
            .int()
            .min(1)
            .max(86_400)
            .nullable()
            .optional(),
    })
    .strict()
export type ServiceScheduleStep = z.output<typeof serviceScheduleStepSchema>

export const MAX_SERVICE_SCHEDULE_STEPS = 16

export const serviceScheduleStepsSchema = z
    .array(serviceScheduleStepSchema)
    .min(1)
    .max(MAX_SERVICE_SCHEDULE_STEPS)
    .superRefine((steps, ctx) => {
        const seen = new Set<string>()
        for (const [index, step] of steps.entries()) {
            if (seen.has(step.name)) {
                ctx.addIssue({
                    code: 'custom',
                    path: [index, 'name'],
                    message: `step name '${step.name}' is used more than once`,
                })
            }
            seen.add(step.name)
        }
    })

export const serviceScheduleSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid(),
    name: z.string(),
    enabled: z.boolean(),
    kind: serviceScheduleKindSchema,
    expression: z.string(),
    timezone: z.string(),
    overlap: serviceScheduleOverlapSchema,
    /** Null when the schedule is defined by `steps` instead of one command. */
    command: z.string().nullable(),
    /** Ordered steps; null/empty means the single `command` is the whole schedule. */
    steps: z.array(serviceScheduleStepSchema).nullable(),
    retries: z.number().int().min(0),
    timeoutSeconds: z.number().int().positive(),
    ttlSeconds: z.number().int().positive(),
    rowVersion: z.number().int().min(0),
    /** Why this schedule cannot run on this node right now; null when it can. */
    refusal: z.string().nullable(),
    /** The next occurrence, computed server-side; null when the expression cannot be read. */
    nextRunAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type ServiceSchedule = z.output<typeof serviceScheduleSchema>

export const serviceScheduleStepResultSchema = z.object({
    name: z.string(),
    status: serviceScheduleStepStatusSchema,
    exitCode: z.number().int().nullable(),
    containerId: z.string().nullable(),
    error: z.string().nullable(),
    attempts: z.number().int().min(0),
    startedAt: z.string(),
    finishedAt: z.string(),
    durationMs: z.number().int().min(0),
})
export type ServiceScheduleStepResult = z.output<
    typeof serviceScheduleStepResultSchema
>

export const serviceScheduleRunSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid(),
    status: serviceScheduleRunStatusSchema,
    trigger: serviceScheduleRunTriggerSchema,
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    exitCode: z.number().int().nullable(),
    containerId: z.string().nullable(),
    error: z.string().nullable(),
    /** Per-step outcomes in execution order; null for single-command runs. */
    stepResults: z.array(serviceScheduleStepResultSchema).nullable(),
    createdAt: z.string(),
})
export type ServiceScheduleRun = z.output<typeof serviceScheduleRunSchema>

/** A row of the service's schedule list: the schedule plus the one run worth showing inline. */
export const serviceScheduleListRowSchema = serviceScheduleSchema.extend({
    lastRun: serviceScheduleRunSchema.nullable(),
})
export type ServiceScheduleListRow = z.output<
    typeof serviceScheduleListRowSchema
>

export const serviceScheduleCreateInputSchema = z
    .object({
        name: z
            .string()
            .min(1)
            .max(64)
            .regex(
                /^[a-z0-9][a-z0-9_-]*$/,
                'lowercase letters, digits, - and _, starting with a letter or digit'
            ),
        enabled: z.boolean().default(true),
        kind: serviceScheduleKindSchema,
        expression: z.string().min(1).max(128),
        timezone: z.string().min(1).max(64).default('UTC'),
        overlap: serviceScheduleOverlapSchema.default('skip'),
        /** The command run inside a one-shot container of the service's image. */
        command: z.string().min(1).max(1024).optional(),
        /** Ordered steps; replaces `command` when present. */
        steps: serviceScheduleStepsSchema.optional(),
        retries: z.number().int().min(0).max(10).default(0),
        timeoutSeconds: z.number().int().min(1).max(86_400).default(600),
        /** The whole run's lifetime, all attempts included. */
        ttlSeconds: z.number().int().min(1).max(604_800).default(3600),
    })
    .superRefine((body, ctx) => {
        if ((body.command === undefined) === (body.steps === undefined)) {
            ctx.addIssue({
                code: 'custom',
                path: ['command'],
                message:
                    'provide exactly one of `command` (single step) or `steps` (multi-step)',
            })
        }
    })
export type ServiceScheduleCreateInput = z.output<
    typeof serviceScheduleCreateInputSchema
>

export const serviceScheduleUpdateInputSchema = z
    .object({
        name: z
            .string()
            .min(1)
            .max(64)
            .regex(/^[a-z0-9][a-z0-9_-]*$/)
            .optional(),
        enabled: z.boolean().optional(),
        kind: serviceScheduleKindSchema.optional(),
        expression: z.string().min(1).max(128).optional(),
        timezone: z.string().min(1).max(64).optional(),
        overlap: serviceScheduleOverlapSchema.optional(),
        /** Replaces `steps`; a single-command schedule again. */
        command: z.string().min(1).max(1024).optional(),
        /** Replaces `command`; ordered steps. */
        steps: serviceScheduleStepsSchema.optional(),
        retries: z.number().int().min(0).max(10).optional(),
        timeoutSeconds: z.number().int().min(1).max(86_400).optional(),
        ttlSeconds: z.number().int().min(1).max(604_800).optional(),
        /** Optimistic concurrency: an edit made against a stale read is refused. */
        expectedRowVersion: z.number().int().min(0),
    })
    .strict()
    .superRefine((body, ctx) => {
        if (body.command !== undefined && body.steps !== undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['steps'],
                message: 'provide `command` or `steps`, not both',
            })
        }
    })
export type ServiceScheduleUpdateInput = z.output<
    typeof serviceScheduleUpdateInputSchema
>

const scheduleOps = standard.zod(serviceScheduleSchema, 'serviceSchedule')
const listOps = standard.zod(serviceScheduleListRowSchema, 'serviceScheduleList')
const runOps = standard.zod(serviceScheduleRunSchema, 'serviceScheduleRun')

export const serviceScheduleListContract = listOps
    .list()
    .path('/services/{serviceId}/schedules')
    .input((b) => b.params(z.object({ serviceId: z.uuid() })))
    .output(z.object({ items: z.array(serviceScheduleListRowSchema) }))
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceScheduleCreateContract = scheduleOps
    .create()
    .path('/services/{serviceId}/schedules')
    .input((b) =>
        b
            .params(z.object({ serviceId: z.uuid() }))
            .body(serviceScheduleCreateInputSchema)
    )
    .output(serviceScheduleSchema)
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceScheduleUpdateContract = scheduleOps
    .patch()
    .path('/services/{serviceId}/schedules/{scheduleId}')
    .input((b) =>
        b
            .params(
                z.object({
                    serviceId: z.uuid(),
                    scheduleId: z.uuid(),
                })
            )
            .body(serviceScheduleUpdateInputSchema)
    )
    .output(serviceScheduleSchema)
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceScheduleRemoveContract = scheduleOps
    .delete()
    .path('/services/{serviceId}/schedules/{scheduleId}')
    .input((b) =>
        b.params(
            z.object({
                serviceId: z.uuid(),
                scheduleId: z.uuid(),
            })
        )
    )
    .output(z.object({ deleted: z.literal(true) }))
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceScheduleRunsContract = runOps
    .read()
    .path('/services/{serviceId}/schedules/{scheduleId}/runs')
    .input((b) =>
        b
            .params(
                z.object({
                    serviceId: z.uuid(),
                    scheduleId: z.uuid(),
                })
            )
            .query(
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
 * Run the schedule NOW, once. The runtime still applies the overlap policy and records a refused
 * manual run as `skipped`; the screen never bypasses it.
 */
export const serviceScheduleRunNowContract = runOps
    .create()
    .path('/services/{serviceId}/schedules/{scheduleId}/run')
    .input((b) =>
        b
            .params(
                z.object({
                    serviceId: z.uuid(),
                    scheduleId: z.uuid(),
                })
            )
            .body(z.object({}))
    )
    .output(serviceScheduleRunSchema)
    .tags('Schedules')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** `trigger` is intentionally absent: it is the signed system-actor door, not a browser call. */
export const serviceSchedulesContract = oc.router({
    list: serviceScheduleListContract,
    create: serviceScheduleCreateContract,
    update: serviceScheduleUpdateContract,
    remove: serviceScheduleRemoveContract,
    runs: serviceScheduleRunsContract,
    runNow: serviceScheduleRunNowContract,
})

export type ServiceSchedulesContract = typeof serviceSchedulesContract
