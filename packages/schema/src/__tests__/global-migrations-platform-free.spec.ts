import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
    GLOBAL_MIGRATIONS_DIR,
    listGlobalMigrations,
    listServiceMigrations,
} from '../migrations'
import { applyEnumDdl } from './enum-ddl'

const PLATFORM_TABLES = [
    'app_config',
    'platform_plans',
    'retention_policies',
    'retention_enforcement_runs',
    'audit_legal_holds',
    'compliance_evidence_bundles',
    'dsar_requests',
    'app_instances',
    'platform_audit_events',
    'platform_audit_checkpoints',
    'schema_version',
    'seed_version',
    'core_event_streams',
    'core_event_logs',
    'control_plane_leases',
] as const

const executable = (sql: string): string =>
    sql
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('--'))
        .join('\n')

const tableToken = (table: string): string =>
    `(?:(?:"public"|public)\\s*\\.\\s*)?(?:"${table}"|\\b${table}\\b)`

const globalSql = executable(
    listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
        .map((migration) => readFileSync(migration.sqlPath, 'utf8'))
        .join('\n')
)

const GLOBAL_OPS_TABLES = [
    'job_queue_dead_letters',
    'job_queue_jobs',
    'job_queue_schedules',
] as const

const JOB_QUEUE_ENUMS = [
    'job_queue_dead_letter_reason',
    'job_queue_schedule_kind',
    'job_queue_status',
] as const

const SERVICE_SAMPLE_TABLES = [
    'projects',
    'user',
    'health_checks',
    'services',
    'environments',
    'deployments',
] as const

const createdTableNames = (sql: string): string[] =>
    [
        ...sql.matchAll(
            /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(?:"public"|public)\s*\.\s*)?(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))/gi
        ),
    ]
        .map((match) => match[1] ?? match[2]!)
        .sort()

const platformMigrations = listServiceMigrations('platform')
const readMigration = (suffix: string): string => {
    const migration = platformMigrations.find((candidate) =>
        candidate.name.endsWith(suffix)
    )
    expect(migration, `platform migration ${suffix} is missing`).toBeDefined()
    return executable(readFileSync(migration!.sqlPath, 'utf8'))
}
const baselineSql = readMigration('_0000_baseline')
const seedsSql = readMigration('_0001_platform_seeds')

describe('global migrations are platform-free', () => {
    const tablePatterns = (table: string) => {
        const token = tableToken(table)
        return {
            create: new RegExp(
                `\\bCREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${token}`,
                'i'
            ),
            insert: new RegExp(`\\bINSERT\\s+INTO\\s+${token}`, 'i'),
            references: new RegExp(`\\bREFERENCES\\s+${token}`, 'i'),
            alter: new RegExp(
                `\\bALTER\\s+TABLE\\s+(?:ONLY\\s+)?${token}`,
                'i'
            ),
            index: new RegExp(
                `\\bCREATE\\s+(?:UNIQUE\\s+)?INDEX[^;]*\\bON\\s+(?:ONLY\\s+)?${token}`,
                'i'
            ),
            trigger: new RegExp(
                `\\b(?:CREATE|DROP)\\s+TRIGGER[^;]*\\bON\\s+${token}`,
                'i'
            ),
        }
    }

    it('is the single authoritative global ops baseline', () => {
        expect(
            listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).map(
                (migration) => migration.name
            )
        ).toEqual(['20261222000000_0000_global_ops_baseline'])
    })

    it('creates only the three job queue tables and their indexes', () => {
        expect(createdTableNames(globalSql)).toEqual([...GLOBAL_OPS_TABLES])
        for (const index of [
            'job_queue_jobs_queue_idempotency_key_uq',
            'job_queue_jobs_claim_idx',
            'job_queue_jobs_lease_idx',
            'job_queue_jobs_queue_status_created_idx',
            'job_queue_dead_letters_queue_moved_idx',
            'job_queue_schedules_queue_name_uq',
            'job_queue_schedules_enabled_next_run_idx',
        ]) {
            expect(globalSql, `global baseline lacks ${index}`).toContain(
                index
            )
        }
    })

    it('declares only the three job queue enums', () => {
        expect([...applyEnumDdl(globalSql).keys()].sort()).toEqual([
            ...JOB_QUEUE_ENUMS,
        ])
    })

    it('creates no service table or cross-service foreign key', () => {
        const created = createdTableNames(globalSql)
        for (const table of SERVICE_SAMPLE_TABLES) {
            expect(created, `global baseline creates ${table}`).not.toContain(
                table
            )
            expect(
                globalSql,
                `global baseline creates service table ${table}`
            ).not.toMatch(tablePatterns(table).create)
        }
        expect(globalSql).not.toMatch(/\bFOREIGN\s+KEY\b/i)
        expect(globalSql).not.toMatch(/\bREFERENCES\b/i)
    })

    it('does not create, seed, alter, index, trigger or reference the 15 platform tables', () => {
        for (const table of PLATFORM_TABLES) {
            const patterns = tablePatterns(table)
            for (const [kind, pattern] of Object.entries(patterns)) {
                expect(
                    globalSql,
                    `global migrations ${kind} platform table ${table}`
                ).not.toMatch(pattern)
            }
        }
    })

    it('has no foreign key to platform_plans in any global migration', () => {
        expect(globalSql).not.toMatch(
            /\bFOREIGN\s+KEY\b[^;]*\bREFERENCES\s+(?:(?:"public"|public)\s*\.\s*)?(?:"platform_plans"|\bplatform_plans\b)/i
        )
    })
})

describe('platform baseline owns the 15 platform tables', () => {
    it('creates every platform table', () => {
        for (const table of PLATFORM_TABLES) {
            expect(
                baselineSql,
                `platform baseline lacks ${table}`
            ).toMatch(
                new RegExp(
                    `\\bCREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(?:"public"\\s*\\.\\s*)?(?:"${table}"|\\b${table}\\b)`,
                    'i'
                )
            )
        }
    })

    it('ships the retention run id trigger and its sequence in the baseline', () => {
        expect(baselineSql).toContain(
            'CREATE OR REPLACE FUNCTION "public"."retention_enforcement_runs_fill_id"()'
        )
        expect(baselineSql).toContain(
            'CREATE TRIGGER "retention_enforcement_runs_fill_id"'
        )
        expect(baselineSql).toContain(
            'CREATE SEQUENCE "retention_enforcement_runs_id_seq"'
        )
    })

    it('seeds platform plans, retention policies and default tenant config in 0001', () => {
        for (const table of [
            'platform_plans',
            'retention_policies',
            'app_config',
        ]) {
            expect(
                seedsSql,
                `platform seeds lack ${table}`
            ).toMatch(
                new RegExp(
                    `\\bINSERT\\s+INTO\\s+(?:"public"\\s*\\.\\s*)?(?:"${table}"|\\b${table}\\b)`,
                    'i'
                )
            )
        }
        expect(seedsSql.match(/\bINSERT\s+INTO\b/gi) ?? []).toHaveLength(3)
        expect(seedsSql).toContain('ON CONFLICT ("id") DO NOTHING')
        expect(seedsSql).toContain('ON CONFLICT ("scope") DO NOTHING')
        expect(seedsSql).toContain('ON CONFLICT ("key") DO NOTHING')
    })
})
