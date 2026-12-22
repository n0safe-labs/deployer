import z from 'zod/v4'

/**
 * Fleet ACME HTTP-01 order schemas.
 *
 * ── NO SECRET FIELD EXISTS ──────────────────────────────────────────────────
 * The account private key and certificate private key are persisted encrypted
 * and are never part of a request or response schema. The certificate chain
 * (`certificatePem`) is public and only populated after local X.509 validation.
 */

export const acmeHttp01OrderStatusSchema = z.enum([
    'pending',
    'ready',
    'processing',
    'valid',
    'invalid',
    'refused',
    'failed',
    'expired',
])
export type AcmeHttp01OrderStatus = z.output<typeof acmeHttp01OrderStatusSchema>

export const acmeHttp01CheckpointSchema = z.enum([
    'created',
    'account_ready',
    'order_created',
    'authorization_fetched',
    'challenge_ready',
    'challenge_responded',
    'authorized',
    'finalized',
    'certificate_downloaded',
    'completed',
])
export type AcmeHttp01Checkpoint = z.output<typeof acmeHttp01CheckpointSchema>

export const acmeHttp01OwnerKindSchema = z.enum([
    'status_page_custom_domain',
    'custom_certificate',
])
export type AcmeHttp01OwnerKind = z.output<typeof acmeHttp01OwnerKindSchema>

export const acmeHttp01ChallengeStatusSchema = z.enum([
    'active',
    'consumed',
    'revoked',
])
export type AcmeHttp01ChallengeStatus = z.output<
    typeof acmeHttp01ChallengeStatusSchema
>

export const acmeHttp01ChallengeSchema = z.object({
    id: z.uuid(),
    orderId: z.uuid(),
    domain: z.string().min(1).max(253),
    token: z.string().min(1).max(255),
    /** Public key authorization served at /.well-known/acme-challenge/<token>. */
    keyAuthorization: z.string().min(1).max(1024),
    accountThumbprint: z.string().min(20).max(128),
    status: acmeHttp01ChallengeStatusSchema,
    expiresAt: z.string(),
    consumedAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
    createdAt: z.string(),
})
export type AcmeHttp01ChallengeView = z.output<typeof acmeHttp01ChallengeSchema>

export const acmeHttp01OrderSchema = z.object({
    id: z.uuid(),
    ownerKind: acmeHttp01OwnerKindSchema.nullable(),
    ownerId: z.string().max(200).nullable(),
    idempotencyKey: z.string().min(1).max(200),
    hostname: z.string().min(1).max(253),
    domains: z.array(z.string().min(1).max(253)).min(1).max(100),
    accountId: z.uuid(),
    orderUrl: z.string().nullable(),
    authzUrl: z.string().nullable(),
    challengeUrl: z.string().nullable(),
    finalizeUrl: z.string().nullable(),
    certificateUrl: z.string().nullable(),
    status: acmeHttp01OrderStatusSchema,
    checkpoint: acmeHttp01CheckpointSchema,
    attemptCount: z.number().int().nonnegative(),
    retryAfter: z.string().nullable(),
    backoffUntil: z.string().nullable(),
    expiresAt: z.string().nullable(),
    refusalCode: z.string().max(120).nullable(),
    refusalDependency: z.string().max(200).nullable(),
    refusalDetail: z.string().max(1000).nullable(),
    /** Redacted error detail; never a key or secret. */
    error: z.string().max(1000).nullable(),
    certificateSubject: z.string().max(1000).nullable(),
    certificateIssuer: z.string().max(1000).nullable(),
    certificateSerial: z.string().max(200).nullable(),
    certificateFingerprintSha256: z.string().length(64).nullable(),
    certificateNotBefore: z.string().nullable(),
    certificateNotAfter: z.string().nullable(),
    certificateSans: z.array(z.string().max(253)).max(100),
    certificatePem: z.string().nullable(),
    certificateIssuedAt: z.string().nullable(),
    runMetadata: z.record(z.string(), z.unknown()),
    startedAt: z.string(),
    completedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type AcmeHttp01OrderView = z.output<typeof acmeHttp01OrderSchema>

export const acmeHttp01AttemptSchema = z.object({
    id: z.uuid(),
    orderId: z.uuid(),
    attemptNumber: z.number().int().nonnegative(),
    kind: z.enum([
        'attempt',
        'transition',
        'refusal',
        'retry',
        'rate_limited',
        'poll',
        'cancel',
    ]),
    step: z.string().min(1).max(64),
    orderStatus: acmeHttp01OrderStatusSchema.nullable(),
    refusalCode: z.string().max(120).nullable(),
    refusalDependency: z.string().max(200).nullable(),
    refusalDetail: z.string().max(1000).nullable(),
    error: z.string().max(1000).nullable(),
    metadata: z.record(z.string(), z.unknown()),
    actorId: z.string().max(200).nullable(),
    occurredAt: z.string(),
})
export type AcmeHttp01AttemptView = z.output<typeof acmeHttp01AttemptSchema>

export const acmeHttp01StartInputSchema = z.object({
    idempotencyKey: z.string().trim().min(1).max(200),
    domains: z.array(z.string().trim().min(1).max(253)).min(1).max(100),
    /** Optional primary host; defaults to the first domain. */
    hostname: z.string().trim().min(1).max(253).optional(),
    /** Contact email for the ACME account when a new account key is registered. */
    contactEmail: z.string().trim().min(3).max(320).optional(),
    /** ACME v2 directory URL; defaults to the runtime/fleet configured directory. */
    directoryUrl: z.url().max(2048).optional(),
    ownerKind: acmeHttp01OwnerKindSchema.optional(),
    ownerId: z.string().trim().min(1).max(200).optional(),
})
export type AcmeHttp01StartInput = z.output<typeof acmeHttp01StartInputSchema>

export const acmeHttp01ListQuerySchema = z.object({
    status: acmeHttp01OrderStatusSchema.optional(),
    ownerKind: acmeHttp01OwnerKindSchema.optional(),
    ownerId: z.string().trim().min(1).max(200).optional(),
    hostname: z.string().trim().min(1).max(253).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
})
export type AcmeHttp01ListQuery = z.output<typeof acmeHttp01ListQuerySchema>

export const acmeHttp01CancelInputSchema = z.object({
    reason: z.string().trim().max(500).optional(),
})
export type AcmeHttp01CancelInput = z.output<typeof acmeHttp01CancelInputSchema>

export const acmeHttp01ListOutputSchema = z.object({
    orders: z.array(acmeHttp01OrderSchema),
})
export type AcmeHttp01ListOutput = z.output<typeof acmeHttp01ListOutputSchema>

export const acmeHttp01AttemptsOutputSchema = z.object({
    attempts: z.array(acmeHttp01AttemptSchema),
})
export type AcmeHttp01AttemptsOutput = z.output<
    typeof acmeHttp01AttemptsOutputSchema
>
