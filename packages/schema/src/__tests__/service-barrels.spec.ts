import { readdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { getTableName, type Table } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { hasServiceMigrations, serviceMigrationsDir } from '../migrations'
import {
    INFRASTRUCTURE_TABLES,
    TABLE_OWNERSHIP,
    type TableOwner,
} from '../ownership/table-ownership'
import * as fleet from '../service/fleet'
import * as health from '../service/health'
import * as identity from '../service/identity'
import * as jobs from '../service/jobs'
import * as platform from '../service/platform'
import * as project from '../service/project'
import * as runtime from '../service/runtime'

/**
 * A service barrel is the INPUT to that service's future `drizzle-kit generate`, so it is
 * a claim about which tables live in that service's database. Drift is silent without a
 * test: a table added to the wrong barrel only shows up when two databases disagree about
 * a row. This spec turns the manual ownership check into an automated one.
 *
 * The ownership registry stays the source of truth: expected tables are derived from
 * `TABLE_OWNERSHIP`, never copied into this file.
 */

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
    jobs: () => tableNames(jobs, 'service/jobs'),
    project: () => tableNames(project, 'service/project'),
    runtime: () => tableNames(runtime, 'service/runtime'),
    fleet: () => tableNames(fleet, 'service/fleet'),
    platform: () => tableNames(platform, 'service/platform'),
}

/**
 * What a service's database must contain: the tables it owns.
 *
 * Infrastructure is excluded: a transactional outbox is written by whichever service
 * commits the business change, so putting it in one service's baseline would contradict
 * `INFRASTRUCTURE_TABLES`.
 */
function expectedTables(owner: TableOwner): string[] {
    const owned = Object.keys(TABLE_OWNERSHIP).filter(
        (table) => TABLE_OWNERSHIP[table] === owner
    )
    return [...new Set(owned)]
        .filter((table) => !infrastructure.has(table))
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

    for (const owner of [
        'identity',
        'project',
        'runtime',
        'fleet',
        'health',
        'jobs',
        'platform',
    ] as const) {
        it(`${owner} barrel names exactly the tables ${owner} owns`, () => {
            expectSameTables(tablesIn[owner](), expectedTables(owner), owner)
        })
    }

    it('derives health from the registry with no exception', () => {
        // No probe-table carve-out: `health` is a normal owner and its barrel is
        // compared against `TABLE_OWNERSHIP` like every other service.
        expectSameTables(tablesIn.health(), expectedTables('health'), 'health')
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

    it('has a committed baseline for exactly the services that have a barrel', () => {
        // Derived from disk: the rollout is per service, so a hand-copied list would
        // go stale the moment one more database gets its baseline. A directory with
        // migrations but no barrel is the failure this catches.
        const servicesDir = dirname(serviceMigrationsDir('health'))
        const baselines = readdirSync(servicesDir, { withFileTypes: true })
            .filter(
                (entry) =>
                    entry.isDirectory() && hasServiceMigrations(entry.name)
            )
            .map((entry) => entry.name)
            .sort()
        const barrelServices = Object.keys(tablesIn)
            .filter((service) => hasServiceMigrations(service))
            .sort()

        expect(baselines.length).toBeGreaterThan(0)
        expect(baselines).toEqual(barrelServices)
    })
})
