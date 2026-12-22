import {
    bigint,
    boolean,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * Managed object-storage buckets.
 *
 * ── WHY A BUCKET IS A ROW, NOT A STORAGE BINDING ─────────────────────────────
 * A service's `s3` storage binding used to be silently materialised as a local
 * Docker/Swarm volume. A bucket is a real resource with its own lifecycle
 * (create → ready → degraded/failed → delete), its own credentials and its own
 * metering; it must therefore be provisioned once and referenced by many
 * deployments. The row is the record of what was actually created, so a failed
 * provisioning attempt never looks like a successful one.
 *
 * ── SECRETS ARE WRITE-ONLY ───────────────────────────────────────────────────
 * `secret_access_key_sealed` is an `encryptedText` column. No read model selects
 * it; the internal credential reader is the only query that opens it, and a
 * response carries the access key id plus `hasSecret` only.
 *
 * ── project_id HAS NO FOREIGN KEY ────────────────────────────────────────────
 * The project table lives in the project service's schema. A null project is a
 * platform/global bucket; a non-null id is the owning project, checked by the
 * runtime before a project deployment may bind to it.
 */
export type StorageBucketBackend = 'minio' | 'external-s3'
export type StorageBucketStatus =
    'provisioning' | 'ready' | 'degraded' | 'failed' | 'deleting'

export type StorageBucketCorsRule = {
    id?: string
    allowedOrigins: string[]
    allowedMethods: ('GET' | 'PUT' | 'POST' | 'DELETE' | 'HEAD')[]
    allowedHeaders?: string[]
    exposeHeaders?: string[]
    maxAgeSeconds?: number
}

export type StorageBucketLifecycleRule = {
    id?: string
    prefix?: string
    enabled?: boolean
    expirationDays: number
}

export const storageBuckets = pgTable(
    'storage_buckets',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Null for a platform/global bucket; no FK because projects are another service's table. */
        projectId: uuid('project_id'),
        /** The managed name of this bucket, unique across the platform. */
        name: text('name').notNull(),
        backend: text('backend', {
            enum: ['minio', 'external-s3'],
        }).notNull(),
        /** The internal service endpoint used for provisioning and metering. */
        endpoint: text('endpoint').notNull(),
        region: text('region').notNull(),
        /** The name the backend actually holds; `name` is the platform-facing unique name. */
        bucketName: text('bucket_name').notNull(),
        /** Optional key namespace inside the bucket. */
        prefix: text('prefix'),
        forcePathStyle: boolean('force_path_style').notNull().default(true),
        /** The per-bucket access key id; safe to show, never the secret. */
        accessKeyId: text('access_key_id').notNull(),
        /**
         * The sealed credential material. Write-only: stored as one envelope
         * (`{"secretAccessKey":"…","sessionToken":"…"}`) so a temporary MinIO
         * credential's session token travels with its secret, and no read model
         * ever selects the column.
         */
        secretAccessKeySealed: encryptedText(
            'secret_access_key_sealed'
        ).notNull(),
        /** Access key ids replaced by a rotation; the service refuses to hand them out. */
        revokedAccessKeyIds: jsonb('revoked_access_key_ids')
            .$type<string[]>()
            .notNull()
            .default([]),
        status: text('status', {
            enum: ['provisioning', 'ready', 'degraded', 'failed', 'deleting'],
        }).notNull(),
        cors: jsonb('cors').$type<StorageBucketCorsRule[]>(),
        lifecycle: jsonb('lifecycle').$type<StorageBucketLifecycleRule[]>(),
        /** Retention in days; a positive value is also expressed as a lifecycle rule. */
        retentionDays: integer('retention_days'),
        sizeBytes: bigint('size_bytes', { mode: 'number' })
            .notNull()
            .default(0),
        objectCount: bigint('object_count', { mode: 'number' })
            .notNull()
            .default(0),
        lastMeasuredAt: timestamp('last_measured_at', { withTimezone: true }),
        /** True when the latest measurement hit the listing cap: stored totals are a lower bound. */
        lastMeasureTruncated: boolean('last_measure_truncated')
            .notNull()
            .default(false),
        /** A bounded, credential-free sentence describing the last failure. */
        lastError: text('last_error'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('storage_buckets_name_key').on(table.name),
        index('storage_buckets_project_status_idx').on(
            table.projectId,
            table.status
        ),
    ]
)

/**
 * One metering observation per bucket. The latest totals also live on the
 * bucket row (so a list screen does not need a second query); the samples are
 * the history a usage chart reads, and are deleted with their bucket.
 */
export const storageBucketUsageSamples = pgTable(
    'storage_bucket_usage_samples',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        bucketId: uuid('bucket_id')
            .notNull()
            .references(() => storageBuckets.id, { onDelete: 'cascade' }),
        measuredAt: timestamp('measured_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
        objectCount: bigint('object_count', { mode: 'number' }).notNull(),
        /** True when this measurement stopped at the listing cap (totals are a lower bound). */
        truncated: boolean('truncated').notNull().default(false),
    },
    (table) => [
        index('storage_bucket_usage_samples_bucket_measured_idx').on(
            table.bucketId,
            table.measuredAt.desc()
        ),
    ]
)
