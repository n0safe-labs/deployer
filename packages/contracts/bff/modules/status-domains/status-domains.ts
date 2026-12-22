import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Status-page custom domains, DNS ownership verification and TLS
 * certificate metadata (H10 feature 4).
 *
 * ── WHAT THIS SURFACE NEVER CARRIES ────────────────────────────────────────
 * No private key, no PEM body and no other secret. The ownership challenge
 * value is public DNS data (TXT content or CNAME target), and certificate
 * metadata is limited to public X.509 facts: subject, issuer, serial,
 * SHA-256 fingerprint, validity dates and DNS SANs. A manual certificate
 * install accepts a public PEM chain as input, parses it server-side and stores
 * metadata only; the PEM body is discarded after the request.
 *
 * ── ROOT/PAGE SCOPING ──────────────────────────────────────────────────────
 * Every procedure names the caller's root group. The BFF proves that root is in
 * the caller's project tree, that the canonical status page belongs to that
 * root and the current organization, and that the domain belongs to that page.
 * A domain id from another tenant answers 404 without revealing its existence.
 * A hostname is globally unique across organizations/pages; a collision is a
 * typed conflict (`StatusDomainHostnameTakenError`) that never names the owner.
 *
 * ── TYPED REFUSALS ─────────────────────────────────────────────────────────
 * DNS verification failures (`record_missing`, `record_mismatch`,
 * `dns_unavailable`) and certificate issuance failures
 * (`acme_solver_unavailable`, `certificate_failed`, `certificate_invalid`,
 * `certificate_expired`, `certificate_hostname_mismatch`,
 * `private_key_rejected`) are persisted on the domain/attempt ledger and then
 * thrown as domain errors naming the dependency and manual path.
 */

export const STATUS_DOMAIN_HOSTNAME_MAX = 253
export const STATUS_DOMAIN_CHALLENGE_LABEL = '_deployer-verify'
export const STATUS_DOMAIN_CERTIFICATE_PEM_MAX = 32_768
export const STATUS_DOMAIN_TLS_RENEWAL_WINDOW_DAYS = 30
export const STATUS_DOMAIN_VERIFICATION_HISTORY_MAX = 200
export const STATUS_DOMAIN_CERTIFICATE_SANS_MAX = 100

export const statusDomainChallengeTypeSchema = z.enum(['txt', 'cname'])
export type StatusDomainChallengeType = z.output<
    typeof statusDomainChallengeTypeSchema
>

export const statusDomainVerificationStatusSchema = z.enum([
    'pending',
    'verified',
    'failed',
])
export type StatusDomainVerificationStatus = z.output<
    typeof statusDomainVerificationStatusSchema
>

export const statusDomainTlsStatusSchema = z.enum([
    'not_requested',
    'requested',
    'pending',
    'issued',
    'expiring',
    'expired',
    'failed',
])
export type StatusDomainTlsStatus = z.output<typeof statusDomainTlsStatusSchema>

export const statusDomainRenewalStatusSchema = z.enum([
    'not_applicable',
    'valid',
    'expiring',
    'expired',
])
export type StatusDomainRenewalStatus = z.output<
    typeof statusDomainRenewalStatusSchema
>

export const statusDomainVerificationOutcomeSchema = z.enum([
    'verified',
    'mismatch',
    'record_missing',
    'dns_unavailable',
])
export type StatusDomainVerificationOutcome = z.output<
    typeof statusDomainVerificationOutcomeSchema
>

export const statusDomainCertificateSchema = z.object({
    subject: z.string().max(1000),
    issuer: z.string().max(1000),
    serial: z.string().max(200),
    fingerprintSha256: z.string().length(64),
    notBefore: z.iso.datetime(),
    notAfter: z.iso.datetime(),
    sans: z.array(z.string().max(253)).max(STATUS_DOMAIN_CERTIFICATE_SANS_MAX),
})
export type StatusDomainCertificate = z.output<
    typeof statusDomainCertificateSchema
>

export const statusDomainSchema = z.object({
    id: z.uuid(),
    hostname: z.string().max(STATUS_DOMAIN_HOSTNAME_MAX),
    challengeType: statusDomainChallengeTypeSchema,
    challengeName: z.string().max(255),
    /** Public DNS challenge value; never a secret. */
    challengeToken: z.string().max(255),
    verificationStatus: statusDomainVerificationStatusSchema,
    lastVerifiedAt: z.iso.datetime().nullable(),
    verificationError: z.string().max(1000).nullable(),
    tlsStatus: statusDomainTlsStatusSchema,
    certificate: statusDomainCertificateSchema.nullable(),
    renewalStatus: statusDomainRenewalStatusSchema,
    tlsLastError: z.string().max(1000).nullable(),
    tlsRequestedAt: z.iso.datetime().nullable(),
    tlsIssuedAt: z.iso.datetime().nullable(),
    tlsNextRenewalAt: z.iso.datetime().nullable(),
    isActive: z.boolean(),
    rowVersion: z.number().int().positive(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type StatusDomain = z.output<typeof statusDomainSchema>

export const statusDomainListSchema = z.object({
    items: z.array(statusDomainSchema),
    generatedAt: z.iso.datetime(),
})
export type StatusDomainList = z.output<typeof statusDomainListSchema>

export const statusDomainVerificationAttemptSchema = z.object({
    id: z.uuid(),
    domainId: z.uuid(),
    checkedAt: z.iso.datetime(),
    outcome: statusDomainVerificationOutcomeSchema,
    dependency: z.string().max(120).nullable(),
    error: z.string().max(1000).nullable(),
    detail: z.record(z.string(), z.unknown()),
})
export type StatusDomainVerificationAttempt = z.output<
    typeof statusDomainVerificationAttemptSchema
>

export const statusDomainHistorySchema = z.object({
    items: z.array(statusDomainVerificationAttemptSchema),
    limit: z.number().int().positive(),
    generatedAt: z.iso.datetime(),
})
export type StatusDomainHistory = z.output<typeof statusDomainHistorySchema>

export const statusDomainVerifyResultSchema = z.object({
    domain: statusDomainSchema,
    attempt: statusDomainVerificationAttemptSchema,
})
export type StatusDomainVerifyResult = z.output<
    typeof statusDomainVerifyResultSchema
>

export const statusDomainRemoveResultSchema = z.object({
    removed: z.literal(true),
    domainId: z.uuid(),
})
export type StatusDomainRemoveResult = z.output<
    typeof statusDomainRemoveResultSchema
>

export const statusDomainListInputSchema = z.object({
    rootId: z.uuid(),
})
export type StatusDomainListInput = z.output<typeof statusDomainListInputSchema>

export const statusDomainTargetInputSchema = z.object({
    rootId: z.uuid(),
    domainId: z.uuid(),
})
export type StatusDomainTargetInput = z.output<
    typeof statusDomainTargetInputSchema
>

export const statusDomainAddInputSchema = z.object({
    rootId: z.uuid(),
    hostname: z.string().trim().min(1).max(STATUS_DOMAIN_HOSTNAME_MAX),
    challengeType: statusDomainChallengeTypeSchema.default('txt'),
})
export type StatusDomainAddInput = z.output<typeof statusDomainAddInputSchema>

export const statusDomainHistoryQuerySchema = z.object({
    rootId: z.uuid(),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(STATUS_DOMAIN_VERIFICATION_HISTORY_MAX)
        .default(50),
})
export type StatusDomainHistoryQuery = z.output<
    typeof statusDomainHistoryQuerySchema
>

export const statusDomainRemoveQuerySchema = z.object({
    rootId: z.uuid(),
})

export const statusDomainCertificateInstallInputSchema = z.object({
    rootId: z.uuid(),
    certificatePem: z
        .string()
        .trim()
        .min(64)
        .max(STATUS_DOMAIN_CERTIFICATE_PEM_MAX)
        .refine(
            (value) => !/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i.test(value),
            {
                message:
                    'private_key_rejected: submit the public certificate chain only.',
            }
        ),
})
export type StatusDomainCertificateInstallInput = z.output<
    typeof statusDomainCertificateInstallInputSchema
>

const domainOps = standard.zod(statusDomainSchema, 'statusDomain')
const domainListOps = standard.zod(statusDomainListSchema, 'statusDomainList')
const domainHistoryOps = standard.zod(
    statusDomainHistorySchema,
    'statusDomainHistory'
)
const domainVerifyOps = standard.zod(
    statusDomainVerifyResultSchema,
    'statusDomainVerify'
)
const domainRemoveOps = standard.zod(
    statusDomainRemoveResultSchema,
    'statusDomainRemove'
)

const statusDomainQuery = z.object({ rootId: z.uuid() })
const statusDomainParams = z.object({ domainId: z.uuid() })

/** List custom domains of the root's status page (tree-verified server-side). */
export const statusDomainsListContract = domainListOps
    .list()
    .path('/status-domains/list')
    .input((b) => b.body(statusDomainListInputSchema))
    .output(statusDomainListSchema)
    .summary('List custom domains of a root status page')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Read one custom domain, including verification and TLS state (no secret). */
export const statusDomainGetContract = domainOps
    .read()
    .path('/status-domains/{domainId}')
    .input((b) => b.params(statusDomainParams).query(statusDomainQuery))
    .output(statusDomainSchema)
    .summary('Read one status-page custom domain')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Add a domain and generate its public DNS ownership challenge. */
export const statusDomainAddContract = domainOps
    .create()
    .path('/status-domains/add')
    .input((b) => b.body(statusDomainAddInputSchema))
    .output(statusDomainSchema)
    .summary('Connect a custom domain to a status page')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Remove/disconnect a domain; its verification ledger cascades with it. */
export const statusDomainRemoveContract = domainRemoveOps
    .delete()
    .path('/status-domains/{domainId}')
    .input((b) =>
        b.params(statusDomainParams).query(statusDomainRemoveQuerySchema)
    )
    .output(statusDomainRemoveResultSchema)
    .summary('Disconnect a status-page custom domain')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Perform a real DNS lookup and persist the attempt (success or refusal). */
export const statusDomainVerifyContract = domainVerifyOps
    .create()
    .path('/status-domains/{domainId}/verify')
    .input((b) =>
        b.params(statusDomainParams).body(z.object({ rootId: z.uuid() }))
    )
    .output(statusDomainVerifyResultSchema)
    .summary('Verify custom domain DNS ownership')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Request certificate issuance through the injected ACME solver port. */
export const statusDomainRequestCertificateContract = domainOps
    .create()
    .path('/status-domains/{domainId}/certificate/request')
    .input((b) =>
        b.params(statusDomainParams).body(z.object({ rootId: z.uuid() }))
    )
    .output(statusDomainSchema)
    .summary('Request TLS certificate issuance for a verified domain')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Install a public PEM certificate chain; metadata only is persisted. */
export const statusDomainInstallCertificateContract = domainOps
    .create()
    .path('/status-domains/{domainId}/certificate/install')
    .input((b) =>
        b
            .params(statusDomainParams)
            .body(statusDomainCertificateInstallInputSchema)
    )
    .output(statusDomainSchema)
    .summary('Install a manually issued public certificate chain')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Append-only verification attempt history, newest first. */
export const statusDomainHistoryContract = domainHistoryOps
    .list()
    .path('/status-domains/{domainId}/verifications')
    .input((b) =>
        b.params(statusDomainParams).query(statusDomainHistoryQuerySchema)
    )
    .output(statusDomainHistorySchema)
    .summary('Read a custom domain’s DNS verification history')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Compact status read: the same public view with derived TLS/renewal state. */
export const statusDomainStatusContract = domainOps
    .read()
    .path('/status-domains/{domainId}/status')
    .input((b) => b.params(statusDomainParams).query(statusDomainQuery))
    .output(statusDomainSchema)
    .summary('Read a custom domain’s verification and certificate status')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const statusDomainsContract = oc.router({
    list: statusDomainsListContract,
    get: statusDomainGetContract,
    add: statusDomainAddContract,
    remove: statusDomainRemoveContract,
    verify: statusDomainVerifyContract,
    requestCertificate: statusDomainRequestCertificateContract,
    installCertificate: statusDomainInstallCertificateContract,
    history: statusDomainHistoryContract,
    status: statusDomainStatusContract,
})
export type StatusDomainsContract = typeof statusDomainsContract
