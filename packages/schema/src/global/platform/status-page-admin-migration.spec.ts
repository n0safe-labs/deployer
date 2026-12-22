import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    statusPageSubscriberAdminEvents,
    statusPageSubscriberSuppressions,
} from './status-page-admin'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0365_status_page_subscribers_admin')
)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
    }))
const indexesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((index) => ({
        name: index.config.name,
        unique: index.config.unique,
        columns: index.config.columns.map(
            (column) => (column as { name?: string }).name
        ),
    }))
const checksOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((entry) => entry.name)

describe('0365 status-page subscriber admin migration', () => {
    it('ships in global order after 0357 with unique slots', () => {
        expect(migration).toBeDefined()
        expect(migration?.name).toBe(
            '20261216020600_0365_status_page_subscribers_admin'
        )
        expect(raw).toContain('--> statement-breakpoint')
        expect(raw).toContain('CREATE TABLE IF NOT EXISTS')
        expect(raw).toContain('CREATE INDEX IF NOT EXISTS')
        expect(raw).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
        const names = migrations.map((candidate) => candidate.name)
        const of = (suffix: string) =>
            names.findIndex((name) => name.endsWith(suffix))
        expect(of('_0365_status_page_subscribers_admin')).toBeGreaterThan(
            of('_0357_runtime_log_retention')
        )
        expect(new Set(names).size).toBe(names.length)
    })

    it('creates suppressions and admin events with constraints, indexes and FKs', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "status_page_subscriber_suppressions"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "status_page_subscriber_admin_events"'
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "status_page_subscriber_suppressions_page_channel_hash_uidx" ON "status_page_subscriber_suppressions" ("status_page_id", "channel", "address_hash")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "status_page_subscriber_suppressions_page_created_idx" ON "status_page_subscriber_suppressions" ("status_page_id", "created_at" DESC)`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "status_page_subscriber_admin_events_page_created_idx" ON "status_page_subscriber_admin_events" ("status_page_id", "created_at" DESC)`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "status_page_subscriber_admin_events_subscriber_created_idx" ON "status_page_subscriber_admin_events" ("subscriber_id", "created_at" DESC)`
        )
        expect(flat).toContain(
            `CONSTRAINT "status_page_subscriber_suppressions_channel_check" CHECK ("channel" IN ('email', 'webhook'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "status_page_subscriber_suppressions_address_hash_check" CHECK ("address_hash" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `CONSTRAINT "status_page_subscriber_suppressions_reason_check" CHECK (char_length("reason") <= 500)`
        )
        expect(flat).toContain(
            `CONSTRAINT "status_page_subscriber_admin_events_action_check" CHECK ("action" IN ('verify', 'remove', 'resend_confirmation', 'suppress', 'unsuppress'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "status_page_subscriber_admin_events_detail_check" CHECK (jsonb_typeof("detail") = 'object' AND pg_column_size("detail") <= 4096)`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("status_page_id") REFERENCES "status_pages"("id") ON DELETE CASCADE`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("subscriber_id") REFERENCES "status_page_subscribers"("id") ON DELETE SET NULL`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL`
        )
    })

    it('mirrors the Drizzle tables, columns, indexes and checks', () => {
        expect(getTableConfig(statusPageSubscriberSuppressions).name).toBe(
            'status_page_subscriber_suppressions'
        )
        expect(getTableConfig(statusPageSubscriberAdminEvents).name).toBe(
            'status_page_subscriber_admin_events'
        )
        expect(
            columnsOf(statusPageSubscriberSuppressions).map(
                (column) => column.name
            )
        ).toEqual([
            'id',
            'status_page_id',
            'channel',
            'address_hash',
            'address_hint',
            'reason',
            'created_by',
            'created_at',
            'updated_at',
        ])
        expect(
            columnsOf(statusPageSubscriberAdminEvents).map(
                (column) => column.name
            )
        ).toEqual([
            'id',
            'status_page_id',
            'subscriber_id',
            'action',
            'actor_user_id',
            'detail',
            'created_at',
        ])
        expect(indexesOf(statusPageSubscriberSuppressions)).toEqual(
            expect.arrayContaining([
                {
                    name: 'status_page_subscriber_suppressions_page_channel_hash_uidx',
                    unique: true,
                    columns: ['status_page_id', 'channel', 'address_hash'],
                },
                {
                    name: 'status_page_subscriber_suppressions_page_created_idx',
                    unique: false,
                    columns: ['status_page_id', 'created_at'],
                },
            ])
        )
        expect(indexesOf(statusPageSubscriberAdminEvents)).toEqual(
            expect.arrayContaining([
                {
                    name: 'status_page_subscriber_admin_events_page_created_idx',
                    unique: false,
                    columns: ['status_page_id', 'created_at'],
                },
                {
                    name: 'status_page_subscriber_admin_events_subscriber_created_idx',
                    unique: false,
                    columns: ['subscriber_id', 'created_at'],
                },
            ])
        )
        expect(checksOf(statusPageSubscriberSuppressions)).toEqual(
            expect.arrayContaining([
                'status_page_subscriber_suppressions_channel_check',
                'status_page_subscriber_suppressions_address_hash_check',
                'status_page_subscriber_suppressions_reason_check',
            ])
        )
        expect(checksOf(statusPageSubscriberAdminEvents)).toEqual(
            expect.arrayContaining([
                'status_page_subscriber_admin_events_action_check',
                'status_page_subscriber_admin_events_detail_check',
                'status_page_subscriber_admin_events_actor_check',
            ])
        )
    })
})
