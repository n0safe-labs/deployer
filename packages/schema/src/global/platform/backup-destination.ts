import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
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
 * Managed backup destinations (0381, I03 feature 4).
 *
 * ── SECRETS ARE WRITE-ONLY ───────────────────────────────────────────────────
 * `credentials_sealed` is one `encryptedText` envelope holding only the
 * destination's secret material (`secretAccessKey`/session token for the
 * S3-compatible kinds, password/private key for SFTP). List/get/update
 * projections derive `hasCredential` from `credentials_sealed IS NOT NULL`
 * without selecting or decrypting the column; only the internal credential
 * reader used immediately before an adapter test or schedule upload opens it.
 * The access key id is an identifier, not a secret, and is stored plain so a
 * screen can show which key is configured.
 *
 * ── TENANT SCOPE ─────────────────────────────────────────────────────────────
 * `organization_id` is the plain-text tenant key every repository query filters
 * on. Destination names are unique per organization. A destination id from
 * another organization is hidden as 404 rather than revealed.
 *
 * ── TEST STATUS IS HONEST ────────────────────────────────────────────────────
 * A destination starts `untested`; only a real adapter test moves it to `ok` or
 * `failed`, and the reason is bounded and credential-free. A missing external
 * dependency is persisted as failed plus a typed refusal that names the
 * dependency and the manual path.
 */
export type BackupDestinationKind =
    's3' | 'r2' | 'b2' | 'minio' | 'nfs' | 'sftp'
export type BackupDestinationStatus = 'untested' | 'ok' | 'failed'
export type BackupDestinationTestResult = 'ok' | 'failed'

/**
 * The sealed credential envelope. Every field is optional because NFS carries
 * no credential and the S3-compatible kinds share the optional session token.
 * Parsed only in the repository credential reader.
 */
export type BackupDestinationCredentials = {
    readonly secretAccessKey?: string
    readonly sessionToken?: string
    readonly password?: string
    readonly privateKey?: string
    readonly passphrase?: string
}

export const backupDestinations = pgTable(
    'backup_destinations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary; plain text, no cross-service FK. */
        organizationId: text('organization_id').notNull(),
        name: text('name').notNull(),
        kind: text('kind').$type<BackupDestinationKind>().notNull(),
        /** S3-compatible origin (http/https URL). Null for nfs/sftp. */
        endpoint: text('endpoint'),
        region: text('region'),
        bucket: text('bucket'),
        prefix: text('prefix'),
        forcePathStyle: boolean('force_path_style').notNull().default(false),
        /** Safe identifier for S3-compatible credentials; never the secret. */
        accessKeyId: text('access_key_id'),
        /** NFS mount point on the node. */
        mountPath: text('mount_path'),
        /** SFTP host. */
        host: text('host'),
        port: integer('port'),
        username: text('username'),
        /** Key prefix/relative path inside an NFS mount or SFTP root. */
        remotePath: text('remote_path'),
        options: jsonb('options')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        /** Write-only sealed credential envelope. Never selected by a read model. */
        credentialsSealed: encryptedText('credentials_sealed'),
        status: text('status')
            .$type<BackupDestinationStatus>()
            .notNull()
            .default('untested'),
        lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
        lastTestResult:
            text('last_test_result').$type<BackupDestinationTestResult>(),
        /** Bounded, credential-free reason for the last failed test/refusal. */
        lastTestReason: text('last_test_reason'),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        /** Optimistic concurrency: every update names the version it read. */
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('backup_destinations_org_name_uidx').on(
            table.organizationId,
            table.name
        ),
        index('backup_destinations_org_kind_status_idx').on(
            table.organizationId,
            table.kind,
            table.status
        ),
        check(
            'backup_destinations_kind_check',
            sql`${table.kind} IN ('s3', 'r2', 'b2', 'minio', 'nfs', 'sftp')`
        ),
        check(
            'backup_destinations_status_check',
            sql`${table.status} IN ('untested', 'ok', 'failed')`
        ),
        check(
            'backup_destinations_last_test_result_check',
            sql`${table.lastTestResult} IS NULL OR ${table.lastTestResult} IN ('ok', 'failed')`
        ),
        check(
            'backup_destinations_status_result_check',
            sql`(
                (${table.status} = 'untested' AND ${table.lastTestResult} IS NULL)
                OR (${table.status} = 'ok' AND ${table.lastTestResult} = 'ok')
                OR (${table.status} = 'failed' AND ${table.lastTestResult} = 'failed')
            )`
        ),
        check(
            'backup_destinations_name_check',
            sql`char_length(${table.name}) BETWEEN 1 AND 120`
        ),
        check(
            'backup_destinations_endpoint_check',
            sql`${table.endpoint} IS NULL OR char_length(${table.endpoint}) BETWEEN 1 AND 2048`
        ),
        check(
            'backup_destinations_bucket_check',
            sql`${table.bucket} IS NULL OR char_length(${table.bucket}) BETWEEN 1 AND 255`
        ),
        check(
            'backup_destinations_prefix_check',
            sql`${table.prefix} IS NULL OR char_length(${table.prefix}) <= 1024`
        ),
        check(
            'backup_destinations_port_check',
            sql`${table.port} IS NULL OR (${table.port} BETWEEN 1 AND 65535)`
        ),
        check(
            'backup_destinations_options_object_check',
            sql`jsonb_typeof(${table.options}) = 'object' AND octet_length(${table.options}::text) <= 8192`
        ),
        check(
            'backup_destinations_last_test_reason_check',
            sql`${table.lastTestReason} IS NULL OR char_length(${table.lastTestReason}) <= 1024`
        ),
        check(
            'backup_destinations_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

/**
 * The platform backup schedule's bound managed destination.
 *
 * The platform schedule row is a singleton (`id = 'default'`), so the binding is
 * one row keyed by the same id. `organization_id` records which tenant's
 * destination was bound; read paths only expose a binding when it matches the
 * authenticated organization, so another tenant's binding is hidden.
 */
export const backupScheduleDestinationBindings = pgTable(
    'backup_schedule_destination_bindings',
    {
        /** Mirrors the singleton platform_backup_schedules.id. */
        scheduleId: text('schedule_id')
            .primaryKey()
            .notNull()
            .default('default'),
        organizationId: text('organization_id').notNull(),
        destinationId: uuid('destination_id').references(
            () => backupDestinations.id,
            { onDelete: 'set null' }
        ),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        check(
            'backup_schedule_destination_bindings_singleton_check',
            sql`${table.scheduleId} = 'default'`
        ),
        index('backup_schedule_destination_bindings_org_idx').on(
            table.organizationId
        ),
        index('backup_schedule_destination_bindings_destination_idx').on(
            table.destinationId
        ),
    ]
)

export type BackupDestinationRow = typeof backupDestinations.$inferSelect
export type BackupDestinationInsert = typeof backupDestinations.$inferInsert
export type BackupScheduleDestinationBindingRow =
    typeof backupScheduleDestinationBindings.$inferSelect
export type BackupScheduleDestinationBindingInsert =
    typeof backupScheduleDestinationBindings.$inferInsert
