import { readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../migrations'

/**
 * `ARCH-040`/`ARCH-100`: a migration the runtime cannot see is a schema change that never
 * happens. `drizzle-orm` 1.0 applies `<timestamp>_<tag>/migration.sql` in sorted order and
 * rejects a `meta/_journal.json`, so the folder listing IS the journal.
 */
describe('global migrations', () => {
    const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)

    it('contains the environment-variable encryption migration', () => {
        expect(
            migrations.some((migration) =>
                migration.name.endsWith(
                    '_0040_encrypt_environment_variable_values'
                )
            )
        ).toBe(true)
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
})
