import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import { route } from '@deployer/orpc-utils/builder'

/**
 * Scheduled secret rotation, served by the runtime.
 *
 * ── WHAT THIS CONTRACT IS ──────────────────────────────────────────────────
 * A policy says "rotate this credential every N seconds". The scheduler holds a
 * database lease so exactly one replica ticks; the run ledger says what happened
 * and the lease says which credential is current and until when.
 *
 * ── SECRETS ARE NEVER READ HERE ────────────────────────────────────────────
 * No procedure returns a credential except `revealLease`, which is a one-time
 * `superAdmin`/`admin` action: the platform cannot prove the first reveal was
 * not copied, so a second one is refused. Environment variables and managed
 * database passwords are stored by their owners, never in this surface.
 *
 * ── UNSUPPORTED IS A TERMINAL STATE ────────────────────────────────────────
 * A provider credential (or an engine with no rotation path) is recorded as
 * `unsupported` with a reason, and the policy stops being due. It does not retry
 * forever: an operator recreates the policy after rotating at the provider.
 */

export const secretRotationTargetKindSchema = z.enum([
    'environment_variable',
    'managed_database_user',
    'api_key',
    'provider_credential',
])
export type SecretRotationTargetKind = z.output<
    typeof secretRotationTargetKindSchema
>

export const secretRotationPolicyStatusSchema = z.enum([
    'active',
    'paused',
    'unsupported',
])
export type SecretRotationPolicyStatus = z.output<
    typeof secretRotationPolicyStatusSchema
>

export const secretLeaseStatusSchema = z.enum([
    'active',
    'expired',
    'revoked',
    'rotation_failed',
])
export type SecretLeaseStatus = z.output<typeof secretLeaseStatusSchema>

export const secretRotationRunStatusSchema = z.enum([
    'running',
    'succeeded',
    'failed',
    'unsupported',
    'skipped',
])
export type SecretRotationRunStatus = z.output<
    typeof secretRotationRunStatusSchema
>

/** The ids of the target, validated per kind by the service (never a free-form payload). */
export const secretRotationTargetRefSchema = z.record(
    z.string().min(1).max(64),
    z.string().min(1).max(256)
)
export type SecretRotationTargetRef = z.output<
    typeof secretRotationTargetRefSchema
>

export const secretRotationPolicySchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    name: z.string(),
    targetKind: secretRotationTargetKindSchema,
    targetRef: secretRotationTargetRefSchema,
    intervalSeconds: z.number().int().positive(),
    /** 0 = the issued lease lives as long as the interval. */
    leaseTtlSeconds: z.number().int().nonnegative(),
    status: secretRotationPolicyStatusSchema,
    enabled: z.boolean(),
    lastRotatedAt: z.string().nullable(),
    /** Null only for an unsupported policy: nothing is scheduled. */
    nextRotationAt: z.string().nullable(),
    lastOutcome: z.string().nullable(),
    unsupportedReason: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    rowVersion: z.number().int().nonnegative(),
})
export type SecretRotationPolicy = z.output<typeof secretRotationPolicySchema>

export const secretLeaseSchema = z.object({
    id: z.uuid(),
    policyId: z.uuid(),
    organizationId: z.string().nullable(),
    targetKind: secretRotationTargetKindSchema,
    status: secretLeaseStatusSchema,
    issuedAt: z.string(),
    expiresAt: z.string(),
    rotatedAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
    lastError: z.string().nullable(),
    /** True when a one-time credential exists; the material is never part of this view. */
    hasCredential: z.boolean(),
    revealedAt: z.string().nullable(),
    createdAt: z.string(),
})
export type SecretLease = z.output<typeof secretLeaseSchema>

export const secretRotationRunSchema = z.object({
    id: z.uuid(),
    policyId: z.uuid(),
    leaseId: z.uuid().nullable(),
    status: secretRotationRunStatusSchema,
    attempt: z.number().int().positive(),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
    /** A bounded, credential-free sentence. */
    error: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()),
    createdAt: z.string(),
})
export type SecretRotationRun = z.output<typeof secretRotationRunSchema>

export const secretRotationHealthSchema = z.object({
    /**
     * `healthy`: the last tick succeeded recently. `stale`: the lease expired or
     * no tick succeeded within the grace. `never_ran`: no tick has been recorded.
     */
    status: z.enum(['healthy', 'stale', 'never_ran']),
    /** A safe sentence explaining a non-healthy status. */
    reason: z.string().nullable(),
    leaseOwner: z.string().nullable(),
    leaseExpiresAt: z.string().nullable(),
    lastTickAt: z.string().nullable(),
    /** The only freshness proof: a tick that only acquired the lease does not count. */
    lastSuccessAt: z.string().nullable(),
    lastError: z.string().nullable(),
    /** Seconds after `lastSuccessAt` before the scheduler is called stale. */
    graceSeconds: z.number().int().positive(),
    /** Active policies that are due but have not produced a replacement. */
    overduePolicies: z.number().int().nonnegative(),
    /** Policies whose newest lease expired and had no replacement. */
    stalePolicies: z.number().int().nonnegative(),
})
export type SecretRotationHealth = z.output<typeof secretRotationHealthSchema>

export const secretRotationPolicyCreateSchema = z
    .object({
        name: z.string().trim().min(1).max(80),
        targetKind: secretRotationTargetKindSchema,
        targetRef: secretRotationTargetRefSchema,
        /** 60 seconds is the shortest interval the 30-second tick can honour coherently. */
        intervalSeconds: z.number().int().min(60).max(31_536_000),
        leaseTtlSeconds: z.number().int().min(0).max(31_536_000).default(0),
        enabled: z.boolean().default(true),
    })
    .strict()
export type SecretRotationPolicyCreate = z.input<
    typeof secretRotationPolicyCreateSchema
>

export const secretRotationPolicyUpdateSchema = z
    .object({
        name: z.string().trim().min(1).max(80).optional(),
        intervalSeconds: z.number().int().min(60).max(31_536_000).optional(),
        leaseTtlSeconds: z.number().int().min(0).max(31_536_000).optional(),
        enabled: z.boolean().optional(),
        /** Optimistic concurrency: the view's `rowVersion` comes back on every write. */
        rowVersion: z.number().int().nonnegative(),
    })
    .strict()
export type SecretRotationPolicyUpdate = z.input<
    typeof secretRotationPolicyUpdateSchema
>

export const secretRotationRevealSchema = z.object({
    leaseId: z.uuid(),
    /** The credential, shown exactly once. It is never logged. */
    credential: z.string(),
    revealedAt: z.string(),
})
export type SecretRotationReveal = z.output<typeof secretRotationRevealSchema>

const policyOps = standard.zod(
    secretRotationPolicySchema,
    'secretRotationPolicy'
)
const leaseOps = standard.zod(secretLeaseSchema, 'secretLease')
const runOps = standard.zod(secretRotationRunSchema, 'secretRotationRun')

/** GET /secret-rotation/policies */
export const secretRotationListContract = policyOps
    .list()
    .path('/policies')
    .summary('List rotation policies')
    .input((b) =>
        b.query(
            z.object({
                targetKind: secretRotationTargetKindSchema.optional(),
                status: secretRotationPolicyStatusSchema.optional(),
                limit: z.coerce.number().int().min(1).max(200).default(50),
                offset: z.coerce.number().int().min(0).default(0),
            })
        )
    )
    .output(
        z.object({
            data: z.array(secretRotationPolicySchema),
            total: z.number().int().nonnegative(),
        })
    )
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /secret-rotation/policies */
export const secretRotationCreateContract = policyOps
    .create()
    .path('/policies')
    .summary('Create a scheduled rotation policy')
    .input((b) => b.body(secretRotationPolicyCreateSchema))
    .output(secretRotationPolicySchema)
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /secret-rotation/policies/{policyId} */
export const secretRotationGetContract = policyOps
    .read({ idFieldName: 'policyId' })
    .path('/policies/{policyId}')
    .summary('Read one rotation policy')
    .input((b) => b.params(z.object({ policyId: z.uuid() })))
    .output(secretRotationPolicySchema)
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** PATCH /secret-rotation/policies/{policyId} */
export const secretRotationUpdateContract = policyOps
    .update({ idFieldName: 'policyId' })
    .path('/policies/{policyId}')
    .summary('Update a rotation policy (re-arms the next due time)')
    .input((b) =>
        b
            .params(z.object({ policyId: z.uuid() }))
            .body(secretRotationPolicyUpdateSchema)
    )
    .output(secretRotationPolicySchema)
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** DELETE /secret-rotation/policies/{policyId} */
export const secretRotationDeleteContract = policyOps
    .delete({ idFieldName: 'policyId' })
    .path('/policies/{policyId}')
    .summary('Delete a policy and revoke its live lease')
    .input((b) => b.params(z.object({ policyId: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /secret-rotation/policies/{policyId}/rotate-now */
export const secretRotationRotateNowContract = runOps
    .create()
    .path('/policies/{policyId}/rotate-now')
    .summary('Rotate once now, through the same engine the clock uses')
    .input((b) =>
        b.params(z.object({ policyId: z.uuid() })).body(z.object({}).strict())
    )
    .output(secretRotationRunSchema)
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /secret-rotation/policies/{policyId}/runs */
export const secretRotationListRunsContract = runOps
    .list()
    .path('/policies/{policyId}/runs')
    .summary('Read the rotation run ledger')
    .input((b) =>
        b.params(z.object({ policyId: z.uuid() })).query(
            z.object({
                limit: z.coerce.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(z.object({ data: z.array(secretRotationRunSchema) }))
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /secret-rotation/policies/{policyId}/leases */
export const secretRotationListLeasesContract = leaseOps
    .list()
    .path('/policies/{policyId}/leases')
    .summary('Read the leases issued for a policy')
    .input((b) =>
        b.params(z.object({ policyId: z.uuid() })).query(
            z.object({
                limit: z.coerce.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(z.object({ data: z.array(secretLeaseSchema) }))
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /secret-rotation/leases/{leaseId}/reveal — one-time, superAdmin/admin only. */
export const secretRotationRevealContract = leaseOps
    .create()
    .path('/leases/{leaseId}/reveal')
    .summary(
        'Reveal the one-time credential of a lease (refused after the first reveal)'
    )
    .input((b) =>
        b.params(z.object({ leaseId: z.uuid() })).body(z.object({}).strict())
    )
    .output(secretRotationRevealSchema)
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * GET /secret-rotation/health
 *
 * Built with the plain `route` builder: a collection-level health read carries no
 * id, and the standard `read()` operation always contributes one.
 */
export const secretRotationHealthContract = route({
    method: 'GET',
    path: '/health',
    summary: 'Read the scheduler lease and staleness',
})
    .input(z.object({}))
    .output(secretRotationHealthSchema)
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const secretRotationContract = oc
    .meta(
        openapi({
            tags: ['Secret rotation'],
            prefix: '/secret-rotation',
        })
    )
    .router({
        policies: oc.router({
            list: secretRotationListContract,
            create: secretRotationCreateContract,
            get: secretRotationGetContract,
            update: secretRotationUpdateContract,
            delete: secretRotationDeleteContract,
            rotateNow: secretRotationRotateNowContract,
            runs: secretRotationListRunsContract,
            leases: secretRotationListLeasesContract,
        }),
        leases: oc.router({
            reveal: secretRotationRevealContract,
        }),
        health: secretRotationHealthContract,
    })

export type SecretRotationContract = typeof secretRotationContract
