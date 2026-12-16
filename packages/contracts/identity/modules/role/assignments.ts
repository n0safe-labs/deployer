import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    roleAssignmentSchema,
    roleEffectiveSchema,
    roleGrantConditionKindSchema,
    roleScopeSchema,
} from './schema'

const assignmentOps = standard.zod(roleAssignmentSchema, 'roleAssignment')
const effectiveOps = standard.zod(roleEffectiveSchema, 'roleEffective')

const assignmentScopeShape = {
    scope: roleScopeSchema,
    /** Required for project/environment/node; null (or omitted) for global. */
    scopeId: z.string().min(1).max(128).nullable().default(null),
}

/**
 * Every live assignment, optionally narrowed by subject, role or scope.
 *
 * `role:read` guards it: the answer says who holds what, which the role catalogue already
 * discloses but a user dossier should not.
 */
export const roleAssignmentsListContract = assignmentOps
    .list()
    .path('/role-assignments')
    .input((b) =>
        b.query(
            z.object({
                subjectId: z.string().min(1).max(128).optional(),
                roleId: z.uuid().optional(),
                scope: roleScopeSchema.optional(),
                scopeId: z.string().min(1).max(128).optional(),
            })
        )
    )
    .output(z.object({ data: z.array(roleAssignmentSchema) }))
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Assign a custom role to a subject at a scope (`role:assign`).
 *
 * A project/environment assignment additionally requires project manage access; a node
 * assignment requires `node:operate`. The service replaces the subject's existing grant of the
 * same role, which is what makes "reassignment" one action rather than two.
 *
 * ── THE EXTRA KNOBS ARE WHY C01 EXISTS ─────────────────────────────────────
 * `effect: 'deny'` writes an explicit refusal, but only when it says why (`reason` is
 * required by the service) and may not outlive a year. `expiresAt` bounds any grant in
 * time. A typed `condition` is stored both as the grant's JSONB condition (the existing
 * CHECK requires one for a deny) and as its typed sibling row. Role grants only: a
 * direct permission grant has no `roleId`, which the persisted assignment API keeps
 * out of scope.
 */
export const roleAssignmentCreateContract = assignmentOps
    .create()
    .path('/role-assignments')
    .input((b) =>
        b.body(
            z.object({
                subjectType: z.enum(['user', 'organization']).default('user'),
                subjectId: z.string().min(1).max(128),
                roleId: z.uuid(),
                ...assignmentScopeShape,
                effect: z.enum(['allow', 'deny']).default('allow'),
                expiresAt: z.iso.datetime().nullable().default(null),
                condition: z
                    .object({
                        kind: roleGrantConditionKindSchema,
                        params: z.record(z.string(), z.unknown()).default({}),
                    })
                    .nullable()
                    .default(null),
                reason: z.string().trim().max(280).nullable().default(null),
            })
        )
    )
    .output(roleAssignmentSchema)
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Revoke an assignment (`role:assign`). */
export const roleAssignmentDeleteContract = assignmentOps
    .delete()
    .path('/role-assignments/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ revoked: z.literal(true) }))
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The effective-permission preview for one subject at one scope (`role:read`).
 *
 * `permissions` is built-in ∪ custom, with the scope intersection and denies applied — the same
 * merge the policy uses, so the preview cannot disagree with the gate.
 */
export const roleEffectiveContract = effectiveOps
    .list()
    .path('/role-effective')
    .input((b) =>
        b.query(
            z.object({
                subjectId: z.string().min(1).max(128),
                scope: roleScopeSchema,
                scopeId: z.string().min(1).max(128).nullable().optional(),
            })
        )
    )
    .output(roleEffectiveSchema)
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
