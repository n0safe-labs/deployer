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

/**
 * I07 F5: isolated build sandbox pool (0402).
 *
 * A builder is a member kind of its own: it carries a rootless BuildKit worker
 * record, never control-plane credentials or the platform Docker socket. Jobs
 * are leased to one worker, fenced by `lease_owner` + `lease_expires_at`, and
 * a completed build is only accepted with a signed build attestation bound to
 * the job, attempt, worker node and egress policy.
 */

export type BuildWorkerMemberKind = 'builder'
export type BuildWorkerStatus = 'online' | 'draining' | 'offline' | 'revoked'
export type BuildSandboxJobStatus =
    'queued' | 'dispatched' | 'running' | 'succeeded' | 'failed' | 'cancelled'

export const buildWorkers = pgTable(
    'build_workers',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        nodeId: text('node_id').notNull(),
        memberKind: text('member_kind')
            .$type<BuildWorkerMemberKind>()
            .default('builder')
            .notNull(),
        displayName: text('display_name'),
        capabilities: jsonb('capabilities')
            .$type<string[]>()
            .default(sql`'[]'::jsonb`)
            .notNull(),
        status: text('status')
            .$type<BuildWorkerStatus>()
            .default('offline')
            .notNull(),
        rootless: boolean('rootless').default(true).notNull(),
        buildkitVersion: text('buildkit_version'),
        endpoint: text('endpoint'),
        labels: jsonb('labels')
            .$type<Record<string, string>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        maxJobs: integer('max_jobs').default(1).notNull(),
        activeJobs: integer('active_jobs').default(0).notNull(),
        lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        rowVersion: integer('row_version').default(1).notNull(),
    },
    (table) => [
        uniqueIndex('build_workers_org_node_uidx').on(
            table.organizationId,
            table.nodeId
        ),
        index('build_workers_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        index('build_workers_capabilities_gin_idx').using(
            'gin',
            table.capabilities
        ),
        check(
            'build_workers_member_kind_check',
            sql`${table.memberKind} = 'builder'`
        ),
        check(
            'build_workers_status_check',
            sql`${table.status} IN ('online', 'draining', 'offline', 'revoked')`
        ),
        check('build_workers_rootless_check', sql`${table.rootless} = true`),
        check(
            'build_workers_max_jobs_check',
            sql`${table.maxJobs} >= 1 AND ${table.maxJobs} <= 64`
        ),
        check(
            'build_workers_active_jobs_check',
            sql`${table.activeJobs} >= 0 AND ${table.activeJobs} <= ${table.maxJobs}`
        ),
        check(
            'build_workers_capabilities_check',
            sql`jsonb_typeof(${table.capabilities}) = 'array' AND jsonb_array_length(${table.capabilities}) <= 32`
        ),
        check(
            'build_workers_labels_check',
            sql`jsonb_typeof(${table.labels}) = 'object'`
        ),
        check(
            'build_workers_node_id_check',
            sql`char_length(${table.nodeId}) >= 1 AND char_length(${table.nodeId}) <= 128`
        ),
        check('build_workers_row_version_check', sql`${table.rowVersion} >= 1`),
    ]
)

export const buildSandboxJobs = pgTable(
    'build_sandbox_jobs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        buildAttemptId: text('build_attempt_id').notNull(),
        serviceId: text('service_id'),
        deploymentId: text('deployment_id'),
        workerId: uuid('worker_id').references(() => buildWorkers.id, {
            onDelete: 'set null',
        }),
        status: text('status')
            .$type<BuildSandboxJobStatus>()
            .default('queued')
            .notNull(),
        priority: integer('priority').default(0).notNull(),
        payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
        egressPolicy: jsonb('egress_policy')
            .$type<Record<string, unknown>>()
            .notNull(),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        attempts: integer('attempts').default(0).notNull(),
        result: jsonb('result').$type<Record<string, unknown>>(),
        errorCode: text('error_code'),
        errorMessage: text('error_message'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        rowVersion: integer('row_version').default(1).notNull(),
    },
    (table) => [
        uniqueIndex('build_sandbox_jobs_org_attempt_uidx').on(
            table.organizationId,
            table.buildAttemptId
        ),
        index('build_sandbox_jobs_org_status_created_idx').on(
            table.organizationId,
            table.status,
            table.createdAt
        ),
        check(
            'build_sandbox_jobs_status_check',
            sql`${table.status} IN ('queued', 'dispatched', 'running', 'succeeded', 'failed', 'cancelled')`
        ),
        check(
            'build_sandbox_jobs_priority_check',
            sql`${table.priority} >= -1000 AND ${table.priority} <= 1000`
        ),
        check('build_sandbox_jobs_attempts_check', sql`${table.attempts} >= 0`),
        check(
            'build_sandbox_jobs_payload_check',
            sql`jsonb_typeof(${table.payload}) = 'object'`
        ),
        check(
            'build_sandbox_jobs_egress_policy_check',
            sql`jsonb_typeof(${table.egressPolicy}) = 'object'`
        ),
        check(
            'build_sandbox_jobs_lease_check',
            sql`(${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL) OR (${table.leaseOwner} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL)`
        ),
        check(
            'build_sandbox_jobs_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export const buildAttestations = pgTable(
    'build_attestations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        jobId: uuid('job_id')
            .notNull()
            .references(() => buildSandboxJobs.id, { onDelete: 'cascade' }),
        buildAttemptId: text('build_attempt_id').notNull(),
        statement: jsonb('statement')
            .$type<Record<string, unknown>>()
            .notNull(),
        statementHash: text('statement_hash').notNull(),
        signerKeyId: text('signer_key_id').notNull(),
        signerPublicKey: text('signer_public_key').notNull(),
        signature: text('signature').notNull(),
        verified: boolean('verified').default(false).notNull(),
        signedAt: timestamp('signed_at', { withTimezone: true }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('build_attestations_job_uidx').on(table.jobId),
        index('build_attestations_org_created_idx').on(
            table.organizationId,
            table.createdAt
        ),
        check(
            'build_attestations_statement_hash_check',
            sql`${table.statementHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'build_attestations_statement_check',
            sql`jsonb_typeof(${table.statement}) = 'object'`
        ),
        check(
            'build_attestations_signer_key_id_check',
            sql`char_length(${table.signerKeyId}) >= 1 AND char_length(${table.signerKeyId}) <= 256`
        ),
        check(
            'build_attestations_signer_public_key_check',
            sql`char_length(${table.signerPublicKey}) >= 1 AND char_length(${table.signerPublicKey}) <= 4096`
        ),
        check(
            'build_attestations_signature_check',
            sql`char_length(${table.signature}) >= 1 AND char_length(${table.signature}) <= 2048`
        ),
    ]
)

export type BuildWorkerRow = typeof buildWorkers.$inferSelect
export type BuildWorkerInsert = typeof buildWorkers.$inferInsert
export type BuildSandboxJobRow = typeof buildSandboxJobs.$inferSelect
export type BuildSandboxJobInsert = typeof buildSandboxJobs.$inferInsert
export type BuildAttestationRow = typeof buildAttestations.$inferSelect
export type BuildAttestationInsert = typeof buildAttestations.$inferInsert
