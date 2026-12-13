import z from 'zod/v4'

import { standardDomainErrorContracts } from '@deployer/orpc-utils'
import { route } from '@deployer/orpc-utils/builder'

/**
 * The persisted decision log (`AUTHZ-030`).
 *
 * One row per permission `explain` evaluated. `actorId` is already redacted by the
 * writer — this contract only reads the table back, it never takes a raw subject id.
 * `bounded` is the retention ceiling the writer enforces (5000 rows); the UI shows
 * it so "the log is short" is distinguishable from "the log was pruned".
 */
export const roleDecisionSchema = z.object({
    id: z.number().int().nonnegative(),
    at: z.string(),
    actorKind: z.string(),
    actorId: z.string(),
    actorRole: z.string().nullable(),
    permission: z.string(),
    resource: z.string(),
    action: z.string(),
    scopeKind: z.string(),
    scopeId: z.string().nullable(),
    decision: z.enum(['allow', 'deny']),
    mode: z.enum(['shadow', 'enforce']),
    enforced: z.boolean(),
    wouldStatus: z.number().int(),
    reason: z.string(),
    undeclared: z.boolean(),
    correlationId: z.string().nullable(),
})

export type RoleDecision = z.infer<typeof roleDecisionSchema>

export const roleDecisionPageSchema = z.object({
    items: z.array(roleDecisionSchema),
    bounded: z.number().int().positive(),
})

export type RoleDecisionPage = z.infer<typeof roleDecisionPageSchema>

/** Recent decisions, newest first (`role:read`). */
export const roleDecisionsContract = route({
    method: 'GET',
    path: '/role-decisions',
    summary: 'Read the bounded authorization decision log',
})
    .input((b) =>
        b.query(
            z.object({
                limit: z.coerce.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(roleDecisionPageSchema)
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
