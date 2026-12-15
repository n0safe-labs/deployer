import {
    boolean,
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

export const dockerImageLifecycleStateEnum = pgEnum(
    'docker_image_lifecycle_state',
    ['alive', 'deleted']
)

export const dockerImageSecurityScanStatusEnum = pgEnum(
    'docker_image_security_scan_status',
    ['completed', 'error']
)

export const dockerImageSecurityScans = pgTable(
    'docker_image_security_scans',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        imageId: text('image_id').notNull(),
        imageIdentifierNormalized: text(
            'image_identifier_normalized'
        ).notNull(),
        imageGeneration: integer('image_generation').notNull().default(1),
        vulnerabilities: jsonb('vulnerabilities')
            .$type<Record<string, unknown>[]>()
            .notNull(),
        scanSummary: jsonb('scan_summary')
            .$type<Record<string, unknown>>()
            .notNull(),
        scanStatus: dockerImageSecurityScanStatusEnum('scan_status')
            .notNull()
            .default('completed'),
        lastUpdated: timestamp('last_updated')
            .$defaultFn(() => new Date())
            .notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex(
            'docker_image_security_scans_identifier_generation_uidx'
        ).on(table.imageIdentifierNormalized, table.imageGeneration),
        index('docker_image_security_scans_image_idx').on(table.imageId),
        index('docker_image_security_scans_image_identifier_generation_idx').on(
            table.imageIdentifierNormalized,
            table.imageGeneration
        ),
        index('docker_image_security_scans_last_updated_idx').on(
            table.lastUpdated
        ),
    ]
)

export const dockerImageSecurityScanHistory = pgTable(
    'docker_image_security_scan_history',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        imageId: text('image_id').notNull(),
        imageIdentifierNormalized: text(
            'image_identifier_normalized'
        ).notNull(),
        imageGeneration: integer('image_generation').notNull().default(1),
        scanHash: text('scan_hash').notNull(),
        vulnerabilities: jsonb('vulnerabilities')
            .$type<Record<string, unknown>[]>()
            .notNull(),
        scanSummary: jsonb('scan_summary')
            .$type<Record<string, unknown>>()
            .notNull(),
        scanStatus: dockerImageSecurityScanStatusEnum('scan_status')
            .notNull()
            .default('completed'),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('docker_image_security_scan_history_scan_hash_uidx').on(
            table.scanHash
        ),
        index('docker_image_security_scan_history_identifier_idx').on(
            table.imageIdentifierNormalized
        ),
        index('docker_image_security_scan_history_generation_idx').on(
            table.imageIdentifierNormalized,
            table.imageGeneration
        ),
        index('docker_image_security_scan_history_created_idx').on(
            table.createdAt
        ),
        index('docker_image_security_scan_history_identifier_created_idx').on(
            table.imageIdentifierNormalized,
            table.createdAt
        ),
    ]
)

/**
 * F04: persisted image-scan lifecycle policy. The single row `id = 'fleet'` is written by
 * the BFF and read by the runtime; absence (or a pre-migration table) means defaults.
 */
export const dockerImageScanPolicies = pgTable('docker_image_scan_policies', {
    id: text('id').primaryKey(),
    rescanEnabled: boolean('rescan_enabled').default(true).notNull(),
    rescanMaxAgeHours: integer('rescan_max_age_hours').default(168).notNull(),
    historyRetentionDays: integer('history_retention_days')
        .default(30)
        .notNull(),
    historyMaxEntriesPerImage: integer('history_max_entries_per_image')
        .default(50)
        .notNull(),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
        .defaultNow()
        .notNull()
        .$onUpdate(() => new Date()),
    createdAt: timestamp('created_at', { withTimezone: true })
        .defaultNow()
        .notNull(),
})

export type DockerImageScanPolicyRow =
    typeof dockerImageScanPolicies.$inferSelect
export type NewDockerImageScanPolicyRow =
    typeof dockerImageScanPolicies.$inferInsert

export const dockerImageSecurityLifecycle = pgTable(
    'docker_image_security_lifecycle',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        imageIdentifierNormalized: text(
            'image_identifier_normalized'
        ).notNull(),
        currentGeneration: integer('current_generation').notNull().default(1),
        lifecycleState: dockerImageLifecycleStateEnum('lifecycle_state')
            .notNull()
            .default('alive'),
        firstSeenAt: timestamp('first_seen_at')
            .$defaultFn(() => new Date())
            .notNull(),
        lastSeenAt: timestamp('last_seen_at')
            .$defaultFn(() => new Date())
            .notNull(),
        deletedAt: timestamp('deleted_at'),
        revivedAt: timestamp('revived_at'),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('docker_image_security_lifecycle_identifier_uidx').on(
            table.imageIdentifierNormalized
        ),
        index('docker_image_security_lifecycle_state_idx').on(
            table.lifecycleState
        ),
        index('docker_image_security_lifecycle_last_seen_idx').on(
            table.lastSeenAt
        ),
    ]
)

/**
 * C10: the supply-chain record for a built image.
 *
 * One row per (image, digest, format): the SPDX document the builder persisted, plus the
 * cosign verdicts that were true when the image was built. The release manifest carries the
 * same evidence, so a dry-run can answer without this table; the row is what makes an SBOM
 * findable after the deployment row is pruned.
 */
export const dockerImageSbomStatusEnum = pgEnum('docker_image_sbom_status', [
    'generated',
    'failed',
    'skipped',
])

export const dockerImageCosignStatusEnum = pgEnum(
    'docker_image_cosign_status',
    ['verified', 'failed', 'unavailable', 'skipped']
)

export const dockerImageSboms = pgTable(
    'docker_image_sboms',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The deployment that produced the image; null for an adopted image. */
        deploymentId: uuid('deployment_id'),
        serviceId: uuid('service_id'),
        image: text('image').notNull(),
        digest: text('digest').notNull(),
        format: text('format').notNull().default('spdx-json'),
        document: jsonb('document').$type<Record<string, unknown>>().notNull(),
        documentSha256: text('document_sha256').notNull(),
        generator: text('generator').notNull(),
        packageCount: integer('package_count').notNull().default(0),
        sbomStatus: dockerImageSbomStatusEnum('sbom_status')
            .notNull()
            .default('generated'),
        sbomPath: text('sbom_path'),
        sbomReason: text('sbom_reason'),
        cosignStatus: dockerImageCosignStatusEnum('cosign_status')
            .notNull()
            .default('skipped'),
        cosignSignature: dockerImageCosignStatusEnum('cosign_signature')
            .notNull()
            .default('skipped'),
        cosignAttestation: dockerImageCosignStatusEnum('cosign_attestation')
            .notNull()
            .default('skipped'),
        cosignDetail: text('cosign_detail'),
        verifiedAt: timestamp('verified_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
    },
    (table) => [
        uniqueIndex('docker_image_sboms_image_digest_format_uidx').on(
            table.image,
            table.digest,
            table.format
        ),
        index('docker_image_sboms_deployment_idx').on(table.deploymentId),
        index('docker_image_sboms_service_idx').on(table.serviceId),
        index('docker_image_sboms_verified_idx').on(table.verifiedAt),
    ]
)
