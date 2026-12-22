import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    accessReviewReminderSettings,
    accessReviewReminderState,
    accessReviewReviewerAssignments,
} from './access-review-extension'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0364_access_review_reminders')
)
const sql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = sql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
    }))

const checkNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((entry) => entry.name)

const indexNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((entry) => entry.config.name)

describe('0364 access review reminders migration', () => {
    it('ships at slot 0364 after 0357 with a unique ordered name', () => {
        expect(migration?.name).toBe(
            '20261216020500_0364_access_review_reminders'
        )
        const names = migrations.map((entry) => entry.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const indexOf = (name: string) =>
            migrations.findIndex((candidate) => candidate.name.endsWith(name))
        expect(indexOf('_0364_access_review_reminders')).toBeGreaterThan(
            indexOf('_0357_runtime_log_retention')
        )
    })

    it('is idempotent and creates the three tables with constraints', () => {
        expect(sql).toContain('--> statement-breakpoint')
        expect(rawCount(sql, 'CREATE TABLE IF NOT EXISTS')).toBe(3)
        for (const table of [
            '"access_review_reminder_settings"',
            '"access_review_reminder_state"',
            '"access_review_reviewer_assignments"',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
        }
        expect(flat).toContain(
            `"access_review_reminder_settings_cadence_check" CHECK ("cadence_hours" between 1 and 168)`
        )
        expect(flat).toContain(
            `"access_review_reminder_settings_max_check" CHECK ("max_reminders_per_campaign" between 1 and 20)`
        )
        expect(flat).toContain(
            `"access_review_reminder_state_last_status_check" CHECK ("last_status" is null or "last_status" in ('sent', 'refused'))`
        )
        expect(flat).toContain(`"access_review_reminder_state_lease_check"`)
        expect(flat).toContain(
            `"access_review_reviewer_assignments_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `"access_review_reviewer_assignments_revoke_coherence_check"`
        )
        expect(flat).toContain(
            `"access_review_reviewer_assignments_campaign_id_access_review_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "access_review_campaign"("id") ON DELETE CASCADE`
        )
        expect(flat).toContain(
            `"access_review_reminder_state_campaign_id_access_review_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "access_review_campaign"("id") ON DELETE CASCADE`
        )
        expect(flat).toContain(
            `"access_review_reminder_settings_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "access_review_reminder_settings_org_uidx" ON "access_review_reminder_settings" ("organization_id")`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "access_review_reviewer_assignments_token_hash_uidx" ON "access_review_reviewer_assignments" ("token_hash")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "access_review_reviewer_assignments_campaign_created_idx" ON "access_review_reviewer_assignments" ("campaign_id", "created_at")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "access_review_reminder_state_org_lease_idx" ON "access_review_reminder_state" ("organization_id", "lease_expires_at")`
        )
    })

    it('mirrors the Drizzle tables, checks and indexes', () => {
        expect(columnsOf(accessReviewReminderSettings)).toEqual(
            expect.arrayContaining([
                { name: 'enabled', notNull: true },
                { name: 'cadence_hours', notNull: true },
                { name: 'max_reminders_per_campaign', notNull: true },
                { name: 'updated_by', notNull: true },
            ])
        )
        expect(columnsOf(accessReviewReminderState)).toEqual(
            expect.arrayContaining([
                { name: 'campaign_id', notNull: true },
                { name: 'organization_id', notNull: true },
                { name: 'last_attempt_at', notNull: false },
                { name: 'last_sent_at', notNull: false },
                { name: 'lease_owner', notNull: false },
                { name: 'lease_expires_at', notNull: false },
                { name: 'attempt_count', notNull: true },
                { name: 'sent_count', notNull: true },
            ])
        )
        expect(columnsOf(accessReviewReviewerAssignments)).toEqual(
            expect.arrayContaining([
                { name: 'campaign_id', notNull: true },
                { name: 'organization_id', notNull: true },
                { name: 'reviewer_user_id', notNull: true },
                { name: 'token_hash', notNull: true },
                { name: 'expires_at', notNull: true },
                { name: 'revoked_at', notNull: false },
                { name: 'revoked_by', notNull: false },
                { name: 'created_by', notNull: true },
            ])
        )
        expect(checkNamesOf(accessReviewReminderSettings)).toEqual(
            expect.arrayContaining([
                'access_review_reminder_settings_cadence_check',
                'access_review_reminder_settings_max_check',
                'access_review_reminder_settings_updated_by_check',
            ])
        )
        expect(checkNamesOf(accessReviewReminderState)).toEqual(
            expect.arrayContaining([
                'access_review_reminder_state_last_status_check',
                'access_review_reminder_state_attempt_count_check',
                'access_review_reminder_state_sent_count_check',
                'access_review_reminder_state_lease_check',
            ])
        )
        expect(checkNamesOf(accessReviewReviewerAssignments)).toEqual(
            expect.arrayContaining([
                'access_review_reviewer_assignments_token_hash_check',
                'access_review_reviewer_assignments_reviewer_user_check',
                'access_review_reviewer_assignments_created_by_check',
                'access_review_reviewer_assignments_revoke_coherence_check',
            ])
        )
        expect(indexNamesOf(accessReviewReminderSettings)).toContain(
            'access_review_reminder_settings_org_uidx'
        )
        expect(indexNamesOf(accessReviewReminderState)).toContain(
            'access_review_reminder_state_org_lease_idx'
        )
        expect(indexNamesOf(accessReviewReviewerAssignments)).toEqual(
            expect.arrayContaining([
                'access_review_reviewer_assignments_token_hash_uidx',
                'access_review_reviewer_assignments_campaign_created_idx',
                'access_review_reviewer_assignments_org_reviewer_idx',
            ])
        )
    })
})

function rawCount(source: string, needle: string): number {
    return source.split(needle).length - 1
}
