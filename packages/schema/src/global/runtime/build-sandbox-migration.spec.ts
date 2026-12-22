import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    buildAttestations,
    buildSandboxJobs,
    buildWorkers,
    type BuildAttestationInsert,
    type BuildAttestationRow,
    type BuildSandboxJobInsert,
    type BuildSandboxJobRow,
    type BuildWorkerInsert,
    type BuildWorkerRow,
} from './build-sandbox'

const MIGRATION_NAME = '20261216024300_0402_build_sandbox_pool'
const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find(
    (candidate) => candidate.name === MIGRATION_NAME
)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

const workersConfig = getTableConfig(buildWorkers)
const jobsConfig = getTableConfig(buildSandboxJobs)
const attestationsConfig = getTableConfig(buildAttestations)

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
    }))
const checksOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((entry) => entry.name)

describe('I07 0402 build sandbox pool migration', () => {
    it('ships in its own folder after 0367 with ordered unique names', () => {
        expect(migration).toBeDefined()
        expect(migration === undefined ? '' : basename(migration.sqlPath)).toBe(
            'migration.sql'
        )
        expect(
            migration === undefined ? '' : basename(dirname(migration.sqlPath))
        ).toBe(MIGRATION_NAME)
        expect(
            existsSync(
                `${dirname(dirname(migration?.sqlPath ?? ''))}/${MIGRATION_NAME}/migration.sql`
            )
        ).toBe(true)
        expect(raw).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const index = names.indexOf(MIGRATION_NAME)
        expect(
            names.findIndex((entry) => entry.endsWith('_0367_inbound_webhooks'))
        ).toBeLessThan(index)
    })

    it('creates build_workers with tenant, isolation and bounds checks idempotently', () => {
        expect(flat).toContain('CREATE TABLE IF NOT EXISTS "build_workers"')
        for (const column of [
            'id',
            'organization_id',
            'node_id',
            'member_kind',
            'display_name',
            'capabilities',
            'status',
            'rootless',
            'buildkit_version',
            'endpoint',
            'labels',
            'max_jobs',
            'active_jobs',
            'last_heartbeat_at',
            'created_at',
            'updated_at',
            'row_version',
        ]) {
            expect(flat).toContain(`"${column}"`)
        }
        expect(flat).toContain(
            '"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL'
        )
        expect(flat).toContain('"organization_id" text NOT NULL')
        expect(flat).toContain(
            '"member_kind" text DEFAULT \'builder\' NOT NULL'
        )
        expect(flat).toContain(
            '"capabilities" jsonb DEFAULT \'[]\'::jsonb NOT NULL'
        )
        expect(flat).toContain('"status" text DEFAULT \'offline\' NOT NULL')
        expect(flat).toContain('"rootless" boolean DEFAULT true NOT NULL')
        expect(flat).toContain('"labels" jsonb DEFAULT \'{}\'::jsonb NOT NULL')
        expect(flat).toContain('"max_jobs" integer DEFAULT 1 NOT NULL')
        expect(flat).toContain('"active_jobs" integer DEFAULT 0 NOT NULL')
        expect(flat).toContain('"row_version" integer DEFAULT 1 NOT NULL')
        expect(flat).toContain(
            `CONSTRAINT "build_workers_member_kind_check" CHECK ("member_kind" = 'builder')`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_workers_status_check" CHECK ("status" IN ('online', 'draining', 'offline', 'revoked'))`
        )
        expect(flat).toContain(
            'CONSTRAINT "build_workers_rootless_check" CHECK ("rootless" = true)'
        )
        expect(flat).toContain(
            `CONSTRAINT "build_workers_max_jobs_check" CHECK ("max_jobs" >= 1 AND "max_jobs" <= 64)`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_workers_active_jobs_check" CHECK ("active_jobs" >= 0 AND "active_jobs" <= "max_jobs")`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_workers_capabilities_check" CHECK (jsonb_typeof("capabilities") = 'array' AND jsonb_array_length("capabilities") <= 32)`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_workers_labels_check" CHECK (jsonb_typeof("labels") = 'object')`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_workers_node_id_check" CHECK (char_length("node_id") >= 1 AND char_length("node_id") <= 128)`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_workers_row_version_check" CHECK ("row_version" >= 1)`
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "build_workers_org_node_uidx" ON "build_workers" ("organization_id", "node_id")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "build_workers_org_status_idx" ON "build_workers" ("organization_id", "status")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "build_workers_capabilities_gin_idx" ON "build_workers" USING gin ("capabilities")'
        )
    })

    it('creates build_sandbox_jobs with unique attempt, worker FK and lease checks', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "build_sandbox_jobs"'
        )
        for (const column of [
            'id',
            'organization_id',
            'build_attempt_id',
            'service_id',
            'deployment_id',
            'worker_id',
            'status',
            'priority',
            'payload',
            'egress_policy',
            'lease_owner',
            'lease_expires_at',
            'attempts',
            'result',
            'error_code',
            'error_message',
            'created_at',
            'updated_at',
            'row_version',
        ]) {
            expect(flat).toContain(`"${column}"`)
        }
        expect(flat).toContain('"payload" jsonb NOT NULL')
        expect(flat).toContain('"egress_policy" jsonb NOT NULL')
        expect(flat).toContain(
            'FOREIGN KEY ("worker_id") REFERENCES "build_workers"("id") ON DELETE SET NULL'
        )
        expect(flat).toContain(
            `CONSTRAINT "build_sandbox_jobs_status_check" CHECK ("status" IN ('queued', 'dispatched', 'running', 'succeeded', 'failed', 'cancelled'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_sandbox_jobs_priority_check" CHECK ("priority" >= -1000 AND "priority" <= 1000)`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_sandbox_jobs_attempts_check" CHECK ("attempts" >= 0)`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_sandbox_jobs_payload_check" CHECK (jsonb_typeof("payload") = 'object')`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_sandbox_jobs_egress_policy_check" CHECK (jsonb_typeof("egress_policy") = 'object')`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_sandbox_jobs_lease_check" CHECK (("lease_owner" IS NULL AND "lease_expires_at" IS NULL) OR ("lease_owner" IS NOT NULL AND "lease_expires_at" IS NOT NULL))`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_sandbox_jobs_row_version_check" CHECK ("row_version" >= 1)`
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "build_sandbox_jobs_org_attempt_uidx" ON "build_sandbox_jobs" ("organization_id", "build_attempt_id")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "build_sandbox_jobs_org_status_created_idx" ON "build_sandbox_jobs" ("organization_id", "status", "created_at")'
        )
    })

    it('creates build_attestations with job cascade FK, hash check and unique job', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "build_attestations"'
        )
        for (const column of [
            'id',
            'organization_id',
            'job_id',
            'build_attempt_id',
            'statement',
            'statement_hash',
            'signer_key_id',
            'signer_public_key',
            'signature',
            'verified',
            'signed_at',
            'created_at',
        ]) {
            expect(flat).toContain(`"${column}"`)
        }
        expect(flat).toContain(
            'FOREIGN KEY ("job_id") REFERENCES "build_sandbox_jobs"("id") ON DELETE CASCADE'
        )
        expect(flat).toContain(
            `CONSTRAINT "build_attestations_statement_hash_check" CHECK ("statement_hash" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_attestations_statement_check" CHECK (jsonb_typeof("statement") = 'object')`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_attestations_signer_key_id_check" CHECK (char_length("signer_key_id") >= 1 AND char_length("signer_key_id") <= 256)`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_attestations_signer_public_key_check" CHECK (char_length("signer_public_key") >= 1 AND char_length("signer_public_key") <= 4096)`
        )
        expect(flat).toContain(
            `CONSTRAINT "build_attestations_signature_check" CHECK (char_length("signature") >= 1 AND char_length("signature") <= 2048)`
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "build_attestations_job_uidx" ON "build_attestations" ("job_id")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "build_attestations_org_created_idx" ON "build_attestations" ("organization_id", "created_at")'
        )
    })

    it('mirrors every Drizzle column, check, index and foreign key', () => {
        expect(workersConfig.name).toBe('build_workers')
        expect(columnsOf(buildWorkers).map((column) => column.name)).toEqual([
            'id',
            'organization_id',
            'node_id',
            'member_kind',
            'display_name',
            'capabilities',
            'status',
            'rootless',
            'buildkit_version',
            'endpoint',
            'labels',
            'max_jobs',
            'active_jobs',
            'last_heartbeat_at',
            'created_at',
            'updated_at',
            'row_version',
        ])
        expect(
            workersConfig.indexes.map((index) => index.config.name).sort()
        ).toEqual(
            [
                'build_workers_org_node_uidx',
                'build_workers_org_status_idx',
                'build_workers_capabilities_gin_idx',
            ].sort()
        )
        expect(
            workersConfig.indexes.find(
                (index) => index.config.name === 'build_workers_org_node_uidx'
            )?.config.unique
        ).toBe(true)
        expect(checksOf(buildWorkers).sort()).toEqual(
            [
                'build_workers_member_kind_check',
                'build_workers_status_check',
                'build_workers_rootless_check',
                'build_workers_max_jobs_check',
                'build_workers_active_jobs_check',
                'build_workers_capabilities_check',
                'build_workers_labels_check',
                'build_workers_node_id_check',
                'build_workers_row_version_check',
            ].sort()
        )

        expect(jobsConfig.name).toBe('build_sandbox_jobs')
        expect(
            columnsOf(buildSandboxJobs).map((column) => column.name)
        ).toEqual([
            'id',
            'organization_id',
            'build_attempt_id',
            'service_id',
            'deployment_id',
            'worker_id',
            'status',
            'priority',
            'payload',
            'egress_policy',
            'lease_owner',
            'lease_expires_at',
            'attempts',
            'result',
            'error_code',
            'error_message',
            'created_at',
            'updated_at',
            'row_version',
        ])
        expect(jobsConfig.foreignKeys.length).toBe(1)
        expect(
            jobsConfig.foreignKeys.some((fk) => fk.onDelete === 'set null')
        ).toBe(true)
        expect(
            jobsConfig.indexes.map((index) => index.config.name).sort()
        ).toEqual(
            [
                'build_sandbox_jobs_org_attempt_uidx',
                'build_sandbox_jobs_org_status_created_idx',
            ].sort()
        )
        expect(
            jobsConfig.indexes.find(
                (index) =>
                    index.config.name === 'build_sandbox_jobs_org_attempt_uidx'
            )?.config.unique
        ).toBe(true)
        expect(checksOf(buildSandboxJobs).sort()).toEqual(
            [
                'build_sandbox_jobs_status_check',
                'build_sandbox_jobs_priority_check',
                'build_sandbox_jobs_attempts_check',
                'build_sandbox_jobs_payload_check',
                'build_sandbox_jobs_egress_policy_check',
                'build_sandbox_jobs_lease_check',
                'build_sandbox_jobs_row_version_check',
            ].sort()
        )

        expect(attestationsConfig.name).toBe('build_attestations')
        expect(
            columnsOf(buildAttestations).map((column) => column.name)
        ).toEqual([
            'id',
            'organization_id',
            'job_id',
            'build_attempt_id',
            'statement',
            'statement_hash',
            'signer_key_id',
            'signer_public_key',
            'signature',
            'verified',
            'signed_at',
            'created_at',
        ])
        expect(attestationsConfig.foreignKeys.length).toBe(1)
        expect(
            attestationsConfig.foreignKeys.some(
                (fk) => fk.onDelete === 'cascade'
            )
        ).toBe(true)
        expect(
            attestationsConfig.indexes.map((index) => index.config.name).sort()
        ).toEqual(
            [
                'build_attestations_job_uidx',
                'build_attestations_org_created_idx',
            ].sort()
        )
        expect(
            attestationsConfig.indexes.find(
                (index) => index.config.name === 'build_attestations_job_uidx'
            )?.config.unique
        ).toBe(true)
        expect(checksOf(buildAttestations).sort()).toEqual(
            [
                'build_attestations_statement_hash_check',
                'build_attestations_statement_check',
                'build_attestations_signer_key_id_check',
                'build_attestations_signer_public_key_check',
                'build_attestations_signature_check',
            ].sort()
        )

        const worker: BuildWorkerInsert = {
            organizationId: 'org',
            nodeId: 'node-1',
            memberKind: 'builder',
        }
        const workerRow: BuildWorkerRow | undefined = undefined
        const job: BuildSandboxJobInsert = {
            organizationId: 'org',
            buildAttemptId: 'attempt-1',
            payload: {},
            egressPolicy: {},
        }
        const jobRow: BuildSandboxJobRow | undefined = undefined
        const attestation: BuildAttestationInsert = {
            organizationId: 'org',
            jobId: '11111111-1111-4111-8111-111111111111',
            buildAttemptId: 'attempt-1',
            statement: {},
            statementHash: 'a'.repeat(64),
            signerKeyId: 'key-1',
            signerPublicKey: 'public',
            signature: 'sig',
            signedAt: new Date(0),
        }
        const attestationRow: BuildAttestationRow | undefined = undefined
        expect(worker.nodeId).toBe('node-1')
        expect(workerRow).toBeUndefined()
        expect(job.buildAttemptId).toBe('attempt-1')
        expect(jobRow).toBeUndefined()
        expect(attestation.signerKeyId).toBe('key-1')
        expect(attestationRow).toBeUndefined()
    })
})
