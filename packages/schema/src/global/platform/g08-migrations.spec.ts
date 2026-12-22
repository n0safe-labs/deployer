import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'
import { accessReviewReminder } from '../identity/access-review'
import { authAuditEvents } from '../identity/audit'
import { authzGrantConditions } from '../identity/authz-grant-conditions'

import { platformAuditEvents } from './platform-audit'
import { auditLegalHolds, retentionEnforcementRuns } from './retention'

import type {
    AuditLegalHoldStatus,
    RetentionEnforcementTrigger,
} from './retention'
import type {
    AccessReviewReminderInsert,
    AccessReviewReminderRow,
} from '../identity/access-review'
import type { AuthzGrantConditionKind } from '../identity/authz-grant-conditions'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const sqlOf = (suffix: string) => {
    const migration = migrations.find((candidate) =>
        candidate.name.endsWith(suffix)
    )
    return migration === undefined
        ? ''
        : readFileSync(migration.sqlPath, 'utf8')
}
const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const holdSql = sqlOf('_0303_audit_legal_hold_governance')
const filterSql = sqlOf('_0304_auth_audit_filter_indexes')
const correlateSql = sqlOf('_0305_audit_correlation_enrichment')
const dryRunSql = sqlOf('_0306_retention_dry_run_trigger')
const governanceSql = sqlOf('_0307_access_governance_completion')

const slots = [
    '_0303_audit_legal_hold_governance',
    '_0304_auth_audit_filter_indexes',
    '_0305_audit_correlation_enrichment',
    '_0306_retention_dry_run_trigger',
    '_0307_access_governance_completion',
]

describe('G08 migration slots', () => {
    it('ships the five migrations in order between 0302 and 0313', () => {
        const names = migrations.map((migration) => migration.name)
        const baseIndex = names.findIndex((name) =>
            name.endsWith('_0302_saved_view_organization_scope')
        )
        const nextIndex = names.findIndex((name) =>
            name.endsWith('_0313_container_metric_history')
        )
        const slotIndexes = slots.map((suffix) =>
            names.findIndex((name) => name.endsWith(suffix))
        )

        expect(baseIndex).toBeGreaterThanOrEqual(0)
        expect(nextIndex).toBeGreaterThan(baseIndex)
        for (const index of slotIndexes)
            expect(index).toBeGreaterThan(baseIndex)
        for (const index of slotIndexes) expect(index).toBeLessThan(nextIndex)
        expect(slotIndexes).toEqual([...slotIndexes].sort((a, b) => a - b))
        expect(new Set(slotIndexes).size).toBe(slots.length)
    })
})

describe('0303 audit legal hold governance migration', () => {
    const table = getTableConfig(auditLegalHolds)

    it('adds tenant scope and governance columns idempotently with the FK', () => {
        expect(holdSql).toContain(
            'ADD COLUMN IF NOT EXISTS "organization_id" text'
        )
        for (const column of [
            'requested_by',
            'approved_by',
            'approved_at',
            'rejected_by',
            'rejected_at',
            'rejection_reason',
            'status',
        ]) {
            expect(holdSql).toContain(`ADD COLUMN IF NOT EXISTS "${column}"`)
        }
        expect(holdSql).toContain(
            'ADD COLUMN IF NOT EXISTS "status" text DEFAULT \'active\' NOT NULL'
        )
        const compact = flat(holdSql)
        expect(compact).toContain(
            'DROP CONSTRAINT IF EXISTS "audit_legal_holds_organization_id_fk"'
        )
        expect(compact).toContain(
            'ADD CONSTRAINT "audit_legal_holds_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE'
        )
    })

    it('backfills existing holds before enforcing the workflow checks', () => {
        const compact = flat(holdSql)
        expect(compact).toContain(
            `UPDATE "audit_legal_holds" SET "status" = 'released' WHERE "released_at" IS NOT NULL`
        )
        expect(compact).toContain(`WHERE "status" IN ('active', 'released')`)
        expect(compact).toContain(
            `SET "requested_by" = COALESCE("requested_by", "created_by")`
        )
        expect(compact).toContain('ALTER COLUMN "requested_by" SET NOT NULL')
        expect(compact).toContain(
            'DROP CONSTRAINT IF EXISTS "audit_legal_holds_status_check"'
        )
        expect(compact).toContain(
            `ADD CONSTRAINT "audit_legal_holds_status_check" CHECK ("status" IN ('pending', 'active', 'rejected', 'released'))`
        )
        expect(compact).toContain(
            'DROP CONSTRAINT IF EXISTS "audit_legal_holds_governance_check"'
        )
        expect(compact).toContain(
            'ADD CONSTRAINT "audit_legal_holds_governance_check"'
        )
        expect(compact).toContain(`"status" = 'pending'`)
        expect(compact).toContain(`"status" = 'active'`)
        expect(compact).toContain(`"status" = 'released'`)
        expect(compact).toContain(`"status" = 'rejected'`)
        expect(compact).toContain('length(btrim("rejection_reason")) > 0')
        expect(compact).toContain(
            'CREATE INDEX IF NOT EXISTS "audit_legal_holds_org_scope_status_idx" ON "audit_legal_holds" ("organization_id", "scope", "status")'
        )
    })

    it('mirrors the columns, checks and index in Drizzle', () => {
        const columnNames = table.columns.map((column) => column.name)
        for (const column of [
            'organization_id',
            'requested_by',
            'approved_by',
            'approved_at',
            'rejected_by',
            'rejected_at',
            'rejection_reason',
            'status',
        ]) {
            expect(columnNames).toContain(column)
        }
        expect(
            table.columns.find((column) => column.name === 'organization_id')
                ?.notNull
        ).toBe(false)
        expect(
            table.columns.find((column) => column.name === 'requested_by')
                ?.notNull
        ).toBe(true)

        const checkNames = table.checks.map((item) => item.name)
        expect(checkNames).toContain('audit_legal_holds_status_check')
        expect(checkNames).toContain('audit_legal_holds_governance_check')
        for (const existing of [
            'audit_legal_holds_scope_check',
            'audit_legal_holds_subject_check',
            'audit_legal_holds_window_check',
            'audit_legal_holds_release_check',
            'audit_legal_holds_reason_check',
        ]) {
            expect(checkNames).toContain(existing)
        }
        expect(table.indexes.map((item) => item.config.name)).toContain(
            'audit_legal_holds_org_scope_status_idx'
        )

        const statuses: AuditLegalHoldStatus[] = [
            'pending',
            'active',
            'rejected',
            'released',
        ]
        expect(statuses).toHaveLength(4)
    })
})

describe('0304 auth audit filter indexes migration', () => {
    const table = getTableConfig(authAuditEvents)

    it('creates the result expression index and action/created composite', () => {
        const compact = flat(filterSql)
        expect(compact).toContain(
            'CREATE INDEX IF NOT EXISTS "auth_audit_events_result_created_idx" ON "auth_audit_events" ( (COALESCE("detail" ->> \'result\', \'success\')), "created_at" DESC )'
        )
        expect(compact).toContain(
            'CREATE INDEX IF NOT EXISTS "auth_audit_events_action_created_idx" ON "auth_audit_events" ("action", "created_at" DESC)'
        )
    })

    it('mirrors both indexes in Drizzle', () => {
        const indexNames = table.indexes.map((item) => item.config.name)
        expect(indexNames).toContain('auth_audit_events_result_created_idx')
        expect(indexNames).toContain('auth_audit_events_action_created_idx')
    })
})

describe('0305 audit correlation enrichment migration', () => {
    const platformTable = getTableConfig(platformAuditEvents)
    const authTable = getTableConfig(authAuditEvents)

    it('adds nullable correlation columns and partial indexes to both trails', () => {
        const compact = flat(correlateSql)
        for (const tableName of [
            'platform_audit_events',
            'auth_audit_events',
        ]) {
            for (const column of [
                'correlation_id',
                'request_id',
                'traceparent',
            ]) {
                expect(compact).toContain(
                    `ALTER TABLE "${tableName}" ADD COLUMN IF NOT EXISTS "${column}" text`
                )
                expect(compact).toContain(
                    `CREATE INDEX IF NOT EXISTS "${tableName}_${column}_idx" ON "${tableName}" ("${column}") WHERE "${column}" IS NOT NULL`
                )
            }
        }
    })

    it('mirrors the columns and indexes in Drizzle', () => {
        for (const table of [platformTable, authTable]) {
            const columns = table.columns.map((column) => column.name)
            for (const column of [
                'correlation_id',
                'request_id',
                'traceparent',
            ]) {
                expect(columns).toContain(column)
                expect(
                    table.columns.find((item) => item.name === column)?.notNull
                ).toBe(false)
                expect(table.indexes.map((item) => item.config.name)).toContain(
                    `${table.name}_${column}_idx`
                )
            }
        }
    })
})

describe('0306 retention dry run trigger migration', () => {
    const table = getTableConfig(retentionEnforcementRuns)

    it('re-adds the trigger check with dry_run', () => {
        const compact = flat(dryRunSql)
        expect(compact).toContain(
            'DROP CONSTRAINT IF EXISTS "retention_enforcement_runs_trigger_check"'
        )
        expect(compact).toContain(
            `ADD CONSTRAINT "retention_enforcement_runs_trigger_check" CHECK ("trigger" IN ('scheduled', 'manual', 'dry_run'))`
        )
    })

    it('exports the dry_run trigger and keeps the check in Drizzle', () => {
        expect(table.checks.map((item) => item.name)).toContain(
            'retention_enforcement_runs_trigger_check'
        )
        const triggers: RetentionEnforcementTrigger[] = [
            'scheduled',
            'manual',
            'dry_run',
        ]
        expect(triggers).toEqual(['scheduled', 'manual', 'dry_run'])
    })
})

describe('0307 access governance completion migration', () => {
    const conditionTable = getTableConfig(authzGrantConditions)
    const reminderTable = getTableConfig(accessReviewReminder)

    it('widens grant condition kinds', () => {
        const compact = flat(governanceSql)
        expect(compact).toContain(
            'DROP CONSTRAINT IF EXISTS "authz_grant_conditions_kind_check"'
        )
        for (const kind of ['cidr', 'ip-range', 'weekday']) {
            expect(compact).toContain(`'${kind}'`)
        }
        expect(conditionTable.checks.map((item) => item.name)).toContain(
            'authz_grant_conditions_kind_check'
        )
        const kinds: AuthzGrantConditionKind[] = [
            'owner',
            'environment',
            'time',
            'ip',
            'cidr',
            'ip-range',
            'weekday',
        ]
        expect(kinds).toHaveLength(7)
    })

    it('creates access_review_reminder with checks and index', () => {
        const compact = flat(governanceSql)
        expect(compact).toContain(
            'CREATE TABLE IF NOT EXISTS "access_review_reminder"'
        )
        for (const column of [
            'id',
            'campaign_id',
            'requested_by',
            'status',
            'dependency',
            'reason',
            'created_at',
        ]) {
            expect(compact).toContain(`"${column}"`)
        }
        expect(compact).toContain(
            'REFERENCES "access_review_campaign"("id") ON DELETE CASCADE'
        )
        expect(compact).toContain(`CHECK ("status" IN ('sent', 'refused'))`)
        expect(compact).toContain('CHECK (length(btrim("reason")) > 0)')
        expect(compact).toContain(
            `CHECK ("status" <> 'refused' OR "dependency" IS NOT NULL)`
        )
        expect(compact).toContain(
            'CREATE INDEX IF NOT EXISTS "access_review_reminder_campaign_created_idx" ON "access_review_reminder" ("campaign_id", "created_at")'
        )
    })

    it('mirrors the reminder table and types in Drizzle', () => {
        expect(reminderTable.name).toBe('access_review_reminder')
        expect(
            reminderTable.columns.map((column) => column.name).sort()
        ).toEqual([
            'campaign_id',
            'created_at',
            'dependency',
            'id',
            'reason',
            'requested_by',
            'status',
        ])
        expect(reminderTable.indexes.map((item) => item.config.name)).toEqual([
            'access_review_reminder_campaign_created_idx',
        ])
        expect(reminderTable.checks.map((item) => item.name).sort()).toEqual([
            'access_review_reminder_reason_check',
            'access_review_reminder_refused_dependency_check',
            'access_review_reminder_status_check',
        ])

        const insert: AccessReviewReminderInsert = {
            campaignId: '00000000-0000-0000-0000-000000000000',
            requestedBy: 'user',
            status: 'sent',
            reason: 'sent',
        }
        const row: AccessReviewReminderRow | undefined = undefined
        expect(insert.reason).toBe('sent')
        expect(row).toBeUndefined()
    })
})
