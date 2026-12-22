import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    heartbeatEvaluatorState,
    heartbeatMonitorEvents,
    heartbeatMonitors,
    heartbeatPings,
} from './heartbeat-monitor'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0356_heartbeat_monitors')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
    }))
const checkNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((entry) => entry.name)
const indexNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((entry) => entry.config.name)

describe('0356 heartbeat monitors migration', () => {
    it('ships in the global chain after 0352 and uses conditional DDL', () => {
        expect(migration?.name).toBe('20261216015700_0356_heartbeat_monitors')
        const names = migrations.map((entry) => entry.name)
        expect(
            names.findIndex((name) =>
                name.endsWith('_0352_feature_flag_schedules')
            )
        ).toBeLessThan(
            names.findIndex((name) => name.endsWith('_0356_heartbeat_monitors'))
        )
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
        expect(rawSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
        expect(rawSql).toContain('ON CONFLICT ("id") DO NOTHING')
    })

    it('creates monitors, pings, events and evaluator singleton with checks', () => {
        for (const table of [
            '"heartbeat_monitors"',
            '"heartbeat_pings"',
            '"heartbeat_monitor_events"',
            '"heartbeat_evaluator_state"',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
        }
        expect(flat).toContain(
            `"heartbeat_monitors_token_hash_uniq" ON "heartbeat_monitors" ("token_hash")`
        )
        expect(flat).toContain(
            `"heartbeat_monitors_org_name_uniq" ON "heartbeat_monitors" ("organization_id", "name")`
        )
        expect(flat).toContain(
            `"heartbeat_pings_monitor_received_idx" ON "heartbeat_pings" ("monitor_id", "received_at" DESC)`
        )
        expect(flat).toContain(
            `"heartbeat_monitor_events_dedupe_key_uniq" ON "heartbeat_monitor_events" ("dedupe_key")`
        )
        expect(flat).toContain(
            `"heartbeat_monitor_events_monitor_occurred_idx" ON "heartbeat_monitor_events" ("monitor_id", "occurred_at" DESC)`
        )
        expect(flat).toContain(
            `"heartbeat_monitors_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade`
        )
        expect(flat).toContain(
            `"heartbeat_monitors_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE cascade`
        )
        expect(flat).toContain(
            `"heartbeat_pings_monitor_id_heartbeat_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "heartbeat_monitors"("id") ON DELETE cascade`
        )
        expect(flat).toContain(
            `"heartbeat_monitor_events_monitor_id_heartbeat_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "heartbeat_monitors"("id") ON DELETE cascade`
        )
        expect(flat).toContain(
            `"heartbeat_monitors_interval_check" CHECK ("expected_interval_seconds" BETWEEN 1 AND 86400)`
        )
        expect(flat).toContain(
            `"heartbeat_monitors_grace_check" CHECK ("grace_seconds" BETWEEN 0 AND 86400)`
        )
        expect(flat).toContain(
            `"heartbeat_monitors_state_check" CHECK ("state" IN ('unknown', 'healthy', 'late', 'down'))`
        )
        expect(flat).toContain(
            `"heartbeat_monitors_status_check" CHECK ("status" IN ('active', 'paused', 'revoked'))`
        )
        expect(flat).toContain(
            `"heartbeat_monitor_events_kind_check" CHECK ("kind" IN ('ping', 'late', 'down', 'recovered', 'paused', 'resumed', 'created', 'updated', 'deleted', 'revoked'))`
        )
        expect(flat).toContain(
            `"heartbeat_evaluator_state_singleton_check" CHECK ("id" = 'default')`
        )
        expect(flat).toContain(
            `INSERT INTO "heartbeat_evaluator_state" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING`
        )
    })

    it('mirrors every column, check and index in Drizzle', () => {
        expect(columnsOf(heartbeatMonitors)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'organization_id', notNull: true },
                { name: 'project_id', notNull: false },
                { name: 'service_id', notNull: false },
                { name: 'name', notNull: true },
                { name: 'description', notNull: false },
                { name: 'expected_interval_seconds', notNull: true },
                { name: 'grace_seconds', notNull: true },
                { name: 'token_hash', notNull: true },
                { name: 'state', notNull: true },
                { name: 'status', notNull: true },
                { name: 'paused_at', notNull: false },
                { name: 'revoked_at', notNull: false },
                { name: 'last_ping_at', notNull: false },
                { name: 'last_state_changed_at', notNull: false },
                { name: 'created_by', notNull: false },
                { name: 'updated_by', notNull: false },
                { name: 'created_at', notNull: true },
                { name: 'updated_at', notNull: true },
            ])
        )
        expect(checkNamesOf(heartbeatMonitors)).toEqual(
            expect.arrayContaining([
                'heartbeat_monitors_name_check',
                'heartbeat_monitors_description_check',
                'heartbeat_monitors_interval_check',
                'heartbeat_monitors_grace_check',
                'heartbeat_monitors_token_hash_check',
                'heartbeat_monitors_state_check',
                'heartbeat_monitors_status_check',
                'heartbeat_monitors_status_coherence_check',
            ])
        )
        expect(indexNamesOf(heartbeatMonitors)).toEqual(
            expect.arrayContaining([
                'heartbeat_monitors_token_hash_uniq',
                'heartbeat_monitors_org_name_uniq',
                'heartbeat_monitors_org_status_idx',
            ])
        )

        expect(columnsOf(heartbeatPings)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'monitor_id', notNull: true },
                { name: 'received_at', notNull: true },
                { name: 'source', notNull: false },
                { name: 'user_agent', notNull: false },
            ])
        )
        expect(checkNamesOf(heartbeatPings)).toEqual(
            expect.arrayContaining([
                'heartbeat_pings_source_check',
                'heartbeat_pings_user_agent_check',
            ])
        )
        expect(indexNamesOf(heartbeatPings)).toContain(
            'heartbeat_pings_monitor_received_idx'
        )

        expect(columnsOf(heartbeatMonitorEvents)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'monitor_id', notNull: true },
                { name: 'kind', notNull: true },
                { name: 'previous_state', notNull: false },
                { name: 'next_state', notNull: false },
                { name: 'occurred_at', notNull: true },
                { name: 'detail', notNull: true },
                { name: 'dedupe_key', notNull: false },
            ])
        )
        expect(checkNamesOf(heartbeatMonitorEvents)).toEqual(
            expect.arrayContaining([
                'heartbeat_monitor_events_kind_check',
                'heartbeat_monitor_events_state_check',
                'heartbeat_monitor_events_detail_check',
                'heartbeat_monitor_events_dedupe_check',
            ])
        )
        expect(indexNamesOf(heartbeatMonitorEvents)).toEqual(
            expect.arrayContaining([
                'heartbeat_monitor_events_dedupe_key_uniq',
                'heartbeat_monitor_events_monitor_occurred_idx',
            ])
        )

        expect(columnsOf(heartbeatEvaluatorState)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'lease_owner', notNull: false },
                { name: 'lease_expires_at', notNull: false },
                { name: 'last_started_at', notNull: false },
                { name: 'last_finished_at', notNull: false },
                { name: 'last_success_at', notNull: false },
                { name: 'last_error', notNull: false },
                { name: 'evaluated_monitors', notNull: true },
                { name: 'transitions', notNull: true },
                { name: 'updated_at', notNull: true },
            ])
        )
        expect(checkNamesOf(heartbeatEvaluatorState)).toEqual(
            expect.arrayContaining([
                'heartbeat_evaluator_state_singleton_check',
                'heartbeat_evaluator_state_counts_check',
                'heartbeat_evaluator_state_lease_check',
                'heartbeat_evaluator_state_last_error_check',
            ])
        )
    })
})
