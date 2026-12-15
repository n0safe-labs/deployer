import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import { route } from '@deployer/orpc-utils/builder'
import {
    secretLeaseSchema,
    secretLeaseStatusSchema,
    secretRotationHealthSchema,
    secretRotationPolicyCreateSchema,
    secretRotationPolicySchema,
    secretRotationPolicyStatusSchema,
    secretRotationPolicyUpdateSchema,
    secretRotationRevealSchema,
    secretRotationRunSchema,
    secretRotationRunStatusSchema,
    secretRotationTargetKindSchema,
    secretRotationTargetRefSchema,
} from '@deployer/runtime-contracts/modules/secret-rotation'

export {
    secretLeaseSchema,
    secretLeaseStatusSchema,
    secretRotationHealthSchema,
    secretRotationPolicyCreateSchema,
    secretRotationPolicySchema,
    secretRotationPolicyStatusSchema,
    secretRotationPolicyUpdateSchema,
    secretRotationRevealSchema,
    secretRotationRunSchema,
    secretRotationRunStatusSchema,
    secretRotationTargetKindSchema,
    secretRotationTargetRefSchema,
} from '@deployer/runtime-contracts/modules/secret-rotation'
export type {
    SecretLease,
    SecretLeaseStatus,
    SecretRotationHealth,
    SecretRotationPolicy,
    SecretRotationPolicyCreate,
    SecretRotationPolicyStatus,
    SecretRotationPolicyUpdate,
    SecretRotationReveal,
    SecretRotationRun,
    SecretRotationRunStatus,
    SecretRotationTargetKind,
    SecretRotationTargetRef,
} from '@deployer/runtime-contracts/modules/secret-rotation'

/**
 * Scheduled secret rotation — `/security/secret-rotation`.
 *
 * The runtime owns the scheduler lease, the policy rules, the run ledger, the
 * one-time sealed credential and its single reveal. The BFF preserves those
 * shapes and adds the step-up gate before a reveal; the dashboard renders what
 * the runtime reports and never treats unsupported or failed as healthy.
 *
 * Every exported symbol is prefixed `secretRotation…` or is part of the
 * runtime's `secretLease…`/`secretRotation…` vocabulary, because the package
 * barrel re-exports every module with `export *`.
 */

const policyOps = standard.zod(
    secretRotationPolicySchema,
    'secretRotationPolicy'
)
const leaseOps = standard.zod(secretLeaseSchema, 'secretLease')
const runOps = standard.zod(secretRotationRunSchema, 'secretRotationRun')

/** GET /secret-rotation/policies */
export const bffSecretRotationListContract = policyOps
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
export const bffSecretRotationCreateContract = policyOps
    .create()
    .path('/policies')
    .summary('Create a scheduled rotation policy')
    .input((b) => b.body(secretRotationPolicyCreateSchema))
    .output(secretRotationPolicySchema)
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /secret-rotation/policies/{policyId} */
export const bffSecretRotationGetContract = policyOps
    .read({ idFieldName: 'policyId' })
    .path('/policies/{policyId}')
    .summary('Read one rotation policy')
    .input((b) => b.params(z.object({ policyId: z.uuid() })))
    .output(secretRotationPolicySchema)
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** PATCH /secret-rotation/policies/{policyId} */
export const bffSecretRotationUpdateContract = policyOps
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
export const bffSecretRotationDeleteContract = policyOps
    .delete({ idFieldName: 'policyId' })
    .path('/policies/{policyId}')
    .summary('Delete a policy and revoke its live lease')
    .input((b) => b.params(z.object({ policyId: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /secret-rotation/policies/{policyId}/rotate-now */
export const bffSecretRotationRotateNowContract = runOps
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
export const bffSecretRotationListRunsContract = runOps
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
export const bffSecretRotationListLeasesContract = leaseOps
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

/** POST /secret-rotation/leases/{leaseId}/reveal — one-time, admins only. */
export const bffSecretRotationRevealContract = leaseOps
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
 * Built with the plain `route` builder: a collection-level health read carries
 * no id, and the standard `read()` operation always contributes one. The
 * explicit empty-object input accepts the `{}` the OpenAPI codec sends.
 */
export const bffSecretRotationHealthContract = route({
    method: 'GET',
    path: '/health',
    summary: 'Read the scheduler lease and staleness',
})
    .input(z.object({}))
    .output(secretRotationHealthSchema)
    .tags('Secret rotation')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSecretRotationContract = oc
    .meta(
        openapi({
            tags: ['Secret rotation'],
            prefix: '/secret-rotation',
        })
    )
    .router({
        policies: oc.router({
            list: bffSecretRotationListContract,
            create: bffSecretRotationCreateContract,
            get: bffSecretRotationGetContract,
            update: bffSecretRotationUpdateContract,
            delete: bffSecretRotationDeleteContract,
            rotateNow: bffSecretRotationRotateNowContract,
            runs: bffSecretRotationListRunsContract,
            leases: bffSecretRotationListLeasesContract,
        }),
        leases: oc.router({
            reveal: bffSecretRotationRevealContract,
        }),
        health: bffSecretRotationHealthContract,
    })

export type BffSecretRotationContract = typeof bffSecretRotationContract
