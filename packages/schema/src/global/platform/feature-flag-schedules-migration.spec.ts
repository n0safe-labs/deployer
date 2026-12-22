import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    featureFlagApprovalDelegations,
    featureFlagChangeApprovals,
    featureFlagSchedules,
} from './feature-flag'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0352_feature_flag_schedules')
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

describe('0352 feature flag schedules migration', () => {
    it('ships in the global migration chain', () => {
        expect(migration?.name).toBe(
            '20261216015300_0352_feature_flag_schedules'
        )
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
        expect(rawSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
    })

    it('creates delegation, schedule and approval tables with constraints', () => {
        for (const table of [
            '"feature_flag_approval_delegations"',
            '"feature_flag_schedules"',
            '"feature_flag_change_approvals"',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
        }
        expect(flat).toContain(
            `"feature_flag_schedules_status_check" CHECK ("status" IN ('pending_approval', 'approved', 'applied', 'rejected', 'cancelled', 'refused'))`
        )
        expect(flat).toContain(
            `"feature_flag_schedules_base_row_version_check" CHECK ("base_row_version" >= 1)`
        )
        expect(flat).toContain(
            `"feature_flag_approval_delegations_scope_kind_check" CHECK ("scope_kind" IN ('organization', 'flag'))`
        )
        expect(flat).toContain(
            `"feature_flag_approval_delegations_window_check" CHECK ("expires_at" > "starts_at")`
        )
        expect(flat).toContain(
            `"feature_flag_change_approvals_decision_check" CHECK ("decision" IN ('approved', 'rejected'))`
        )
        expect(flat).toContain(
            `"feature_flag_change_approvals_schedule_id_feature_flag_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "feature_flag_schedules"("id") ON DELETE CASCADE`
        )
        expect(flat).toContain(
            `"feature_flag_change_approvals_delegation_id_feature_flag_approval_delegations_id_fk" FOREIGN KEY ("delegation_id") REFERENCES "feature_flag_approval_delegations"("id") ON DELETE SET NULL`
        )
        expect(flat).toContain(
            `"feature_flag_schedules_flag_id_feature_flags_id_fk" FOREIGN KEY ("flag_id") REFERENCES "feature_flags"("id") ON DELETE CASCADE`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "feature_flag_change_approvals_schedule_approver_uidx" ON "feature_flag_change_approvals" ("schedule_id", "approver_id")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "feature_flag_schedules_org_status_scheduled_idx" ON "feature_flag_schedules" ("organization_id", "status", "scheduled_for")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "feature_flag_schedules_org_flag_scheduled_idx" ON "feature_flag_schedules" ("organization_id", "flag_id", "scheduled_for")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "feature_flag_approval_delegations_org_delegate_expires_idx" ON "feature_flag_approval_delegations" ("organization_id", "delegate_id", "expires_at")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "feature_flag_approval_delegations_org_delegator_idx" ON "feature_flag_approval_delegations" ("organization_id", "delegator_id")`
        )
    })

    it('mirrors the Drizzle tables, checks and indexes', () => {
        expect(columnsOf(featureFlagSchedules)).toContainEqual({
            name: 'status',
            notNull: true,
        })
        expect(columnsOf(featureFlagSchedules)).toContainEqual({
            name: 'base_row_version',
            notNull: true,
        })
        expect(columnsOf(featureFlagSchedules)).toContainEqual({
            name: 'failure_code',
            notNull: false,
        })
        expect(columnsOf(featureFlagChangeApprovals)).toContainEqual({
            name: 'decision',
            notNull: true,
        })
        expect(columnsOf(featureFlagChangeApprovals)).toContainEqual({
            name: 'delegation_id',
            notNull: false,
        })
        expect(columnsOf(featureFlagApprovalDelegations)).toContainEqual({
            name: 'flag_id',
            notNull: false,
        })
        expect(checkNamesOf(featureFlagSchedules)).toEqual(
            expect.arrayContaining([
                'feature_flag_schedules_status_check',
                'feature_flag_schedules_base_row_version_check',
            ])
        )
        expect(checkNamesOf(featureFlagApprovalDelegations)).toEqual(
            expect.arrayContaining([
                'feature_flag_approval_delegations_scope_kind_check',
                'feature_flag_approval_delegations_scope_coherence_check',
                'feature_flag_approval_delegations_window_check',
                'feature_flag_approval_delegations_not_self_check',
            ])
        )
        expect(checkNamesOf(featureFlagChangeApprovals)).toContain(
            'feature_flag_change_approvals_decision_check'
        )
        expect(indexNamesOf(featureFlagChangeApprovals)).toContain(
            'feature_flag_change_approvals_schedule_approver_uidx'
        )
        expect(indexNamesOf(featureFlagSchedules)).toEqual(
            expect.arrayContaining([
                'feature_flag_schedules_org_status_scheduled_idx',
                'feature_flag_schedules_org_flag_scheduled_idx',
            ])
        )
        expect(indexNamesOf(featureFlagApprovalDelegations)).toEqual(
            expect.arrayContaining([
                'feature_flag_approval_delegations_org_delegate_expires_idx',
                'feature_flag_approval_delegations_org_delegator_idx',
            ])
        )
    })
})
