import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Object-storage productisation: bucket access policy and the per-bucket
 * credential ledger.
 *
 * ── THE BACKEND IS THE AUTHORITY ────────────────────────────────────────────
 * A policy write is applied to the real bucket (`PUT <bucket>?policy`) and is
 * recorded as `applied` only after a 2xx. A refusal is persisted as `failed`
 * with a bounded sentence, so no screen can mistake an attempted rule for an
 * accepted one. The persisted row is what a read returns; a missing row means
 * the bucket default: private.
 *
 * ── NO SECRET TRAVELS ───────────────────────────────────────────────────────
 * A credential view carries the access key id, its state and who issued it. The
 * sealed secret stays the bucket row's write-only column and is never part of
 * this contract. Rotation replaces the live key; a per-key revoke is recorded
 * as such and never claims a backend revocation that did not happen.
 */

export const bucketVisibilitySchema = z.enum(['private', 'public-read'])
export type BucketVisibility = z.output<typeof bucketVisibilitySchema>

export const bucketPolicyStatusSchema = z.enum([
    'pending',
    'applied',
    'failed',
    'removed',
])
export type BucketPolicyStatus = z.output<typeof bucketPolicyStatusSchema>

export const bucketPolicyViewSchema = z.object({
    bucketId: z.uuid(),
    visibility: bucketVisibilitySchema,
    status: bucketPolicyStatusSchema,
    /** The exact document the backend accepted (or attempted). Null means no bucket policy. */
    policy: z.record(z.string(), z.unknown()).nullable(),
    appliedAt: z.string().nullable(),
    /** The user id that sent the accepted request. */
    appliedBy: z.string().nullable(),
    /** A bounded sentence; never a credential or a raw backend body. */
    lastError: z.string().nullable(),
    /** Advances only when the backend accepted an apply or removal. */
    version: z.number().int().nonnegative(),
})
export type BucketPolicyView = z.output<typeof bucketPolicyViewSchema>

export const bucketPolicyGetSchema = z.object({
    /** Null is the bucket default: private, no bucket policy. */
    policy: bucketPolicyViewSchema.nullable(),
})
export type BucketPolicyGet = z.output<typeof bucketPolicyGetSchema>

export const bucketPolicyPutInputSchema = z.object({
    visibility: bucketVisibilitySchema,
    /**
     * A raw IAM policy document. Omitted/null means "no explicit document":
     * `private` removes the backend policy, `public-read` builds the standard
     * `s3:GetObject` allow for the bucket (prefix-aware when it has one).
     */
    policy: z.record(z.string(), z.unknown()).nullable().optional(),
})
export type BucketPolicyPutInput = z.input<typeof bucketPolicyPutInputSchema>

export const bucketPolicyDeleteResultSchema = z.object({
    removed: z.literal(true),
})
export type BucketPolicyDeleteResult = z.output<
    typeof bucketPolicyDeleteResultSchema
>

export const bucketCredentialStatusSchema = z.enum([
    'active',
    'revoked',
    'expired',
])
export type BucketCredentialStatus = z.output<
    typeof bucketCredentialStatusSchema
>

export const bucketCredentialOriginSchema = z.enum(['minio-sts', 'operator'])
export type BucketCredentialOrigin = z.output<
    typeof bucketCredentialOriginSchema
>

export const bucketCredentialViewSchema = z.object({
    id: z.uuid(),
    /** Safe to show; this contract never carries the secret. */
    accessKeyId: z.string(),
    status: bucketCredentialStatusSchema,
    origin: bucketCredentialOriginSchema,
    issuedAt: z.string(),
    /** Null when the issuer exposes no expiry (the runtime does not today). */
    expiresAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
    /** True for the bucket's live access key id, read from the bucket row. */
    isCurrent: z.boolean(),
    /**
     * `support` means the issuer/account can revoke the key out of band;
     * `recorded-only` means this platform only records the row.
     */
    backendRevocation: z.enum(['supported', 'recorded-only']),
})
export type BucketCredentialView = z.output<typeof bucketCredentialViewSchema>

export const bucketCredentialListSchema = z.object({
    data: z.array(bucketCredentialViewSchema),
})
export type BucketCredentialList = z.output<typeof bucketCredentialListSchema>

export const bucketCredentialRotateInputSchema = z.object({
    /**
     * Forwarded to the issuer when it supports a shorter STS lifetime. The
     * current MinIO client clamps to its own bounds; the runtime never invents
     * an expiry the issuer did not return.
     */
    expiresSeconds: z.number().int().min(900).max(604_800).optional(),
})
export type BucketCredentialRotateInput = z.input<
    typeof bucketCredentialRotateInputSchema
>

export const bucketCredentialRotateResultSchema = z.object({
    credential: bucketCredentialViewSchema,
    /** What the backend did and did not do; plain sentences for the screen. */
    notes: z.array(z.string()),
})
export type BucketCredentialRotateResult = z.output<
    typeof bucketCredentialRotateResultSchema
>

export const bucketCredentialRevokeInputSchema = z.object({
    accessKeyId: z.string().min(1).max(256),
})
export type BucketCredentialRevokeInput = z.input<
    typeof bucketCredentialRevokeInputSchema
>

export const bucketCredentialRevokeResultSchema = z.object({
    credential: bucketCredentialViewSchema,
    /** This platform records the row; it does not call a per-key revoke API. */
    backendRevocation: z.literal('recorded-only'),
    reason: z.string(),
})
export type BucketCredentialRevokeResult = z.output<
    typeof bucketCredentialRevokeResultSchema
>

const policyOps = standard.zod(bucketPolicyViewSchema, 'bucketPolicy')
const credentialOps = standard.zod(
    bucketCredentialViewSchema,
    'bucketCredential'
)

/** GET /storage/buckets/{bucketId}/policy — the persisted rule, never a backend read. */
export const bucketPolicyGetContract = policyOps
    .read({ idFieldName: 'bucketId' })
    .path('/storage/buckets/{bucketId}/policy')
    .summary('Read the recorded bucket access policy')
    .input((b) => b.params(z.object({ bucketId: z.uuid() })))
    .output(bucketPolicyGetSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** PUT /storage/buckets/{bucketId}/policy — real S3 `?policy`, recorded after a 2xx. */
export const bucketPolicyPutContract = policyOps
    .update({ idFieldName: 'bucketId' })
    .method('PUT')
    .path('/storage/buckets/{bucketId}/policy')
    .summary('Apply and record a bucket access policy')
    .input((b) =>
        b
            .params(z.object({ bucketId: z.uuid() }))
            .body(bucketPolicyPutInputSchema)
    )
    .output(bucketPolicyViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** DELETE /storage/buckets/{bucketId}/policy — real S3 delete; 404 counts as removed. */
export const bucketPolicyDeleteContract = policyOps
    .delete({ idFieldName: 'bucketId' })
    .path('/storage/buckets/{bucketId}/policy')
    .summary('Remove the bucket access policy (the row is kept as history)')
    .input((b) => b.params(z.object({ bucketId: z.uuid() })))
    .output(bucketPolicyDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /storage/buckets/{bucketId}/credentials */
export const bucketCredentialListContract = credentialOps
    .list()
    .path('/storage/buckets/{bucketId}/credentials')
    .summary('List the credential ledger (never a secret)')
    .input((b) => b.params(z.object({ bucketId: z.uuid() })))
    .output(bucketCredentialListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /storage/buckets/{bucketId}/credentials/rotate */
export const bucketCredentialRotateContract = credentialOps
    .create()
    .path('/storage/buckets/{bucketId}/credentials/rotate')
    .summary('Replace the live bucket credential through the runtime issuer')
    .input((b) =>
        b
            .params(z.object({ bucketId: z.uuid() }))
            .body(bucketCredentialRotateInputSchema)
    )
    .output(bucketCredentialRotateResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /storage/buckets/{bucketId}/credentials/revoke */
export const bucketCredentialRevokeContract = credentialOps
    .create()
    .path('/storage/buckets/{bucketId}/credentials/revoke')
    .summary('Record a non-current access key id as revoked')
    .input((b) =>
        b
            .params(z.object({ bucketId: z.uuid() }))
            .body(bucketCredentialRevokeInputSchema)
    )
    .output(bucketCredentialRevokeResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const storageProductContract = oc
    .meta(openapi({ tags: ['Storage'] }))
    .router({
        policy: {
            get: bucketPolicyGetContract,
            put: bucketPolicyPutContract,
            delete: bucketPolicyDeleteContract,
        },
        credentials: {
            list: bucketCredentialListContract,
            rotate: bucketCredentialRotateContract,
            revoke: bucketCredentialRevokeContract,
        },
    })

export type StorageProductContract = typeof storageProductContract
