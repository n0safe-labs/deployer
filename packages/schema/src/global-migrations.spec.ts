import { readdirSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { isPgEnum } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { applyEnumDdl } from './__tests__/enum-ddl'
import * as globalSchema from './global'
import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from './migrations'

const GLOBAL_OPS_BASELINE = '20261222000000_0000_global_ops_baseline'

const JOB_QUEUE_ENUMS = [
    'job_queue_dead_letter_reason',
    'job_queue_schedule_kind',
    'job_queue_status',
] as const

/**
 * `ARCH-040`/`ARCH-100`: a migration the runtime cannot see is a schema change that never
 * happens. `drizzle-orm` 1.0 applies `<timestamp>_<tag>/migration.sql` in sorted order and
 * rejects a `meta/_journal.json`, so the folder listing IS the journal.
 *
 * The global Postgres database is the platform-global ops baseline only (the durable job
 * queue); every service/domain migration lives under `migrations/services/<service>`.
 */
describe('global migrations', () => {
    const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)

    it('contains the single authoritative global ops baseline', () => {
        expect(migrations.map((migration) => migration.name)).toEqual([
            GLOBAL_OPS_BASELINE,
        ])
    })

    it('has unique, monotonically ordered names', () => {
        const names = migrations.map((migration) => migration.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    })

    it('has no loose .sql file the migrator would ignore', () => {
        const loose = readdirSync(GLOBAL_MIGRATIONS_DIR, {
            withFileTypes: true,
        })
            .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
            .map((entry) => entry.name)
        expect(loose).toEqual([])
    })

    it('uses the drizzle-orm 1.0 folder layout, not a rejected journal', () => {
        expect(
            existsSync(join(GLOBAL_MIGRATIONS_DIR, 'meta', '_journal.json'))
        ).toBe(false)
        for (const migration of migrations)
            expect(existsSync(migration.sqlPath)).toBe(true)
    })

    it('replays exactly the three job queue enums declared by drizzle', () => {
        const applied = new Map<string, string[]>()
        for (const migration of migrations) {
            applyEnumDdl(readFileSync(migration.sqlPath, 'utf8'), applied)
        }

        const jobQueueEnumNames = new Set<string>(JOB_QUEUE_ENUMS)
        const declared = new Map<string, string[]>()
        for (const value of Object.values(globalSchema)) {
            if (isPgEnum(value) && jobQueueEnumNames.has(value.enumName)) {
                declared.set(value.enumName, [...value.enumValues])
            }
        }

        expect([...applied.keys()].sort()).toEqual([...JOB_QUEUE_ENUMS])
        expect([...declared.keys()].sort()).toEqual([...JOB_QUEUE_ENUMS])
        for (const [name, labels] of declared) {
            expect(labels.length, name).toBeGreaterThan(0)
        }

        const sorted = (map: Map<string, string[]>) =>
            [...map.entries()].sort(([a], [b]) => a.localeCompare(b))
        expect(sorted(applied)).toEqual(sorted(declared))
    })
})
