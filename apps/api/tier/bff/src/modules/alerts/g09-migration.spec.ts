import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import {
    alertDigestRetries,
    alertEvaluatorCredentialStatus,
    alertRuleSubjects,
} from '@deployer/schema/global/runtime/alert-evaluator'
import {
    LOG_SEARCH_ORG_SCOPE_CURSOR_INDEX,
    LOG_SEARCH_TRGM_INDEX,
    LOG_SEARCH_TSV_COLUMN,
    LOG_SEARCH_TSV_GIN_INDEX,
} from '@deployer/schema/global/runtime/log-search'
import {
    serviceMetricRollups,
    serviceMetricSamples,
} from '@deployer/schema/global/runtime/metric-sample'

const migrationPath = resolve(
    import.meta.dirname,
    '../../../../../../../packages/schema/migrations/global/20261216011200_0312_observability_alerting_completion/migration.sql'
)
const sql = readFileSync(migrationPath, 'utf8')
const flat = sql.replace(/\s+/g, ' ').trim()

describe('0312 observability/alerting completion migration', () => {
    it('creates service metric sample/rollup tables and indexes idempotently', () => {
        expect(sql).toContain(
            'CREATE TABLE IF NOT EXISTS "service_metric_samples"'
        )
        expect(sql).toContain(
            'CREATE TABLE IF NOT EXISTS "service_metric_rollups"'
        )
        expect(sql).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "service_metric_rollups_series_bucket_uniq"'
        )
        expect(sql).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "service_metric_samples_series_observed_uniq"'
        )
        expect(flat).toContain('"expires_at" timestamp with time zone NOT NULL')
        expect(sql).toContain('--> statement-breakpoint')
    })

    it('matches the Drizzle metric history table columns and indexes', () => {
        const samples = getTableConfig(serviceMetricSamples)
        expect(samples.name).toBe('service_metric_samples')
        expect(samples.columns.map((column) => column.name).sort()).toEqual([
            'environment',
            'expires_at',
            'id',
            'kind',
            'labels',
            'metric',
            'observed_at',
            'organization_id',
            'project_id',
            'received_at',
            'series_key',
            'service_id',
            'source',
            'value',
        ])
        expect(
            samples.indexes.map((index) => index.config.name).sort()
        ).toEqual([
            'service_metric_samples_expires_idx',
            'service_metric_samples_observed_idx',
            'service_metric_samples_scope_metric_observed_idx',
            'service_metric_samples_series_observed_uniq',
            'service_metric_samples_service_env_observed_idx',
        ])
        const rollups = getTableConfig(serviceMetricRollups)
        expect(rollups.name).toBe('service_metric_rollups')
        expect(rollups.columns.map((column) => column.name).sort()).toEqual([
            'avg_value',
            'bucket_seconds',
            'bucket_start',
            'computed_at',
            'environment',
            'expires_at',
            'id',
            'kind',
            'labels',
            'max_value',
            'metric',
            'min_value',
            'organization_id',
            'project_id',
            'samples',
            'series_key',
            'service_id',
            'source',
            'sum_value',
        ])
    })

    it('adds the guarded FTS generated column and trigram index for log search', () => {
        expect(sql).toContain(
            `ADD COLUMN IF NOT EXISTS "${LOG_SEARCH_TSV_COLUMN}" tsvector`
        )
        expect(sql).toContain(
            'GENERATED ALWAYS AS (to_tsvector(\'simple\', "message")) STORED'
        )
        expect(sql).toContain(
            `CREATE INDEX IF NOT EXISTS "${LOG_SEARCH_TSV_GIN_INDEX}"`
        )
        expect(sql).toContain('USING gin ("message_tsv")')
        expect(sql).toContain('CREATE EXTENSION IF NOT EXISTS pg_trgm')
        expect(sql).toContain(`"${LOG_SEARCH_TRGM_INDEX}"`)
        expect(sql).toContain('gin_trgm_ops')
        expect(sql).toContain(
            "IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm')"
        )
        expect(sql).toContain(
            `CREATE INDEX IF NOT EXISTS "${LOG_SEARCH_ORG_SCOPE_CURSOR_INDEX}"`
        )
    })

    it('extends rule/condition kind checks and backfills alert_rule_subjects including legacy platform.alert rules', () => {
        expect(flat).toContain(
            `CHECK ("condition_kind" IN ('event', 'metric', 'health', 'slo', 'budget', 'engine', 'database', 'node'))`
        )
        expect(flat).toContain(
            `CHECK ("kind" IN ('metric', 'health', 'slo', 'budget', 'engine', 'database', 'node'))`
        )
        expect(flat).toContain(
            `CHECK ("source" IN ('metric', 'health', 'slo', 'budget', 'engine', 'database', 'node'))`
        )
        expect(sql).toContain(
            'CREATE TABLE IF NOT EXISTS "alert_rule_subjects"'
        )
        expect(sql).toContain(
            "WHEN r.\"metric\" LIKE 'platform.alert.%' THEN 'platform_alert'"
        )
        expect(sql).toContain(
            'substring(r."metric" FROM \'^platform\\.alert\\.(.+)$\')'
        )
        expect(sql).toContain('ON CONFLICT ("rule_id") DO NOTHING')
        const subjects = getTableConfig(alertRuleSubjects)
        expect(subjects.name).toBe('alert_rule_subjects')
        expect(subjects.columns.map((column) => column.name).sort()).toEqual([
            'created_at',
            'platform_alert_code',
            'rule_id',
            'subject_kind',
            'updated_at',
        ])
    })

    it('creates credential status singleton and digest retry persistence tables', () => {
        expect(sql).toContain(
            'CREATE TABLE IF NOT EXISTS "alert_evaluator_credential_status"'
        )
        expect(flat).toContain(
            `CHECK ("status" IN ('configured', 'notChecked', 'denied'))`
        )
        expect(sql).toContain("'OBSERVABILITY_BACKGROUND_API_KEY'")
        expect(sql).toContain("'scripts/provision-observability-key.ts'")
        expect(sql).toContain(
            'CREATE TABLE IF NOT EXISTS "alert_digest_retries"'
        )
        expect(flat).toContain(
            `CHECK ("status" IN ('retrying', 'delivered', 'dead_letter'))`
        )
        expect(sql).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "alert_digest_retries_queue_row_uniq"'
        )
        expect(sql).toContain(
            'FOREIGN KEY ("digest_queue_id") REFERENCES "notification_digest_queue"("id") ON DELETE cascade'
        )
        expect(getTableConfig(alertEvaluatorCredentialStatus).name).toBe(
            'alert_evaluator_credential_status'
        )
        expect(
            getTableConfig(alertDigestRetries)
                .columns.map((column) => column.name)
                .sort()
        ).toEqual([
            'attempts',
            'channel_id',
            'created_at',
            'dead_lettered_at',
            'delivered_at',
            'digest_queue_id',
            'event_id',
            'id',
            'last_error',
            'max_attempts',
            'next_attempt_at',
            'status',
            'updated_at',
            'user_id',
        ])
    })
})
