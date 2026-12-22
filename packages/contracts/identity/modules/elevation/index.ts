import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { access } from '@deployer/auth/authz/meta'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** The closed lifecycle of a JIT elevation request. */
export const elevationStatusSchema = z.enum([
    'pending',
    'active',
    'revoked',
    'expired',
    'denied',
])

/** The scopes an elevation may target, matching `authz_grants.scope_type`. */
export const elevationScopeTypeSchema = z.enum([
    'platform',
    'project',
    'group',
    'environment',
    'service',
    'node',
    'node_selector',
])

export const elevationSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    requesterId: z.string(),
    actionType: z.string(),
    permissions: z.array(z.string()),
    roleId: z.string().nullable(),
    scopeType: elevationScopeTypeSchema,
    scopeId: z.string().nullable(),
    reason: z.string(),
    breakGlass: z.boolean(),
    status: elevationStatusSchema,
    approvalRequestId: z.string().nullable(),
    grantId: z.string().nullable(),
    stepUpProofId: z.string().nullable(),
    actionHash: z.string(),
    resourceHash: z.string(),
    ttlSec: z.number().int(),
    expiresAt: z.coerce.date(),
    activatedAt: z.coerce.date().nullable(),
    revokedAt: z.coerce.date().nullable(),
    revokedBy: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type Elevation = z.infer<typeof elevationSchema>

export const elevationGrantSchema = z.object({
    id: z.uuid(),
    subjectType: z.string(),
    subjectId: z.string(),
    roleId: z.string().nullable(),
    permissions: z.array(z.string()).nullable(),
    effect: z.enum(['allow', 'deny']),
    scopeType: elevationScopeTypeSchema,
    scopeId: z.string().nullable(),
    source: z.literal('elevation'),
    grantedBy: z.string().nullable(),
    dedupeKey: z.string().nullable(),
    notBefore: z.coerce.date().nullable(),
    expiresAt: z.coerce.date().nullable(),
    revokedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
})

export type ElevationGrant = z.infer<typeof elevationGrantSchema>

const elevationOps = standard.zod(elevationSchema, 'elevation')

const requestBodySchema = z.object({
    permissions: z.array(z.string().trim().min(1)).max(100).default([]),
    roleId: z.uuid().nullable().optional(),
    scopeType: elevationScopeTypeSchema,
    scopeId: z.string().trim().min(1).max(256).nullable().optional(),
    reason: z.string().trim().min(10).max(500),
    ttlSec: z.coerce.number().int().min(60).max(3600).default(900),
    breakGlass: z.boolean().default(false),
})

const idParamsSchema = z.object({ id: z.uuid() })

/**
 * Request a time-boxed elevation of permissions or a role at one scope.
 *
 * The service derives the organization from the trusted tenant context and
 * binds an action-based approval (`access.elevation.grant` or
 * `access.break_glass`). Any signed-in account may ask.
 */
export const elevationRequestContract = elevationOps
    .create()
    .path('/authz/elevations')
    .input((b) => b.body(requestBodySchema))
    .output(elevationSchema)
    .tags('Elevations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            self: true,
            reason: 'any signed-in account may request an elevation scoped to itself and its active organization',
        })
    )
    .build()

/** The caller's own elevations (or all in the active tenant with `approval:approve`). */
export const elevationListContract = elevationOps
    .list()
    .path('/authz/elevations')
    .input((b) =>
        b.query(
            z.object({
                status: elevationStatusSchema.optional(),
                limit: z.coerce.number().int().min(1).max(100).default(50),
            })
        )
    )
    .output(z.object({ data: z.array(elevationSchema) }))
    .tags('Elevations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            self: true,
            reason: 'the list is scoped to the caller or tenant approvers by the service',
        })
    )
    .build()

/** One elevation in the active tenant; another caller's record is refused. */
export const elevationGetContract = elevationOps
    .read()
    .path('/authz/elevations/{id}')
    .input((b) => b.params(idParamsSchema))
    .output(elevationSchema)
    .tags('Elevations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            self: true,
            reason: 'the service allows the requester or a tenant approver to read one elevation',
        })
    )
    .build()

/**
 * Activate an approved elevation: requester only, fresh passkey step-up and
 * the exact action-bound approval. Inserts the expiring `authz_grants` row and
 * mints the signed node grant token.
 */
export const elevationActivateContract = elevationOps
    .create()
    .path('/authz/elevations/{id}/activate')
    .input((b) => b.params(idParamsSchema).body(z.object({})))
    .output(
        z.object({
            elevation: elevationSchema,
            grant: elevationGrantSchema,
            token: z.string().min(1),
        })
    )
    .tags('Elevations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            self: true,
            reason: 'only the requester activates their own elevation, with approvals and step-up checked in the service',
        })
    )
    .build()

/** Revoke a pending/active elevation: requester or an approver (`approval:approve`). */
export const elevationRevokeContract = elevationOps
    .create()
    .path('/authz/elevations/{id}/revoke')
    .input((b) => b.params(idParamsSchema).body(z.object({})))
    .output(elevationSchema)
    .tags('Elevations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            self: true,
            reason: 'the requester or an approver may cut off an elevation; the service enforces which',
        })
    )
    .build()

/** The elevation namespace identity serves (and the BFF delegates to). */
export const elevationContract = oc.router({
    request: elevationRequestContract,
    list: elevationListContract,
    get: elevationGetContract,
    activate: elevationActivateContract,
    revoke: elevationRevokeContract,
})

export type ElevationContract = typeof elevationContract
