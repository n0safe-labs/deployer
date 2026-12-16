import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    runbookActions,
    runbookApprovals,
    RUNBOOK_ACTION_KINDS,
} from './runbook'
import { serviceSchedules } from './schedule'

const migration = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
    (candidate) =>
        candidate.name.endsWith('_0317_schedule_placement_runbook_handlers')
)

const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => column.name)

const indexesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((index) => ({
        name: index.config.name,
        unique: index.config.unique,
        columns: index.config.columns.map(
            (column) => (column as { name?: string }).name
        ),
    }))

describe('0317 schedule placement and runbook handler migration', () => {
    it('ships in global migration order with statement breakpoints', () => {
        expect(migration).toBeDefined()
        expect(rawSql).toContain('--> statement-breakpoint')
        const names = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).map(
            (candidate) => candidate.name
        )
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    })

    it('adds the persisted placement column and schema field', () => {
        expect(flat).toContain(
            `ALTER TABLE "service_schedules" ADD COLUMN IF NOT EXISTS "placement" jsonb NOT NULL DEFAULT '{"provider":"docker"}'::jsonb`
        )
        expect(columnsOf(serviceSchedules)).toContain('placement')
    })

    it('widens the runbook action kind check and constants to approval and wait', () => {
        expect(RUNBOOK_ACTION_KINDS).toEqual([
            'restart',
            'redeploy',
            'scale',
            'rollback',
            'run_command',
            'webhook',
            'approval',
            'wait',
        ])
        expect(flat).toContain(
            'DROP CONSTRAINT IF EXISTS "runbook_actions_kind_check"'
        )
        expect(flat).toContain(
            `ADD CONSTRAINT "runbook_actions_kind_check" CHECK ("kind" IN ('restart', 'redeploy', 'scale', 'rollback', 'run_command', 'webhook', 'approval', 'wait'))`
        )
        expect(flat).toContain(`runbook_actions_kind_check`)
        const config = getTableConfig(runbookActions)
        expect(
            config.checks.some(
                (check) => check.name === 'runbook_actions_kind_check'
            )
        ).toBe(true)
    })

    it('adds action-scoped approvals and replaces the single unique run gate with partial indexes', () => {
        expect(flat).toContain(
            'ALTER TABLE "runbook_approvals" ADD COLUMN IF NOT EXISTS "action_run_id" uuid'
        )
        expect(flat).toContain(
            `ADD CONSTRAINT "runbook_approvals_action_run_id_fk" FOREIGN KEY ("action_run_id") REFERENCES "runbook_action_runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
        )
        expect(flat).toContain(
            'DROP INDEX IF EXISTS "runbook_approvals_run_uq"'
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "runbook_approvals_run_uq" ON "runbook_approvals" ("run_id") WHERE "action_run_id" IS NULL`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "runbook_action_approvals_action_run_uq" ON "runbook_approvals" ("action_run_id") WHERE "action_run_id" IS NOT NULL`
        )
        expect(columnsOf(runbookApprovals)).toContain('action_run_id')
        const indexes = indexesOf(runbookApprovals)
        expect(indexes).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    name: 'runbook_approvals_run_uq',
                    unique: true,
                    columns: ['run_id'],
                }),
                expect.objectContaining({
                    name: 'runbook_action_approvals_action_run_uq',
                    unique: true,
                    columns: ['action_run_id'],
                }),
            ])
        )
    })
})
