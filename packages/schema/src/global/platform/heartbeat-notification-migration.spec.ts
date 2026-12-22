import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { heartbeatNotificationDeliveries } from './heartbeat-notification'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0380_heartbeat_notification_deliveries')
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

describe('0380 heartbeat notification deliveries migration', () => {
    it('ships in the global chain after 0356 and uses conditional DDL', () => {
        expect(migration?.name).toBe(
            '20261216022100_0380_heartbeat_notification_deliveries'
        )
        const names = migrations.map((entry) => entry.name)
        expect(
            names.findIndex((name) => name.endsWith('_0356_heartbeat_monitors'))
        ).toBeLessThan(
            names.findIndex((name) =>
                name.endsWith('_0380_heartbeat_notification_deliveries')
            )
        )
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
        expect(rawSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
    })

    it('creates the ledger with dedupe keys, lease checks and bounded error', () => {
        expect(flat).toContain(
            `CREATE TABLE IF NOT EXISTS "heartbeat_notification_deliveries"`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_event_channel_uniq" ON "heartbeat_notification_deliveries" ("event_id", "channel_id")`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_unrouted_event_uniq" ON "heartbeat_notification_deliveries" ("event_id") WHERE "channel_id" IS NULL`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_delivery_event_uniq" ON "heartbeat_notification_deliveries" ("delivery_event_id")`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_org_monitor_created_idx" ON "heartbeat_notification_deliveries" ("organization_id", "monitor_id", "created_at" DESC)`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_status_due_idx" ON "heartbeat_notification_deliveries" ("status", "next_attempt_at")`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_claim_idx" ON "heartbeat_notification_deliveries" ("status", "next_attempt_at", "claim_expires_at")`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_monitor_id_heartbeat_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "heartbeat_monitors"("id") ON DELETE cascade`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_kind_check" CHECK ("kind" IN ('late', 'down', 'recovered', 'test'))`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_status_check" CHECK ("status" IN ('pending', 'delivered', 'failed', 'suppressed', 'not_configured'))`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_title_check" CHECK (char_length("title") BETWEEN 1 AND 500)`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_body_check" CHECK (char_length("body") <= 4000)`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_link_check" CHECK ("link" IS NULL OR char_length("link") <= 2000)`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_error_check" CHECK ("last_error" IS NULL OR char_length("last_error") <= 1000)`
        )
        expect(flat).toContain(
            `"heartbeat_notification_deliveries_claim_check" CHECK ( ("claim_owner" IS NULL AND "claim_expires_at" IS NULL) OR ("claim_owner" IS NOT NULL AND "claim_expires_at" IS NOT NULL) )`
        )
    })

    it('mirrors every column, check and index in Drizzle', () => {
        expect(columnsOf(heartbeatNotificationDeliveries)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'organization_id', notNull: true },
                { name: 'monitor_id', notNull: true },
                { name: 'event_id', notNull: true },
                { name: 'delivery_event_id', notNull: true },
                { name: 'kind', notNull: true },
                { name: 'channel_id', notNull: false },
                { name: 'route_id', notNull: false },
                { name: 'status', notNull: true },
                { name: 'title', notNull: true },
                { name: 'body', notNull: true },
                { name: 'link', notNull: false },
                { name: 'attempts', notNull: true },
                { name: 'next_attempt_at', notNull: false },
                { name: 'claim_owner', notNull: false },
                { name: 'claim_expires_at', notNull: false },
                { name: 'last_error', notNull: false },
                { name: 'status_code', notNull: false },
                { name: 'delivered_at', notNull: false },
                { name: 'occurred_at', notNull: true },
                { name: 'created_at', notNull: true },
                { name: 'updated_at', notNull: true },
            ])
        )
        expect(checkNamesOf(heartbeatNotificationDeliveries)).toEqual(
            expect.arrayContaining([
                'heartbeat_notification_deliveries_kind_check',
                'heartbeat_notification_deliveries_status_check',
                'heartbeat_notification_deliveries_title_check',
                'heartbeat_notification_deliveries_body_check',
                'heartbeat_notification_deliveries_link_check',
                'heartbeat_notification_deliveries_attempts_check',
                'heartbeat_notification_deliveries_error_check',
                'heartbeat_notification_deliveries_status_code_check',
                'heartbeat_notification_deliveries_claim_check',
            ])
        )
        expect(indexNamesOf(heartbeatNotificationDeliveries)).toEqual(
            expect.arrayContaining([
                'heartbeat_notification_deliveries_event_channel_uniq',
                'heartbeat_notification_deliveries_unrouted_event_uniq',
                'heartbeat_notification_deliveries_delivery_event_uniq',
                'heartbeat_notification_deliveries_org_monitor_created_idx',
                'heartbeat_notification_deliveries_status_due_idx',
                'heartbeat_notification_deliveries_claim_idx',
            ])
        )
    })
})
