import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    listDateRangeSchema,
    listLimitSchema,
    listMetaSchema,
    listOffsetSchema,
    listQueryTextSchema,
    listSortDirectionSchema,
} from '@deployer/contracts-common/list-query.schema'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** One recorded auth audit event, as the admin viewer reads it. */
export const authAuditEventRowSchema = z.object({
    id: z.number().int(),
    action: z.string(),
    actorId: z.string().nullable(),
    targetId: z.string().nullable(),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()),
    createdAt: z.coerce.date(),
})

export type AuthAuditEventRow = z.infer<typeof authAuditEventRowSchema>

/**
 * The filters the audit surfaces share; every field is optional and the server
 * owns the defaults. `q` matches the action and the actor; `from`/`to` bound the
 * window the operator is auditing.
 */
export const auditFiltersSchema = z
    .object({
        q: listQueryTextSchema,
        action: z.string().optional(),
        actorId: z.string().optional(),
        targetId: z.string().optional(),
    })
    .extend(listDateRangeSchema.shape)

/** The page the viewer asks for: offset paging, so `meta.total` is a real count. */
export const auditListQuerySchema = auditFiltersSchema.extend({
    sortBy: z.enum(['createdAt', 'action']).default('createdAt'),
    sortDirection: listSortDirectionSchema.default('desc'),
    limit: listLimitSchema,
    offset: listOffsetSchema,
})

const auditOps = standard.zod(authAuditEventRowSchema, 'auditEvent')

/** The page the viewer renders: a bounded slice plus the server's count. */
const auditPageSchema = z.object({
    data: z.array(authAuditEventRowSchema),
    meta: listMetaSchema,
})

/**
 * The audit log, newest first.
 *
 * `audit:read` guards it: the rows are what an operator needs after an incident, and they name actors and targets.
 */
export const auditListContract = auditOps
    .list()
    .path('/audit')
    .input((b) => b.query(auditListQuerySchema))
    .output(auditPageSchema)
    .tags('Audit')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The same rows as CSV, bounded at 5000 with a `truncated` flag so a capped export never looks complete. */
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

/** The audit namespace the BFF delegates to `identity`. */
export const auditContract = oc.router({
    list: auditListContract,
    export: auditExportContract,
})

export type AuditContract = typeof auditContract
