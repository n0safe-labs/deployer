import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import {
    databaseReplicaMembers,
    databaseReplicaSetEvents,
    databaseReplicaSets,
} from './global/runtime/managed-database'
import { listServiceMigrations } from './migrations'

const migration = listServiceMigrations('runtime').find((candidate) =>
    candidate.name.endsWith('_0000_baseline')
)

const sql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')

/** Comments explain the policy; only the executable DDL may be checked for columns. */
const ddl = sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')

const HA_TABLES = [
    'database_replica_members',
    'database_replica_set_events',
    'database_replica_sets',
] as const

const haTableDdl = HA_TABLES.map((table) => {
    const match = new RegExp(
        `CREATE TABLE "${table}" \\([\\s\\S]*?\\n\\);`
    ).exec(ddl)
    expect(match, `runtime baseline lacks ${table}`).not.toBeNull()
    return match![0]
}).join('\n')

describe('database HA migration (runtime baseline)', () => {
    it('ships the three HA tables in the runtime baseline', () => {
        expect(migration).toBeDefined()
        for (const table of HA_TABLES) {
            expect(sql).toContain(`"${table}"`)
        }
    })

    it('keeps one replica set per database and unique member service/volume', () => {
        expect(sql).toContain('"database_replica_sets_database_uidx"')
        expect(sql).toContain('"database_replica_members_service_uidx"')
        expect(sql).toContain('"database_replica_members_volume_uidx"')
        expect(sql).toContain('"lease_epoch"')
        expect(sql).toContain('"standby_count"')
        expect(sql).toContain('"timeline"')
    })

    it('stores no credential in the HA tables', () => {
        expect(haTableDdl).not.toMatch(/\bpassword\b/i)
        expect(haTableDdl).not.toMatch(/primary_conninfo/i)
        expect(haTableDdl).not.toMatch(/conninfo/i)
    })

    it('has the matching Drizzle table names', () => {
        expect(getTableName(databaseReplicaSets)).toBe('database_replica_sets')
        expect(getTableName(databaseReplicaMembers)).toBe(
            'database_replica_members'
        )
        expect(getTableName(databaseReplicaSetEvents)).toBe(
            'database_replica_set_events'
        )
    })
})
