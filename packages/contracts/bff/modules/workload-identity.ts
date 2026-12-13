import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Workload identity — exchange an external OIDC token for a short-lived scoped
 * API key (C09).
 *
 * ── THE SHAPE OF THE TRUST ───────────────────────────────────────────────────
 * A CI job or another cluster presents a JWT from its own issuer (GitHub
 * Actions, a cloud IAM, ...). The BFF discovers the issuer, verifies the token
 * against the issuer's JWKS, and matches `(issuer, subject, audience)` against
 * a registered `oidc_workload_identities` row. Only then does it mint — through
 * the identity service's existing api-key path, so the role ceiling, scope
 * labelling, expiry and rotation rules are the platform's, not a second copy —
 * a key whose lifetime is `min(max_ttl_seconds, 3600)`.
 *
 * ── WHY REFUSALS ARE DISTINCT INTERNALLY ─────────────────────────────────────
 * `unknown_issuer`, `unknown_subject`, `wrong_audience`, `expired`,
 * `identity_disabled` and friends name different operator actions (register the
 * issuer, fix the workflow subject, un-revoke the row). The public messages stay
 * generic; the `kind` is the server-side diagnosis the audit row records.
 *
 * ── WHY THE EXCHANGE IS PUBLIC ───────────────────────────────────────────────
 * The caller is a workload with no session and no platform account. The signed
 * JWT is the credential. Every admin procedure around it is authenticated.
 */

export const workloadIdentityStatusSchema = z.enum([
    'active',
    'disabled',
    'revoked',
])
export type WorkloadIdentityStatus = z.output<
    typeof workloadIdentityStatusSchema
>

/** One registered external workload. No secret ever lives here. */
export const workloadIdentitySchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    issuer: z.string(),
    subject: z.string(),
    audience: z.string(),
    name: z.string(),
    projectId: z.string().nullable(),
    environmentId: z.string().nullable(),
    serviceId: z.string().nullable(),
    grantedRole: z.string(),
    allowedScopes: z.array(z.string()),
    maxTtlSeconds: z.number().int().positive(),
    status: workloadIdentityStatusSchema,
    lastExchangedAt: z.iso.datetime().nullable(),
    expiresAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type WorkloadIdentity = z.output<typeof workloadIdentitySchema>

export const workloadIdentitiesSchema = z.object({
    items: z.array(workloadIdentitySchema),
})
export type WorkloadIdentities = z.output<typeof workloadIdentitiesSchema>

export const workloadIdentityCreateInputSchema = z.object({
    issuer: z.string().trim().min(1).max(512),
    subject: z.string().trim().min(1).max(512),
    audience: z.string().trim().min(1).max(512),
    name: z.string().trim().min(1).max(120),
    projectId: z.string().min(1).nullable().default(null),
    environmentId: z.string().min(1).nullable().default(null),
    serviceId: z.string().min(1).nullable().default(null),
    /** The ceiling role minted keys carry; never above the granting actor. */
    grantedRole: z.string().trim().min(2).max(32),
    allowedScopes: z
        .array(z.string().trim().min(1).max(64))
        .max(64)
        .default([]),
    maxTtlSeconds: z.coerce.number().int().min(60).max(3600).default(3600),
    expiresAt: z.iso.datetime().nullable().default(null),
})
export type WorkloadIdentityCreateInput = z.output<
    typeof workloadIdentityCreateInputSchema
>

/**
 * The update body: every field optional and NO defaults (the same trap the
 * access role patch documents — a defaulted absent field would rewrite rows).
 */
export const workloadIdentityPatchInputSchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    issuer: z.string().trim().min(1).max(512).optional(),
    subject: z.string().trim().min(1).max(512).optional(),
    audience: z.string().trim().min(1).max(512).optional(),
    projectId: z.string().min(1).nullable().optional(),
    environmentId: z.string().min(1).nullable().optional(),
    serviceId: z.string().min(1).nullable().optional(),
    grantedRole: z.string().trim().min(2).max(32).optional(),
    allowedScopes: z.array(z.string().trim().min(1).max(64)).max(64).optional(),
    maxTtlSeconds: z.coerce.number().int().min(60).max(3600).optional(),
    status: workloadIdentityStatusSchema.optional(),
    expiresAt: z.iso.datetime().nullable().optional(),
})
export type WorkloadIdentityPatchInput = z.output<
    typeof workloadIdentityPatchInputSchema
>

/**
 * PUBLIC. Exchange one OIDC JWT for a scoped key.
 *
 * `identityId` may name the row directly; otherwise the row is found by the
 * token's `(iss, sub, aud)` — and when `issuer`/`audience` are given they must
 * agree with the token's own claims.
 */
export const workloadExchangeInputSchema = z.object({
    token: z.string().trim().min(1).max(16384),
    identityId: z.string().min(1).optional(),
    issuer: z.string().trim().min(1).max(512).optional(),
    audience: z.string().trim().min(1).max(512).optional(),
    projectId: z.string().min(1).optional(),
    environmentId: z.string().min(1).optional(),
    scopes: z.array(z.string().trim().min(1).max(64)).max(64).optional(),
})
export type WorkloadExchangeInput = z.output<typeof workloadExchangeInputSchema>

/** The minted key, shown once. Nothing can read it back afterwards. */
export const workloadExchangeResultSchema = z.object({
    key: z.string(),
    apiKeyId: z.string(),
    role: z.string(),
    expiresAt: z.iso.datetime().nullable(),
    ttlSeconds: z.number().int().positive(),
})
export type WorkloadExchangeResult = z.output<
    typeof workloadExchangeResultSchema
>

const identitiesOps = standard.zod(
    workloadIdentitiesSchema,
    'workloadIdentities'
)
const identityOps = standard.zod(workloadIdentitySchema, 'workloadIdentity')
const exchangeOps = standard.zod(
    workloadExchangeResultSchema,
    'workloadExchange'
)

/** Every registered workload identity of the active organization. */
export const workloadIdentitiesListContract = identitiesOps
    .list()
    .path('/workload-identities')
    .input(z.object({}).optional())
    .output(workloadIdentitiesSchema)
    .summary('OIDC workload identities')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Register one `(issuer, subject, audience)` with its role ceiling. */
export const workloadIdentityCreateContract = identityOps
    .create()
    .path('/workload-identities')
    .input((b) => b.body(workloadIdentityCreateInputSchema))
    .output(workloadIdentitySchema)
    .summary('Register a workload identity')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Patch a registration (scope, ceiling, expiry...). */
export const workloadIdentityUpdateContract = identityOps
    .update({ idFieldName: 'id', idSchema: z.string().min(1) })
    .path('/workload-identities/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .body(workloadIdentityPatchInputSchema)
    )
    .output(workloadIdentitySchema)
    .summary('Update a workload identity')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Revoke a registration. The row stays, so its past exchanges stay auditable. */
export const workloadIdentityRevokeContract = identityOps
    .create()
    .path('/workload-identities/{id}/revoke')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .body(z.object({}).optional())
    )
    .output(workloadIdentitySchema)
    .summary('Revoke a workload identity')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** PUBLIC. The signed JWT is the credential; see the module doc. */
export const workloadExchangeContract = exchangeOps
    .create()
    .path('/workload-identities/exchange')
    .input((b) => b.body(workloadExchangeInputSchema))
    .output(workloadExchangeResultSchema)
    .summary('Exchange an OIDC token for a short-lived scoped API key')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const workloadIdentityContract = oc.router({
    list: workloadIdentitiesListContract,
    create: workloadIdentityCreateContract,
    update: workloadIdentityUpdateContract,
    revoke: workloadIdentityRevokeContract,
    exchange: workloadExchangeContract,
})
