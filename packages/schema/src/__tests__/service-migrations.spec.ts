import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import {
    hasServiceMigrations,
    listServiceMigrations,
    serviceMigrationsDir,
} from '../migrations'
import * as healthSchema from '../service/health'

/**
 * Database-per-service: a service's own migrations (`migrations/services/<service>`).
 *
 * No Postgres is available in this workspace, so the baseline is checked against the DECLARED schema: for every table the
 * service's barrel exports, the baseline SQL creates it with the same columns, types, nullability and indexes. A column
 * added to `src/global/health` without a migration, or a baseline edited away from the schema, fails here — the part a
 * human can regress. Applying it to a real database is covered by the migration runner.
 */

type Table = Parameters<typeof getTableConfig>[0]

const tablesOf = (schema: Record<string, unknown>): Table[] =>
    Object.values(schema).filter(
        (value): value is Table =>
            typeof value === 'object' &&
            value !== null &&
            (() => {
                try {
                    return getTableConfig(value as Table).name.length > 0
                } catch {
                    return false
                }
            })()
    )

const baselineSql = (service: string): string =>
    listServiceMigrations(service)
        .map((migration) => readFileSync(migration.sqlPath, 'utf8'))
        .join('\n')

/** `CREATE TABLE "t" ( ... );` blocks, keyed by table name, each as its column lines. */
function createdTables(sql: string): Map<string, Map<string, string>> {
    const tables = new Map<string, Map<string, string>>()
    for (const match of sql.matchAll(
        /CREATE TABLE "([^"]+)" \(([\s\S]*?)\n\);/g
    )) {
        const columns = new Map<string, string>()
        for (const line of match[2]!.split('\n')) {
            const column = /^\t"([^"]+)" (.+?),?$/.exec(line)
            if (column !== null) columns.set(column[1]!, column[2]!)
        }
        tables.set(match[1]!, columns)
    }
    return tables
}

const createdIndexes = (sql: string): Set<string> =>
    new Set(
        [...sql.matchAll(/CREATE (?:UNIQUE )?INDEX "([^"]+)"/g)].map(
            (match) => match[1]!
        )
    )

describe('serviceMigrationsDir', () => {
    it('resolves a service that has committed migrations', () => {
        const dir = serviceMigrationsDir('health')

        expect(dir.endsWith(join('migrations', 'services', 'health'))).toBe(
            true
        )
        expect(existsSync(dir)).toBe(true)
    })

    it('lists a service baseline in applied order, named like the global set', () => {
        const names = listServiceMigrations('health').map((m) => m.name)

        expect(names.length).toBeGreaterThan(0)
        expect(names[0]).toMatch(/^\d{14}_0000_baseline$/)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    })

    it('says so, naming the service, when a service has no migrations yet', () => {
        expect(() => serviceMigrationsDir('billing')).toThrow(
            /No migrations for service "billing"/
        )
    })

    it('refuses a name that could leave the migrations directory', () => {
        for (const name of ['../global', 'Health', '', 'a/b', '..', 'x y']) {
            expect(() => serviceMigrationsDir(name)).toThrow(
                /Invalid service name/
            )
        }
    })

    it('reports which services have migrations: the rollout is one service at a time', () => {
        expect(hasServiceMigrations('health')).toBe(true)
        expect(hasServiceMigrations('billing')).toBe(false)
        expect(hasServiceMigrations('../global')).toBe(false)
    })
})

describe('health baseline migration', () => {
    const sql = baselineSql('health')
    const created = createdTables(sql)
    const indexes = createdIndexes(sql)
    const tables = tablesOf(healthSchema)

    it('finds the tables health declares, so an empty detector cannot pass vacuously', () => {
        expect(tables.map((t) => getTableConfig(t).name).sort()).toEqual([
            'health_check_jobs',
            'health_checks',
            'runtime_health_reports',
            'service_health_configs',
        ])
    })

    it('creates every table the schema declares, and nothing else', () => {
        expect([...created.keys()].sort()).toEqual(
            tables.map((t) => getTableConfig(t).name).sort()
        )
    })

    for (const table of tablesOf(healthSchema)) {
        const config = getTableConfig(table)

        describe(config.name, () => {
            it('has exactly the declared columns', () => {
                expect(
                    [...(created.get(config.name)?.keys() ?? [])].sort()
                ).toEqual(config.columns.map((column) => column.name).sort())
            })

            it('gives each column its declared type and nullability', () => {
                const sqlColumns = created.get(config.name)!
                for (const column of config.columns) {
                    const definition = sqlColumns.get(column.name)
                    expect(
                        definition,
                        `${config.name}.${column.name}`
                    ).toBeDefined()
                    expect(
                        definition!.startsWith(column.getSQLType()),
                        `${config.name}.${column.name}: ${definition!} vs ${column.getSQLType()}`
                    ).toBe(true)
                    expect(
                        definition!.includes('NOT NULL'),
                        `${config.name}.${column.name} nullability`
                    ).toBe(column.notNull)
                }
            })

            it('creates the declared indexes, each one named', () => {
                for (const index of config.indexes) {
                    // An unnamed index would get a generated name the baseline cannot be checked against.
                    const name = index.config.name
                    expect(
                        name,
                        `an index of ${config.name} has no name`
                    ).toBeDefined()
                    expect(
                        indexes.has(name ?? ''),
                        `${config.name}: index ${String(name)} is not created`
                    ).toBe(true)
                }
            })
        })
    }

    it('has no foreign key into another service: that is what database-per-service means', () => {
        expect(sql).not.toMatch(/REFERENCES/i)
    })
})
