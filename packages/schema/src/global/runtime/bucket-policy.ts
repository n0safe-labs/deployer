import {
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { storageBuckets } from '../platform/storage-bucket'

/**
 * Bucket access policy and credential ledger (C08).
 *
 * ── POLICY IS RECORDED ONLY AFTER THE BACKEND ACCEPTED IT ───────────────────
 * `bucket_policies` is not a wish list. The runtime signs the real
 * `PUT <bucket>?policy`, and writes `status: 'applied'` only after a 2xx. A
 * failure is visible as `status: 'failed'` with a bounded, credential-free
 * `lastError`, so a screen never shows an unapplied policy as the bucket's
 * access rule.
 *
 * ── WHY THE VERSION ─────────────────────────────────────────────────────────
 * `version` increments on every accepted change (including a removal) so a
 * screen can tell that the document it read is stale. A failed attempt does not
 * advance it: nothing changed on the backend.
 *
 * ── THE CREDENTIAL TABLE HAS NO SECRET COLUMN ───────────────────────────────
 * `bucket_credentials` is the rotation ledger: which access key ids were
 * issued, by whom, and whether they are active/revoked/expired. The sealed
 * secret stays the bucket row's write-only `secret_access_key_sealed`; this
 * table deliberately holds no secret material, so a list read cannot leak one
 * even if it is mis-wired. `metadata` is non-secret bookkeeping only.
 */

export const bucketVisibilityEnum = pgEnum('bucket_visibility', [
    'private',
    'public-read',
])
export type BucketVisibility = (typeof bucketVisibilityEnum.enumValues)[number]

export const bucketPolicyStatusEnum = pgEnum('bucket_policy_status', [
    'pending',
    'applied',
    'failed',
    'removed',
])
export type BucketPolicyStatus =
    (typeof bucketPolicyStatusEnum.enumValues)[number]

export const bucketPolicies = pgTable(
    'bucket_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        bucketId: uuid('bucket_id')
            .notNull()
            .references(() => storageBuckets.id, { onDelete: 'cascade' }),
        /** `public-read` implies the standard GetObject allow when no doc is supplied. */
        visibility: bucketVisibilityEnum('visibility')
            .notNull()
            .default('private'),
        /**
         * The exact policy document the backend accepted, or the document a
         * failed attempt tried to apply. Null means "no bucket policy" (the
         * backend default: private).
         */
        policy: jsonb('policy').$type<Record<string, unknown> | null>(),
        status: bucketPolicyStatusEnum('status').notNull().default('pending'),
        /** Advanced only by an accepted apply or removal. */
        version: integer('version').notNull().default(0),
        /** A bounded sentence; never a credential or a raw backend body. */
        lastError: text('last_error'),
        appliedAt: timestamp('applied_at', { withTimezone: true }),
        /** The user id that sent the accepted request. */
        appliedBy: text('applied_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        // One policy row per bucket: a second row would make the effective rule ambiguous.
        uniqueIndex('bucket_policies_bucket_id_key').on(table.bucketId),
    ]
)

export type BucketPolicyRow = typeof bucketPolicies.$inferSelect
export type BucketPolicyInsert = typeof bucketPolicies.$inferInsert

export const bucketCredentialOriginEnum = pgEnum('bucket_credential_origin', [
    'minio-sts',
    'operator',
])
export type BucketCredentialOrigin =
    (typeof bucketCredentialOriginEnum.enumValues)[number]

export const bucketCredentialStatusEnum = pgEnum('bucket_credential_status', [
    'active',
    'revoked',
    'expired',
])
export type BucketCredentialStatus =
    (typeof bucketCredentialStatusEnum.enumValues)[number]

export const bucketCredentials = pgTable(
    'bucket_credentials',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        bucketId: uuid('bucket_id')
            .notNull()
            .references(() => storageBuckets.id, { onDelete: 'cascade' }),
        /** Safe to show; the secret is never stored here. */
        accessKeyId: text('access_key_id').notNull(),
        status: bucketCredentialStatusEnum('status')
            .notNull()
            .default('active'),
        /** `minio-sts` is minted by MinIO STS; `operator` is an external-IAM key. */
        origin: bucketCredentialOriginEnum('origin').notNull(),
        issuedAt: timestamp('issued_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        /** Null when the issuer exposes no expiry (the runtime does not today). */
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        /** The user id that rotated the credential in. */
        issuedBy: text('issued_by'),
        /** Non-secret bookkeeping (rotation reason, previous key id, …). */
        metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        // One ledger row per access key id per bucket.
        uniqueIndex('bucket_credentials_bucket_access_key_key').on(
            table.bucketId,
            table.accessKeyId
        ),
        // The credentials panel lists one bucket's active/revoked history.
        index('bucket_credentials_bucket_status_idx').on(
            table.bucketId,
            table.status
        ),
    ]
)

export type BucketCredentialRow = typeof bucketCredentials.$inferSelect
export type BucketCredentialInsert = typeof bucketCredentials.$inferInsert
