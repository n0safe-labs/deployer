import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import { route } from '@deployer/orpc-utils/builder'

/** One recorded auth audit event, as the admin viewer reads it. */
export const authAuditEventRowSchema = z.object({
    id: z.number().int(),
    action: z.string(),
    actorId: z.string().nullable(),
    targetId: z.string().nullable(),
    /** `success` unless the producer recorded a refusal. */
    result: z.enum(['success', 'refused']),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()),
    correlationId: z.string().nullable(),
    requestId: z.string().nullable(),
    traceparent: z.string().nullable(),
    createdAt: z.coerce.date(),
})

export type AuthAuditEventRow = z.infer<typeof authAuditEventRowSchema>

export const auditGroupSchema = z.enum([
    'sign-in',
    'created',
    'changed',
    'removed',
    'other',
])
export const auditResourceSchema = z.enum([
    'people',
    'roles',
    'invitations',
    'keys',
    'sessions',
    'other',
])
export const auditOutcomeSchema = z.enum(['success', 'refused'])

/** The filters the audit surfaces share; every field is optional and the server owns the defaults. */
export const auditFiltersSchema = z
    .object({
        action: z.string().optional(),
        actorId: z.string().optional(),
        targetId: z.string().optional(),
        group: auditGroupSchema.optional(),
        resource: auditResourceSchema.optional(),
        outcome: auditOutcomeSchema.optional(),
        from: z.iso.datetime().optional(),
        to: z.iso.datetime().optional(),
        correlationId: z.string().trim().max(200).optional(),
        requestId: z.string().trim().max(200).optional(),
        traceparent: z.string().trim().max(200).optional(),
        /** Cursor: return rows strictly older than this id (the viewer's "load more"). */
        beforeId: z.coerce.number().int().positive().optional(),
    })
    .superRefine((value, context) => {
        if (
            value.from !== undefined &&
            value.to !== undefined &&
            new Date(value.to).getTime() < new Date(value.from).getTime()
        ) {
            context.addIssue({
                code: 'custom',
                message: 'to must be on or after from',
                path: ['to'],
            })
        }
    })

export type AuditFilters = z.infer<typeof auditFiltersSchema>

const auditOps = standard.zod(authAuditEventRowSchema, 'auditEvent')

/** The page the viewer renders: a bounded slice plus whether older rows exist. */
const auditPageSchema = z.object({
    data: z.array(authAuditEventRowSchema),
    meta: z.object({ limit: z.number().int(), hasMore: z.boolean() }),
})

/**
 * The audit log, newest first.
 *
 * `audit:read` guards it: the rows are what an operator needs after an incident, and they name actors and targets.
 */
export const auditListContract = auditOps
    .list()
    .path('/audit')
    .input((b) =>
        b.query(
            auditFiltersSchema.extend({
                limit: z.coerce.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(auditPageSchema)
    .tags('Audit')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The same rows as CSV, capped by the service; `truncated` says more rows remained. */
export const auditExportContract = auditOps
    .list()
    .path('/audit/export')
    .input((b) =>
        b.query(
            auditFiltersSchema.extend({
                limit: z.coerce.number().int().min(1).max(5000).default(1000),
            })
        )
    )
    .output(
        z.object({
            csv: z.string(),
            rows: z.number().int(),
            truncated: z.boolean(),
        })
    )
    .tags('Audit')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** One auth-audit enforcement ledger row, as identity records it. */
const authAuditRetentionRunSchema = z.object({
    id: z.number().int(),
    scope: z.literal('auth_audit'),
    trigger: z.enum(['scheduled', 'manual', 'dry_run']),
    status: z.enum(['succeeded', 'failed', 'partial', 'degraded']),
    cutoff: z.iso.datetime().nullable(),
    eligible: z.number().int().nonnegative().nullable(),
    deleted: z.number().int().nonnegative().nullable(),
    blockedByHold: z.number().int().nonnegative().nullable(),
    checkpointId: z.number().int().positive().nullable(),
    error: z.string().nullable(),
    notChecked: z.array(z.string()),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
})

/** Run the auth-audit retention window now; a dry run counts without deleting. */
export const auditRetentionEnforceContract = route({
    method: 'POST',
    path: '/audit/retention/enforce',
    summary: 'Run auth audit retention enforcement now',
})
    .input(z.object({ dryRun: z.boolean().optional() }))
    .output(z.object({ run: authAuditRetentionRunSchema }))
    .tags('Audit')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The audit namespace the BFF delegates to `identity`. */
export const auditContract = oc.router({
    list: auditListContract,
    export: auditExportContract,
    retentionEnforce: auditRetentionEnforceContract,
})

export type AuditContract = typeof auditContract
