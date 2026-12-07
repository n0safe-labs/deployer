import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { getTableName } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import {
    databaseReplicaMembers,
    databaseReplicaSetEvents,
    databaseReplicaSets,
} from '../global/runtime/managed-database'
import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../migrations'

const migration = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
    (candidate) => candidate.name.endsWith('_0084_database_ha')
)

const sql =
    migration === undefined ? '' : readFileSync(join(migration.sqlPath), 'utf8')

/** Comments explain the policy; only the executable DDL may be checked for columns. */
const ddl = sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')

describe('database HA migration', () => {
    it('ships the three HA tables in one committed migration', () => {
        expect(migration).toBeDefined()
        for (const table of [
            'database_replica_sets',
            'database_replica_members',
            'database_replica_set_events',
        ]) {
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
        expect(ddl).not.toMatch(/\bpassword\b/i)
        expect(ddl).not.toMatch(/primary_conninfo/i)
        expect(ddl).not.toMatch(/conninfo/i)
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
