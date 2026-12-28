import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { getTableConfig, isPgEnum } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import * as globalSchema from '../global'
import {
    hasServiceMigrations,
    listServiceMigrations,
    serviceMigrationsDir,
} from '../migrations'
import { INFRASTRUCTURE_TABLES } from '../ownership/table-ownership'
import * as fleetSchema from '../service/fleet'
import * as healthSchema from '../service/health'
import * as identitySchema from '../service/identity'
import * as platformSchema from '../service/platform'
import * as projectSchema from '../service/project'
import * as runtimeSchema from '../service/runtime'
import { applyEnumDdl } from './enum-ddl'

/**
 * Database-per-service: a service's own migrations (`migrations/services/<service>`).
 *
 * No Postgres is available in this workspace, so each baseline is checked against
 * the DECLARED schema: for every table the service's barrel exports, the baseline
 * SQL creates it with the same columns, SQL types, nullability and indexes. A
 * column added to a service table without a migration, or a baseline edited away
 * from the schema, fails here. Applying a baseline to a real database is covered
 * by the migration runner and its integration test.
 */

type Table = Parameters<typeof getTableConfig>[0]

const SERVICE_SCHEMAS = {
    identity: identitySchema,
    project: projectSchema,
    runtime: runtimeSchema,
    fleet: fleetSchema,
    health: healthSchema,
    platform: platformSchema,
} as const satisfies Record<string, Record<string, unknown>>

const INFRA_TABLES = new Set(INFRASTRUCTURE_TABLES.map((entry) => entry.table))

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

const GLOBAL_TABLES = new Map(
    tablesOf(globalSchema as Record<string, unknown>).map((table) => {
        const config = getTableConfig(table)
        return [config.name, table] as const
    })
)

const GLOBAL_ENUMS = new Map(
    Object.values(globalSchema)
        .filter(isPgEnum)
        .map((value) => [value.enumName, [...value.enumValues]] as const)
)

type EnumColumn = {
    getSQLType(): string
    columnType: 'PgEnumColumn' | 'PgEnumObjectColumn'
}

const isEnumColumn = (column: unknown): column is EnumColumn => {
    if (typeof column !== 'object' || column === null) return false
    const candidate = column as {
        columnType?: unknown
        getSQLType?: unknown
    }
    return (
        (candidate.columnType === 'PgEnumColumn' ||
            candidate.columnType === 'PgEnumObjectColumn') &&
        typeof candidate.getSQLType === 'function'
    )
}

const baselineSql = (service: string): string =>
    listServiceMigrations(service)
        .map((migration) => readFileSync(migration.sqlPath, 'utf8'))
        .join('\n')

/** Every table whose enum columns this service's database must declare. */
function requiredTableNames(
    service: string,
    schema: Record<string, unknown>
): string[] {
    const names = new Set(
        tablesOf(schema).map((table) => getTableConfig(table).name)
    )
    for (const entry of INFRASTRUCTURE_TABLES) names.add(entry.table)
    return [...names].sort()
}

function requiredEnumsFor(
    service: string,
    schema: Record<string, unknown>
): Set<string> {
    const enums = new Set<string>()
    for (const tableName of requiredTableNames(service, schema)) {
        const table = GLOBAL_TABLES.get(tableName)
        if (table === undefined) continue
        for (const column of getTableConfig(table).columns) {
            if (isEnumColumn(column)) {
                enums.add(column.getSQLType())
            }
        }
    }
    return enums
}

/** `CREATE TABLE [public.]"t" ( ... );` blocks, keyed by table name. */
function createdTables(sql: string): Map<string, Map<string, string>> {
    const tables = new Map<string, Map<string, string>>()
    for (const match of sql.matchAll(
        /CREATE TABLE (?:public\.)?(?:"([^"]+)"|([A-Za-z0-9_]+)) \(([\s\S]*?)\n\);/g
    )) {
        const name = match[1] ?? match[2]!
        const columns = new Map<string, string>()
        for (const line of match[3]!.split('\n')) {
            if (
                /^\s*(?:CONSTRAINT|PRIMARY KEY|UNIQUE|FOREIGN KEY|CHECK|EXCLUDE)\b/.test(
                    line
                )
            )
                continue
            const column = /^\s+"?([A-Za-z0-9_]+)"? (.+?),?$/.exec(line)
            if (
                column !== null &&
                ![
                    'CONSTRAINT',
                    'PRIMARY',
                    'UNIQUE',
                    'FOREIGN',
                    'CHECK',
                    'EXCLUDE',
                ].includes(column[1]!)
            )
                columns.set(column[1]!, column[2]!)
        }
        tables.set(name, columns)
    }
    return tables
}

/** Index names, quoted or bare, with or without a `public.` prefix. */
function createdIndexes(sql: string): Set<string> {
    const indexes = new Set<string>()
    for (const match of sql.matchAll(
        /CREATE (?:UNIQUE )?INDEX (?:public\.)?(?:"([^"]+)"|([A-Za-z0-9_]+)) ON/g
    )) {
        indexes.add(match[1] ?? match[2]!)
    }
    // A column `.unique()` is a UNIQUE constraint in Postgres, not an index.
    for (const match of sql.matchAll(/ADD CONSTRAINT "([^"]+)" UNIQUE \(/g)) {
        indexes.add(match[1]!)
    }
    return indexes
}

/** `character varying(255)` and `varchar` are the same SQL type under two spellings. */
function normalizeType(value: string): string {
    return value
        .replace(/^public\./i, '')
        .replace(/"/g, '')
        .replace(/^character varying/i, 'varchar')
        .replace(/^timestamp without time zone/i, 'timestamp')
        .replace(/^bigserial/i, 'bigint')
        .replace(/^smallserial/i, 'smallint')
        .replace(/^serial/i, 'integer')
        .replace(/\s+/g, '')
}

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

    it('reports which services have migrations', () => {
        for (const service of Object.keys(SERVICE_SCHEMAS)) {
            expect(hasServiceMigrations(service), service).toBe(true)
        }
        expect(hasServiceMigrations('billing')).toBe(false)
        expect(hasServiceMigrations('../global')).toBe(false)
    })
})

for (const [service, schema] of Object.entries(SERVICE_SCHEMAS)) {
    describe(`${service} baseline migration`, () => {
        const sql = baselineSql(service)
        const created = createdTables(sql)
        const indexes = createdIndexes(sql)
        const enums = applyEnumDdl(sql)
        const requiredEnums = requiredEnumsFor(service, schema)
        const tables = tablesOf(schema)
        const missingEnums = [...requiredEnums]
            .filter((name) => !enums.has(name))
            .sort()

        const declared = tables
            .map((table) => getTableConfig(table).name)
            .filter((name) => !INFRA_TABLES.has(name))
            .sort()
        const generated = [...created.keys()]
            .filter((name) => !INFRA_TABLES.has(name))
            .sort()

        it('finds the tables the barrel declares, so an empty detector cannot pass vacuously', () => {
            expect(tables.length).toBeGreaterThan(0)
        })

        it('creates every declared table, and no undeclared domain table', () => {
            expect(generated).toEqual(declared)
        })

        it('includes the outbox infrastructure tables in every service database', () => {
            for (const table of INFRA_TABLES) {
                expect(created.has(table), table).toBe(true)
            }
        })

        it('finds required enum types via the outbox infrastructure, so a broken detector cannot pass vacuously', () => {
            expect(requiredEnums.size).toBeGreaterThan(0)
            expect(
                requiredEnums.has('local_outbox_state'),
                `${service} must require local_outbox_state`
            ).toBe(true)
        })

        if (service === 'health') {
            it('no longer requires shared-table enums after the peer-read contract migration', () => {
                expect(requiredEnums.has('deployment_status')).toBe(false)
                expect(requiredEnums.has('environment_kind')).toBe(false)
            })
        }

        it('defines every enum type its tables reference', () => {
            expect(
                missingEnums,
                `${service} baseline is missing enum types:\n  ${missingEnums.join('\n  ')}`
            ).toEqual([])
        })

        it('gives every baseline enum the same labels and order as the global schema', () => {
            expect(GLOBAL_ENUMS.size).toBeGreaterThan(0)
            for (const [name, labels] of GLOBAL_ENUMS) {
                expect(labels.length, `drizzle enum ${name}`).toBeGreaterThan(0)
            }
            expect(enums.size).toBeGreaterThan(0)
            for (const [name, labels] of enums) {
                expect(
                    labels.length,
                    `${service} baseline enum ${name} labels`
                ).toBeGreaterThan(0)
                expect(
                    GLOBAL_ENUMS.get(name),
                    `${service} baseline enum ${name} is not in the global drizzle schema`
                ).toBeDefined()
                expect(labels, `${service} enum ${name}`).toEqual(
                    GLOBAL_ENUMS.get(name)
                )
            }
        })

        for (const table of tables) {
            const config = getTableConfig(table)

            describe(config.name, () => {
                it('has exactly the declared columns', () => {
                    expect(
                        [...(created.get(config.name)?.keys() ?? [])].sort()
                    ).toEqual(
                        config.columns.map((column) => column.name).sort()
                    )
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
                            normalizeType(definition!).startsWith(
                                normalizeType(column.getSQLType())
                            ),
                            `${config.name}.${column.name}: ${String(definition)} vs ${column.getSQLType()}`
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
            // `secret_references`, a column called `references` and the baseline header
            // all contain the word; only real FK DDL is a violation.
            expect(sql).not.toMatch(/\bFOREIGN KEY\b/i)
            expect(sql).not.toMatch(/ADD CONSTRAINT[^;]*\bREFERENCES\b/i)
        })
    })
}
