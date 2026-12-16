import { getTableName, type Table } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { hasServiceMigrations } from '../migrations'
import {
    INFRASTRUCTURE_TABLES,
    SHARED_TABLES,
    TABLE_OWNERSHIP,
    type TableOwner,
} from '../ownership/table-ownership'
import * as fleet from '../service/fleet'
import * as health from '../service/health'
import * as identity from '../service/identity'
import * as project from '../service/project'
import * as runtime from '../service/runtime'

/**
 * A service barrel is the INPUT to that service's future `drizzle-kit generate`, so it is
 * a claim about which tables live in that service's database. Drift is silent without a
 * test: a table added to the wrong barrel only shows up when two databases disagree about
 * a row. This spec turns the manual ownership check into an automated one.
 *
 * The ownership registry stays the source of truth: expected tables are derived from
 * `TABLE_OWNERSHIP` / `SHARED_TABLES`, never copied into this file.
 */

const PROBE_TABLES = [
    'health_checks',
    'health_check_jobs',
    'service_health_configs',
] as const

const infrastructure = new Set(
    INFRASTRUCTURE_TABLES.map((entry) => entry.table)
)

/**
 * Every table a barrel exports, by SQL name.
 *
 * A barrel that also exported an enum, a zod schema or a helper would feed garbage to the
 * generator, so a non-table export fails instead of being skipped. `getTableName` is typed
 * for drizzle's `Table`; a barrel export is `unknown` here, hence the one narrow cast — the
 * runtime check above it is what makes the cast safe.
 */
function tableNames(barrel: object, label: string): string[] {
    const names: string[] = []
    for (const [symbol, value] of Object.entries(barrel)) {
        expect(
            value !== null && typeof value === 'object',
            `${label} exports ${symbol}, which is not a table`
        ).toBe(true)
        const name = getTableName(value as unknown as Table)
        expect(
            name,
            `${label} exports ${symbol}, which is not a table`
        ).toBeTypeOf('string')
        expect(
            name.length,
            `${label} exports ${symbol}, which has no SQL table name`
        ).toBeGreaterThan(0)
        names.push(name)
    }
    // A duplicated symbol would hide a dropped export from the set comparison below.
    return [...new Set(names)].sort()
}

const tablesIn = {
    health: () => tableNames(health, 'service/health'),
    identity: () => tableNames(identity, 'service/identity'),
    project: () => tableNames(project, 'service/project'),
    runtime: () => tableNames(runtime, 'service/runtime'),
    fleet: () => tableNames(fleet, 'service/fleet'),
}

/**
 * What a service's database must contain: the tables it owns, plus the tables it WRITES
 * (a `SHARED_TABLES` writer is the owner; readers get no tables here).
 *
 * Infrastructure is excluded: a transactional outbox is written by whichever service
 * commits the business change, so putting it in one service's baseline would contradict
 * `INFRASTRUCTURE_TABLES`.
 */
function expectedTables(
    owner: TableOwner,
    excluded: readonly string[] = []
): string[] {
    const skip = new Set([...infrastructure, ...excluded])
    const owned = Object.keys(TABLE_OWNERSHIP).filter(
        (table) => TABLE_OWNERSHIP[table] === owner
    )
    const written = SHARED_TABLES.filter((entry) => entry.writer === owner).map(
        (entry) => entry.table
    )
    return [...new Set([...owned, ...written])]
        .filter((table) => !skip.has(table))
        .sort()
}

/** Both directions in one assertion, naming every offending table. */
function expectSameTables(
    actual: readonly string[],
    expected: readonly string[],
    label: string
): void {
    const actualSet = new Set(actual)
    const expectedSet = new Set(expected)
    const missing = expected.filter((table) => !actualSet.has(table))
    const extra = actual.filter((table) => !expectedSet.has(table))
    expect(
        { missing, extra },
        `${label} barrel is out of sync with the ownership registry. Missing: [${missing.join(', ')}]. Extra: [${extra.join(', ')}].`
    ).toEqual({ missing: [], extra: [] })
    expect(actual, `${label} barrel order/content`).toEqual(expected)
}

describe('service schema barrels', () => {
    it('finds tables in every barrel, so a broken detector cannot pass vacuously', () => {
        // An empty barrel would make every equality below trivially true while proving
        // nothing about ownership — the classic way this test would lie.
        for (const [label, tables] of Object.entries(tablesIn)) {
            expect(
                tables().length,
                `${label} barrel exports no tables`
            ).toBeGreaterThan(0)
        }
    })

    for (const owner of ['identity', 'project', 'runtime', 'fleet'] as const) {
        it(`${owner} barrel names exactly the tables ${owner} owns`, () => {
            // The probe tables move to the health database (below), so fleet's own
            // database baseline must not contain them even though the registry still
            // names fleet as their writer.
            const excluded = owner === 'fleet' ? PROBE_TABLES : []
            expectSameTables(
                tablesIn[owner](),
                expectedTables(owner, excluded),
                owner
            )
        })
    }

    it('health barrel names exactly the three probe tables and runtime health reports', () => {
        expectSameTables(
            tablesIn.health(),
            [...PROBE_TABLES, 'runtime_health_reports'].sort(),
            'health'
        )
    })

    it('accepts the probe tables under fleet OR health until the registry is reconciled', () => {
        // DOCUMENTED EXCEPTION to "owner is that service": `TABLE_OWNERSHIP` currently
        // maps all three probe tables to `fleet` (the process that runs the probe), while
        // this workstream moves them to the health service's own database. The registry
        // is not edited here; it must be reconciled when that database is actually split.
        // Until then this spec accepts `fleet` or `health`, and rejects anything else so a
        // half-reconciled registry (one table flipped, two left) fails loudly.
        const owners = PROBE_TABLES.map((table) => TABLE_OWNERSHIP[table])
        expect(
            owners.every((owner) => owner === 'fleet' || owner === 'health'),
            `the registry currently says fleet for the probe tables; after the health database split it may say health, but never another owner: ${owners.join(', ')}`
        ).toBe(true)
        expect(new Set(owners).size, 'probe tables must move together').toBe(1)
    })

    it('puts every table in exactly one service barrel', () => {
        // Physical ownership is exclusive: one table, one database. A table in two
        // barrels would be generated into two baselines and could then diverge.
        const ownerOf = new Map<string, string>()
        const collisions: string[] = []
        for (const [label, tables] of Object.entries(tablesIn)) {
            for (const table of tables()) {
                const previous = ownerOf.get(table)
                if (previous !== undefined) {
                    collisions.push(`${table}: ${previous} + ${label}`)
                } else {
                    ownerOf.set(table, label)
                }
            }
        }
        expect(
            collisions,
            `A table can only live in one service's database:\n  ${collisions.join('\n  ')}`
        ).toEqual([])
    })

    it('has a committed baseline for health only', () => {
        // The rollout is per service. Health is the first database with a generated
        // baseline; the other four barrels are read-only scaffolding until theirs exist.
        expect(hasServiceMigrations('health')).toBe(true)
        for (const service of [
            'identity',
            'project',
            'runtime',
            'fleet',
        ] as const) {
            expect(
                hasServiceMigrations(service),
                `${service} unexpectedly has a baseline`
            ).toBe(false)
        }
    })
})
