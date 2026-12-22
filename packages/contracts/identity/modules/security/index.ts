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

/** Path params for per-organization policy routes; the id is opaque but bounded. */
export const organizationMfaPolicyParamsSchema = z.object({
    organizationId: z.string().min(1).max(128),
})
export type OrganizationMfaPolicyParams = z.output<
    typeof organizationMfaPolicyParamsSchema
>

/**
 * One organization's view of the MFA policy: the raw platform row (or null when
 * absent), the organization override (or null) and the merged policy actually
 * enforced. Absent rows stay null rather than being fabricated.
 */
export const organizationMfaPolicyViewSchema = z.object({
    organizationId: z.string().min(1),
    platform: mfaPolicySchema.nullable(),
    organization: mfaPolicySchema.nullable(),
    effective: mfaPolicySchema,
})
export type OrganizationMfaPolicyView = z.output<
    typeof organizationMfaPolicyViewSchema
>

const organizationMfaPolicyOps = standard.zod(
    organizationMfaPolicyViewSchema,
    'organizationMfaPolicy'
)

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

/** One organization's policy view (platform + override + effective). */
export const organizationMfaPolicyGetContract = organizationMfaPolicyOps
    .read()
    .path('/security/organizations/{organizationId}/mfa-policy')
    .input((b) => b.params(organizationMfaPolicyParamsSchema))
    .output(organizationMfaPolicyViewSchema)
    .tags('Security')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Replace the organization override. A weakening write is refused, never stored. */
export const organizationMfaPolicyUpdateContract = organizationMfaPolicyOps
    .create()
    .path('/security/organizations/{organizationId}/mfa-policy')
    .input((b) =>
        b.params(organizationMfaPolicyParamsSchema).body(mfaPolicyUpdateBody)
    )
    .output(organizationMfaPolicyViewSchema)
    .tags('Security')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Remove the organization override so the platform floor applies again. */
export const organizationMfaPolicyClearContract = organizationMfaPolicyOps
    .delete()
    .path('/security/organizations/{organizationId}/mfa-policy')
    .input((b) => b.params(organizationMfaPolicyParamsSchema))
    .output(organizationMfaPolicyViewSchema)
    .tags('Security')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Account recovery: whether a mail transport exists, and the public
 * forgot/reset flow backed by the persisted verification table and email
 * outbox. The request answer is deliberately account-agnostic; it reports the
 * transport state, never whether the address belongs to an account.
 */
export const passwordRecoveryStatusSchema = z.object({
    mailTransport: z.enum(['configured', 'unavailable']),
    reason: z.string().nullable(),
    emailChangeAvailable: z.boolean(),
})
export type PasswordRecoveryStatus = z.output<
    typeof passwordRecoveryStatusSchema
>

export const passwordResetRequestSchema = z.object({
    email: z.email(),
})
export type PasswordResetRequest = z.output<typeof passwordResetRequestSchema>

export const passwordResetRequestResultSchema = z.object({
    accepted: z.literal(true),
    delivery: z.enum(['sent', 'queued', 'unavailable']),
    reason: z.string().nullable(),
    /** Action the person can take when no transport can deliver the link. */
    manualPath: z.string().nullable(),
})
export type PasswordResetRequestResult = z.output<
    typeof passwordResetRequestResultSchema
>

export const passwordResetConfirmSchema = z.object({
    token: z.string().min(16).max(512),
    newPassword: z.string().min(8).max(128),
})
export type PasswordResetConfirm = z.output<typeof passwordResetConfirmSchema>

const recoveryStatusOps = standard.zod(
    passwordRecoveryStatusSchema,
    'passwordRecoveryStatus'
)
const passwordResetRequestOps = standard.zod(
    passwordResetRequestResultSchema,
    'passwordResetRequest'
)
const passwordResetConfirmOps = standard.zod(
    z.object({ reset: z.literal(true) }),
    'passwordResetConfirm'
)

export const passwordRecoveryStatusContract = recoveryStatusOps
    .read()
    .path('/security/password-recovery/status')
    .input(z.object({}))
    .output(passwordRecoveryStatusSchema)
    .tags('Security')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const requestPasswordResetContract = passwordResetRequestOps
    .create()
    .path('/security/password-recovery/request')
    .input((b) => b.body(passwordResetRequestSchema))
    .output(passwordResetRequestResultSchema)
    .tags('Security')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const confirmPasswordResetContract = passwordResetConfirmOps
    .create()
    .path('/security/password-recovery/reset')
    .input((b) => b.body(passwordResetConfirmSchema))
    .output(z.object({ reset: z.literal(true) }))
    .tags('Security')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The security-policy namespace the identity service exposes. */
export const securityContract = oc.router({
    getMfaPolicy: mfaPolicyGetContract,
    updateMfaPolicy: mfaPolicyUpdateContract,
    getOrganizationMfaPolicy: organizationMfaPolicyGetContract,
    updateOrganizationMfaPolicy: organizationMfaPolicyUpdateContract,
    clearOrganizationMfaPolicy: organizationMfaPolicyClearContract,
    passwordRecoveryStatus: passwordRecoveryStatusContract,
    requestPasswordReset: requestPasswordResetContract,
    confirmPasswordReset: confirmPasswordResetContract,
})

export type SecurityContract = typeof securityContract
