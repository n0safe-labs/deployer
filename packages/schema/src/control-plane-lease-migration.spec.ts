import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { getTableName } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { controlPlaneLeases } from './global/platform/control-plane-lease'
import { listServiceMigrations } from './migrations'

const migrations = listServiceMigrations('platform')
const migrationIndex = migrations.findIndex((candidate) =>
    candidate.name.endsWith('_0000_baseline')
)
const migration =
    migrationIndex === -1 ? undefined : migrations[migrationIndex]

const sql =
    migration === undefined ? '' : readFileSync(join(migration.sqlPath), 'utf8')

/** Comments explain the policy; only the executable DDL may be checked for columns. */
const ddl = sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')

describe('control-plane leases migration (platform baseline)', () => {
    it('ships the control_plane_leases table in a committed migration', () => {
        expect(migration).toBeDefined()
        expect(ddl).toContain('"control_plane_leases"')
    })

    it('declares every lease column and the fencing epoch constraint', () => {
        for (const column of [
            'lease',
            'holder_id',
            'epoch',
            'acquired_at',
            'renewed_at',
            'expires_at',
            'released_at',
            'metadata',
        ]) {
            expect(ddl).toContain(`"${column}"`)
        }
        expect(ddl).toContain('"control_plane_leases_epoch_check"')
        expect(ddl).toMatch(/CHECK\s*\(+\s*"?epoch"?\s*>=\s*0/)
    })

    it('indexes the holder_id predicate used by renewal and release', () => {
        expect(ddl).toContain('"control_plane_leases_holder_idx"')
        expect(ddl).toMatch(
            /ON\s+(?:public\.)?"?control_plane_leases"?\s+USING btree\s*\(\s*"?holder_id"?\s*\)/
        )
    })

    it('has the matching Drizzle table name and columns', () => {
        expect(getTableName(controlPlaneLeases)).toBe('control_plane_leases')
        expect(Object.keys(controlPlaneLeases)).toEqual(
            expect.arrayContaining([
                'lease',
                'holderId',
                'epoch',
                'acquiredAt',
                'renewedAt',
                'expiresAt',
                'releasedAt',
                'metadata',
            ])
        )
    })

    it('ships in sorted migration order before later migrations', () => {
        expect(migration).toBeDefined()
        expect(migrationIndex).toBeGreaterThanOrEqual(0)
        expect(migrations.map((candidate) => candidate.name)).toEqual(
            [...migrations.map((candidate) => candidate.name)].sort((a, b) =>
                a.localeCompare(b)
            )
        )
        expect(
            migration !== undefined &&
                migrations
                    .slice(migrationIndex + 1)
                    .some((candidate) => candidate.millis > migration.millis)
        ).toBe(true)
    })
})
