import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { containerMetricSamples } from './container-metrics'
import { devSessionEvents } from './dev-session'
import { terminalSessionEvents, terminalSessions } from './terminal-history'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const sqlOf = (suffix: string) => {
    const migration = migrations.find((candidate) =>
        candidate.name.endsWith(suffix)
    )
    return migration === undefined
        ? ''
        : readFileSync(migration.sqlPath, 'utf8')
}

const metricSql = sqlOf('_0313_container_metric_history')
const historySql = sqlOf('_0314_terminal_and_dev_session_history')

describe('0313 container metric history migration', () => {
    it('creates the table and indexes idempotently with statement breakpoints', () => {
        expect(metricSql).toContain(
            'CREATE TABLE IF NOT EXISTS "container_metric_samples"'
        )
        expect(metricSql).toContain(
            'CREATE INDEX IF NOT EXISTS "container_metric_samples_container_sampled_idx"'
        )
        expect(metricSql).toContain(
            'CREATE INDEX IF NOT EXISTS "container_metric_samples_sampled_at_idx"'
        )
        expect(metricSql).toContain('--> statement-breakpoint')
    })

    it('matches the Drizzle table columns and indexes', () => {
        const config = getTableConfig(containerMetricSamples)
        expect(config.name).toBe('container_metric_samples')
        expect(config.columns.map((column) => column.name).sort()).toEqual([
            'container_id',
            'container_name',
            'cpu',
            'created_at',
            'id',
            'io_read_kb',
            'io_write_kb',
            'memory',
            'network_rx_kb',
            'network_tx_kb',
            'node_id',
            'sampled_at',
        ])
        expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
            [
                'container_metric_samples_container_sampled_idx',
                'container_metric_samples_sampled_at_idx',
            ]
        )
    })
})

describe('0314 durable terminal and dev-session history migration', () => {
    it('creates terminal tables and indexes idempotently', () => {
        expect(historySql).toContain(
            'CREATE TABLE IF NOT EXISTS "terminal_sessions"'
        )
        expect(historySql).toContain(
            'CREATE TABLE IF NOT EXISTS "terminal_session_events"'
        )
        expect(historySql).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "terminal_session_events_session_sequence_uq"'
        )
        expect(historySql).toContain(
            'CREATE INDEX IF NOT EXISTS "terminal_session_events_session_id_idx"'
        )
        expect(historySql).toContain('--> statement-breakpoint')
    })

    it('re-adds named checks idempotently and extends dev_session_events types', () => {
        expect(historySql).toContain(
            'DROP CONSTRAINT IF EXISTS "terminal_sessions_status_check"'
        )
        expect(historySql).toContain(
            'DROP CONSTRAINT IF EXISTS "terminal_session_events_type_check"'
        )
        expect(historySql).toContain(
            'DROP CONSTRAINT IF EXISTS "dev_session_events_event_type_check"'
        )
        expect(historySql).toContain("'command'")
        expect(historySql).toContain("'exit'")
    })

    it('matches the Drizzle table columns and checks', () => {
        const sessions = getTableConfig(terminalSessions)
        expect(sessions.name).toBe('terminal_sessions')
        expect(sessions.columns.map((column) => column.name).sort()).toEqual([
            'close_reason',
            'closed_at',
            'container_id',
            'created_at',
            'latest_sequence',
            'node_id',
            'opened_at',
            'opened_by_user_id',
            'session_id',
            'shell',
            'status',
            'user',
            'working_dir',
        ])
        const events = getTableConfig(terminalSessionEvents)
        expect(events.name).toBe('terminal_session_events')
        expect(events.columns.map((column) => column.name).sort()).toEqual([
            'created_at',
            'data',
            'exit_code',
            'id',
            'occurred_at',
            'redacted',
            'sequence',
            'session_id',
            'truncated',
            'type',
        ])
        expect(events.indexes.map((index) => index.config.name).sort()).toEqual(
            [
                'terminal_session_events_session_id_idx',
                'terminal_session_events_session_sequence_uq',
            ]
        )
        const devEvents = getTableConfig(devSessionEvents)
        expect(devEvents.name).toBe('dev_session_events')
    })
})
