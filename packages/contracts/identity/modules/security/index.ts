import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The organisation's sign-in factor policy (`AUTH-064`).
 *
 * One row, read and written by the identity service. The shape is shared by the dashboard screen and the service so a
 * factor the UI can set is a factor the gate can enforce; an unknown value is refused by the schema rather than stored.
 */
export const mfaPolicyFactorSchema = z.enum(['totp', 'passkey', 'either'])
export type MfaPolicyFactor = z.output<typeof mfaPolicyFactorSchema>

export const mfaPolicySchema = z.object({
    enabled: z.boolean(),
    factor: mfaPolicyFactorSchema,
    /** Platform roles the requirement applies to. Empty means every role. */
    roles: z.array(z.string().min(1).max(32)).max(50),
    /** Projects the requirement is scoped to. Empty means every project. */
    projects: z.array(z.string().min(1)).max(100),
    updatedAt: z.coerce.date().nullable(),
    updatedBy: z.string().nullable(),
})
export type MfaPolicy = z.output<typeof mfaPolicySchema>

export const mfaPolicyUpdateBody = z
    .object({
        enabled: z.boolean(),
        factor: mfaPolicyFactorSchema,
        roles: z.array(z.string().min(1).max(32)).max(50).default([]),
        projects: z.array(z.string().min(1)).max(100).default([]),
    })
    .strict()
export type MfaPolicyUpdateBody = z.input<typeof mfaPolicyUpdateBody>
/** The validated body, defaults applied. What the service receives. */
export type MfaPolicyUpdate = z.output<typeof mfaPolicyUpdateBody>

const mfaPolicyOps = standard.zod(mfaPolicySchema, 'mfaPolicy')

/** The current policy. `settings:read`; a missing row answers the disabled default. */
export const mfaPolicyGetContract = mfaPolicyOps
    .read()
    .path('/security/mfa-policy')
    .input(z.object({}))
    .output(mfaPolicySchema)
    .tags('Security')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Replace the policy. `settings:manage`; the write is audited by the service's caller. */
export const mfaPolicyUpdateContract = mfaPolicyOps
    .create()
    .path('/security/mfa-policy')
    .input((b) => b.body(mfaPolicyUpdateBody))
    .output(mfaPolicySchema)
    .tags('Security')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The security-policy namespace the identity service exposes. */
export const securityContract = oc.router({
    getMfaPolicy: mfaPolicyGetContract,
    updateMfaPolicy: mfaPolicyUpdateContract,
})

export type SecurityContract = typeof securityContract
