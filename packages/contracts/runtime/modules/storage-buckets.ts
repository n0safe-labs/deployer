import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Managed object-storage buckets.
 *
 * A bucket is a first-class resource: it is provisioned once (self-hosted MinIO
 * by default, an operator-managed external S3 by configuration), carries its
 * own per-bucket credential and is then referenced by a service's `s3` storage
 * binding. The `s3` binding is object-store delivery, never a local volume.
 *
 * ── SECRETS ARE WRITE-ONLY ─────────────────────────────────────────────────
 * Every read model carries the access key id plus `hasSecret`; the secret
 * access key (and a temporary credential's session token) is sealed at rest and
 * is never returned by a procedure. Rotation returns the new view only.
 *
 * ── A FAILED PROVISION IS VISIBLE ──────────────────────────────────────────
 * `status` is one of provisioning/ready/degraded/failed/deleting. A row is
 * `ready` only after the backend bucket exists AND its credential and optional
 * CORS/lifecycle were applied. `lastError` is a bounded, credential-free
 * sentence; a deployment refuses a bucket that is not `ready`.
 */

export const storageBucketBackendSchema = z.enum(['minio', 'external-s3'])
export type StorageBucketBackend = z.output<typeof storageBucketBackendSchema>

export const storageBucketStatusSchema = z.enum([
    'provisioning',
    'ready',
    'degraded',
    'failed',
    'deleting',
])
export type StorageBucketStatus = z.output<typeof storageBucketStatusSchema>

export const storageBucketCorsMethodSchema = z.enum([
    'GET',
    'PUT',
    'POST',
    'DELETE',
    'HEAD',
])
export type StorageBucketCorsMethod = z.output<
    typeof storageBucketCorsMethodSchema
>

export const storageBucketCorsRuleSchema = z.object({
    id: z.string().max(64).optional(),
    allowedOrigins: z.array(z.string().min(1).max(512)).min(1).max(20),
    allowedMethods: z.array(storageBucketCorsMethodSchema).min(1).max(5),
    allowedHeaders: z.array(z.string().min(1).max(256)).max(50).optional(),
    exposeHeaders: z.array(z.string().min(1).max(256)).max(50).optional(),
    maxAgeSeconds: z.number().int().min(0).max(86_400).optional(),
})
export type StorageBucketCorsRule = z.output<typeof storageBucketCorsRuleSchema>

export const storageBucketLifecycleRuleSchema = z.object({
    id: z.string().max(64).optional(),
    prefix: z.string().max(512).optional(),
    enabled: z.boolean().optional(),
    expirationDays: z.number().int().min(1).max(3650),
})
export type StorageBucketLifecycleRule = z.output<
    typeof storageBucketLifecycleRuleSchema
>

/** The bucket as a screen reads it: everything except the sealed credential. */
export const storageBucketViewSchema = z.object({
    id: z.uuid(),
    /** Null for a platform/global bucket. */
    projectId: z.uuid().nullable(),
    name: z.string(),
    backend: storageBucketBackendSchema,
    /** The public endpoint a workload uses; never carries credentials. */
    endpoint: z.string(),
    region: z.string(),
    bucketName: z.string(),
    prefix: z.string().nullable(),
    forcePathStyle: z.boolean(),
    accessKeyId: z.string(),
    /** True when sealed credential material exists; the material itself is never returned. */
    hasSecret: z.boolean(),
    status: storageBucketStatusSchema,
    cors: z.array(storageBucketCorsRuleSchema).nullable(),
    lifecycle: z.array(storageBucketLifecycleRuleSchema).nullable(),
    retentionDays: z.number().int().positive().nullable(),
    sizeBytes: z.number().int().nonnegative(),
    objectCount: z.number().int().nonnegative(),
    lastMeasuredAt: z.string().nullable(),
    lastError: z.string().nullable(),
    /** How a deployment binding consumes this bucket: object-store delivery. */
    delivery: z.literal('object-store'),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type StorageBucketView = z.output<typeof storageBucketViewSchema>

export const storageBucketCreateInputSchema = z.object({
    /** Unique platform-facing name; also the backend bucket name unless `bucketName` is set. */
    name: z.string().min(3).max(63),
    /** Null/absent creates a platform bucket (operator-only). */
    projectId: z.uuid().nullable().optional(),
    /** Optional key namespace inside the bucket. */
    prefix: z.string().max(512).nullable().optional(),
    /** Overrides the default region for the backend bucket. */
    region: z.string().min(1).max(64).optional(),
    cors: z.array(storageBucketCorsRuleSchema).max(20).optional(),
    lifecycle: z.array(storageBucketLifecycleRuleSchema).max(20).optional(),
    retentionDays: z.number().int().min(1).max(3650).nullable().optional(),
    /**
     * External S3 only: the operator-managed IAM keys for this bucket. MinIO
     * mints a bucket-scoped credential through the admin API instead.
     */
    credentials: z
        .object({
            accessKeyId: z.string().min(1).max(256),
            secretAccessKey: z.string().min(1).max(1024),
            sessionToken: z.string().min(1).max(4096).optional(),
        })
        .optional(),
})
export type StorageBucketCreateInput = z.input<
    typeof storageBucketCreateInputSchema
>

export const storageBucketListQuerySchema = z.object({
    projectId: z.uuid().optional(),
    status: storageBucketStatusSchema.optional(),
    name: z.string().min(1).max(63).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
})
export type StorageBucketListQuery = z.output<
    typeof storageBucketListQuerySchema
>

export const storageBucketListSchema = z.object({
    data: z.array(storageBucketViewSchema),
    total: z.number().int().nonnegative(),
})
export type StorageBucketList = z.output<typeof storageBucketListSchema>

export const storageBucketDeleteInputSchema = z.object({
    /** Delete every object first. Refused without it when the bucket is not empty. */
    force: z.boolean().default(false),
})
export type StorageBucketDeleteInput = z.input<
    typeof storageBucketDeleteInputSchema
>

export const storageBucketDeleteResultSchema = z.object({
    success: z.boolean(),
    message: z.string(),
})
export type StorageBucketDeleteResult = z.output<
    typeof storageBucketDeleteResultSchema
>

export const storageBucketRotateResultSchema = storageBucketViewSchema
export type StorageBucketRotateResult = z.output<
    typeof storageBucketRotateResultSchema
>

export const storageBucketPresignInputSchema = z.object({
    /** Key relative to the bucket prefix; no leading slash and no `..` segment. */
    key: z.string().min(1).max(1024),
    expiresSeconds: z.number().int().min(1).max(604_800),
})
export type StorageBucketPresignInput = z.input<
    typeof storageBucketPresignInputSchema
>

export const storageBucketPresignPutInputSchema =
    storageBucketPresignInputSchema.extend({
        contentType: z.string().min(1).max(256).optional(),
    })
export type StorageBucketPresignPutInput = z.input<
    typeof storageBucketPresignPutInputSchema
>

export const storageBucketPresignedUrlSchema = z.object({
    url: z.string(),
    method: z.enum(['GET', 'PUT']),
    expiresAt: z.string(),
    /** Headers the uploader must send with a presigned PUT. Never a credential. */
    headers: z.record(z.string(), z.string()),
})
export type StorageBucketPresignedUrl = z.output<
    typeof storageBucketPresignedUrlSchema
>

export const storageBucketCorsViewSchema = z.object({
    rules: z.array(storageBucketCorsRuleSchema).nullable(),
})
export type StorageBucketCorsView = z.output<typeof storageBucketCorsViewSchema>

export const storageBucketCorsPutInputSchema = z.object({
    rules: z.array(storageBucketCorsRuleSchema).min(1).max(20),
})
export type StorageBucketCorsPutInput = z.input<
    typeof storageBucketCorsPutInputSchema
>

export const storageBucketLifecycleViewSchema = z.object({
    rules: z.array(storageBucketLifecycleRuleSchema).nullable(),
    /** The retention the service also enforces as a lifecycle rule. */
    retentionDays: z.number().int().positive().nullable(),
})
export type StorageBucketLifecycleView = z.output<
    typeof storageBucketLifecycleViewSchema
>

export const storageBucketLifecyclePutInputSchema = z.object({
    rules: z.array(storageBucketLifecycleRuleSchema).max(20).optional(),
    retentionDays: z.number().int().min(1).max(3650).nullable().optional(),
})
export type StorageBucketLifecyclePutInput = z.input<
    typeof storageBucketLifecyclePutInputSchema
>

export const storageBucketUsageSampleSchema = z.object({
    measuredAt: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    objectCount: z.number().int().nonnegative(),
})
export type StorageBucketUsageSample = z.output<
    typeof storageBucketUsageSampleSchema
>

export const storageBucketUsageSchema = z.object({
    bucketId: z.uuid(),
    sizeBytes: z.number().int().nonnegative(),
    objectCount: z.number().int().nonnegative(),
    measuredAt: z.string(),
    /** True when the listing stopped at its object cap: totals are a lower bound. */
    truncated: z.boolean(),
})
export type StorageBucketUsage = z.output<typeof storageBucketUsageSchema>

export const storageBucketUsageViewSchema = storageBucketUsageSchema.extend({
    samples: z.array(storageBucketUsageSampleSchema),
})
export type StorageBucketUsageView = z.output<
    typeof storageBucketUsageViewSchema
>

export const storageBucketMeasureAllResultSchema = z.object({
    measured: z.number().int().nonnegative(),
    failed: z.array(
        z.object({
            bucketId: z.uuid(),
            /** A bounded, credential-free sentence. */
            reason: z.string(),
        })
    ),
    /** True when more buckets exist than one sweep visits. */
    truncated: z.boolean(),
})
export type StorageBucketMeasureAllResult = z.output<
    typeof storageBucketMeasureAllResultSchema
>

export const storageBucketHealthSchema = z.object({
    bucketId: z.uuid(),
    healthy: z.boolean(),
    status: storageBucketStatusSchema,
    /** Safe explanation of an unhealthy probe; null when healthy. */
    reason: z.string().nullable(),
})
export type StorageBucketHealth = z.output<typeof storageBucketHealthSchema>

const bucketOps = standard.zod(storageBucketViewSchema, 'storageBucket')

/** GET /storage/buckets */
export const storageBucketListContract = bucketOps
    .read()
    .path('/')
    .summary('List managed object-storage buckets')
    .input((b) => b.query(storageBucketListQuerySchema))
    .output(storageBucketListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /storage/buckets — provisions a REAL bucket and a per-bucket credential. */
export const storageBucketCreateContract = bucketOps
    .create()
    .path('/')
    .summary('Create a managed bucket')
    .input((b) => b.body(storageBucketCreateInputSchema))
    .output(storageBucketViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /storage/buckets/:bucketId */
export const storageBucketGetContract = bucketOps
    .read({ idFieldName: 'bucketId' })
    .summary('Read a managed bucket (never the sealed credential)')
    .input((b) => b.params((p) => p`/${p('bucketId', z.uuid())}`))
    .output(storageBucketViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** DELETE /storage/buckets/:bucketId */
export const storageBucketDeleteContract = bucketOps
    .delete({ idFieldName: 'bucketId' })
    .summary('Delete a bucket, optionally emptying it first')
    .input((b) =>
        b
            .params((p) => p`/${p('bucketId', z.uuid())}`)
            .body(storageBucketDeleteInputSchema)
    )
    .output(storageBucketDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const rotateOps = standard.zod(
    storageBucketRotateResultSchema,
    'storageBucketRotate'
)

/** POST /storage/buckets/:bucketId/credentials/rotate */
export const storageBucketRotateContract = rotateOps
    .create()
    .summary('Replace the bucket credential (the old access key id is revoked)')
    .input((b) =>
        b
            .params((p) => p`/${p('bucketId', z.uuid())}/credentials/rotate`)
            .body(z.object({}))
    )
    .output(storageBucketRotateResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const presignGetOps = standard.zod(
    storageBucketPresignedUrlSchema,
    'storageBucketPresignGet'
)

/** POST /storage/buckets/:bucketId/presign/get */
export const storageBucketPresignGetContract = presignGetOps
    .create()
    .summary('Presign a GET URL')
    .input((b) =>
        b
            .params((p) => p`/${p('bucketId', z.uuid())}/presign/get`)
            .body(storageBucketPresignInputSchema)
    )
    .output(storageBucketPresignedUrlSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const presignPutOps = standard.zod(
    storageBucketPresignedUrlSchema,
    'storageBucketPresignPut'
)

/** POST /storage/buckets/:bucketId/presign/put */
export const storageBucketPresignPutContract = presignPutOps
    .create()
    .summary('Presign a PUT URL')
    .input((b) =>
        b
            .params((p) => p`/${p('bucketId', z.uuid())}/presign/put`)
            .body(storageBucketPresignPutInputSchema)
    )
    .output(storageBucketPresignedUrlSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const corsOps = standard.zod(storageBucketCorsViewSchema, 'storageBucketCors')

/** GET /storage/buckets/:bucketId/cors */
export const storageBucketCorsGetContract = corsOps
    .read({ idFieldName: 'bucketId' })
    .summary('Read the bucket CORS configuration')
    .input((b) => b.params((p) => p`/${p('bucketId', z.uuid())}/cors`))
    .output(storageBucketCorsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** PUT /storage/buckets/:bucketId/cors */
export const storageBucketCorsPutContract = corsOps
    .update({ idFieldName: 'bucketId' })
    .summary('Replace the bucket CORS configuration')
    .input((b) =>
        b
            .params((p) => p`/${p('bucketId', z.uuid())}/cors`)
            .body(storageBucketCorsPutInputSchema)
    )
    .output(storageBucketCorsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const corsDeleteOps = standard.zod(
    z.object({ success: z.boolean() }),
    'storageBucketCorsDelete'
)

/** DELETE /storage/buckets/:bucketId/cors */
export const storageBucketCorsDeleteContract = corsDeleteOps
    .delete({ idFieldName: 'bucketId' })
    .summary('Remove the bucket CORS configuration')
    .input((b) => b.params((p) => p`/${p('bucketId', z.uuid())}/cors`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const lifecycleOps = standard.zod(
    storageBucketLifecycleViewSchema,
    'storageBucketLifecycle'
)

/** GET /storage/buckets/:bucketId/lifecycle */
export const storageBucketLifecycleGetContract = lifecycleOps
    .read({ idFieldName: 'bucketId' })
    .summary('Read the bucket lifecycle/retention configuration')
    .input((b) => b.params((p) => p`/${p('bucketId', z.uuid())}/lifecycle`))
    .output(storageBucketLifecycleViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** PUT /storage/buckets/:bucketId/lifecycle */
export const storageBucketLifecyclePutContract = lifecycleOps
    .update({ idFieldName: 'bucketId' })
    .summary('Replace the bucket lifecycle/retention configuration')
    .input((b) =>
        b
            .params((p) => p`/${p('bucketId', z.uuid())}/lifecycle`)
            .body(storageBucketLifecyclePutInputSchema)
    )
    .output(storageBucketLifecycleViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const lifecycleDeleteOps = standard.zod(
    z.object({ success: z.boolean() }),
    'storageBucketLifecycleDelete'
)

/** DELETE /storage/buckets/:bucketId/lifecycle */
export const storageBucketLifecycleDeleteContract = lifecycleDeleteOps
    .delete({ idFieldName: 'bucketId' })
    .summary('Remove the bucket lifecycle configuration')
    .input((b) => b.params((p) => p`/${p('bucketId', z.uuid())}/lifecycle`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const usageOps = standard.zod(
    storageBucketUsageViewSchema,
    'storageBucketUsage'
)

/** GET /storage/buckets/:bucketId/usage */
export const storageBucketUsageContract = usageOps
    .read({ idFieldName: 'bucketId' })
    .summary('Read the latest totals and the measurement history')
    .input((b) =>
        b
            .params((p) => p`/${p('bucketId', z.uuid())}/usage`)
            .query(
                z.object({
                    limit: z.coerce.number().int().min(1).max(500).default(100),
                })
            )
    )
    .output(storageBucketUsageViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const measureOps = standard.zod(
    storageBucketUsageSchema,
    'storageBucketMeasure'
)

/** POST /storage/buckets/:bucketId/measure */
export const storageBucketMeasureContract = measureOps
    .create()
    .summary('Measure a bucket now and store a usage sample')
    .input((b) =>
        b
            .params((p) => p`/${p('bucketId', z.uuid())}/measure`)
            .body(z.object({}))
    )
    .output(storageBucketUsageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const measureAllOps = standard.zod(
    storageBucketMeasureAllResultSchema,
    'storageBucketMeasureAll'
)

/** POST /storage/buckets/measure — operator sweep over every measurable bucket. */
export const storageBucketMeasureAllContract = measureAllOps
    .create()
    .path('/measure')
    .summary('Measure every measurable bucket (operator)')
    .input((b) => b.body(z.object({})))
    .output(storageBucketMeasureAllResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const healthOps = standard.zod(storageBucketHealthSchema, 'storageBucketHealth')

/** GET /storage/buckets/:bucketId/health */
export const storageBucketHealthContract = healthOps
    .read({ idFieldName: 'bucketId' })
    .summary('Probe the backend bucket and record the derived status')
    .input((b) => b.params((p) => p`/${p('bucketId', z.uuid())}/health`))
    .output(storageBucketHealthSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const storageBucketContract = oc
    .meta(
        openapi({
            tags: ['Storage buckets'],
            prefix: '/storage/buckets',
        })
    )
    .router({
        list: storageBucketListContract,
        create: storageBucketCreateContract,
        get: storageBucketGetContract,
        delete: storageBucketDeleteContract,
        rotateCredentials: storageBucketRotateContract,
        presignGet: storageBucketPresignGetContract,
        presignPut: storageBucketPresignPutContract,
        cors: oc.router({
            get: storageBucketCorsGetContract,
            put: storageBucketCorsPutContract,
            delete: storageBucketCorsDeleteContract,
        }),
        lifecycle: oc.router({
            get: storageBucketLifecycleGetContract,
            put: storageBucketLifecyclePutContract,
            delete: storageBucketLifecycleDeleteContract,
        }),
        usage: storageBucketUsageContract,
        measure: storageBucketMeasureContract,
        measureAll: storageBucketMeasureAllContract,
        health: storageBucketHealthContract,
    })

export type StorageBucketContract = typeof storageBucketContract
