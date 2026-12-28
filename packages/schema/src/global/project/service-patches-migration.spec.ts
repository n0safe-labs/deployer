import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { listServiceMigrations } from '../../migrations'

import { servicePatches } from './deployment'

const baseline = listServiceMigrations('project').find((candidate) =>
    candidate.name.endsWith('_0000_baseline')
)

const sql = baseline === undefined ? '' : readFileSync(baseline.sqlPath, 'utf8')

describe('service patches project baseline (FEAT-046)', () => {
    it('ships the service_patches table in the project baseline', () => {
        expect(baseline).toBeDefined()
        expect(sql).toContain('CREATE TABLE "service_patches"')
        expect(sql).toContain('"service_id"')
        expect(sql).toContain('"path"')
        expect(sql).toContain('"content"')
    })

    it('keys the overlay by service and path', () => {
        expect(sql).toContain('"service_patches_service_path_uniq"')
        expect(sql).toMatch(
            /CREATE UNIQUE INDEX "service_patches_service_path_uniq" ON service_patches USING btree \(service_id, path\)/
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
