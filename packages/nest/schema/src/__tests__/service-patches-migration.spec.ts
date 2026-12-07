import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { getTableName } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { servicePatches } from '../global/project/deployment'
import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../migrations'

const migration = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
    (candidate) => candidate.name.endsWith('_0090_service_patches')
)

const sql =
    migration === undefined ? '' : readFileSync(join(migration.sqlPath), 'utf8')

describe('service patches migration (FEAT-046)', () => {
    it('ships the service_patches table in one committed migration', () => {
        expect(migration).toBeDefined()
        expect(sql).toContain('"service_patches"')
        expect(sql).toContain('"service_id"')
        expect(sql).toContain('"path"')
        expect(sql).toContain('"content"')
    })

    it('keys the overlay by service and path', () => {
        expect(sql).toContain('"service_patches_service_path_uniq"')
        expect(sql).toContain('ON "service_patches" ("service_id", "path")')
    })

    it('cascades with the service row', () => {
        expect(sql).toMatch(
            /"service_id" uuid NOT NULL REFERENCES "services"\("id"\) ON DELETE CASCADE/
        )
    })

    it('has the matching Drizzle table name and columns', () => {
        expect(getTableName(servicePatches)).toBe('service_patches')
        expect(Object.keys(servicePatches)).toEqual(
            expect.arrayContaining([
                'serviceId',
                'path',
                'content',
                'createdAt',
                'updatedAt',
            ])
        )
    })
})
