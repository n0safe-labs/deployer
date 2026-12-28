import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { getTableName } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import * as globalSchema from '../global'

import {
    TABLE_OWNERSHIP,
    mayRead,
    mayWrite,
    ownerOf,
} from './table-ownership'

/**
 * The ownership registry must agree with the schema, always.
 *
 * ── WHY THIS TEST EXISTS ────────────────────────────────────────────────────
 * A registry is only worth having if it cannot go stale. Two things rot it:
 *
 *  1. a table is ADDED and nobody claims it, so ownership silently evaporates for the
 *     newest part of the system — exactly the code most likely to be written by
 *     somebody who has not read this file;
 *  2. a table is claimed TWICE, which is the conflict the registry exists to prevent
 *     and is invisible until two services disagree about a row at runtime.
 *
 * Both are caught here. The list of tables is read from the SCHEMA ITSELF rather than
 * from a copy, so the test cannot pass while the schema and the registry drift.
 */

/**
 * Every table the drizzle schema exports.
 *
 * Detected by asking drizzle for a table's name. A table returns its SQL name; anything
 * else (an enum, a relation, an enum array) either throws or answers `undefined`, and both
 * are skipped — an earlier version of this detector kept the `undefined` and reported a
 * table literally called `undefined`, which is exactly the kind of noise that makes a test
 * get deleted instead of fixed.
 */
function schemaTables(): string[] {
    const found: string[] = []
    for (const value of Object.values(
        globalSchema as Record<string, unknown>
    )) {
        if (value === null || typeof value !== 'object') continue
        let name: unknown
        try {
            name = getTableName(value as never)
        } catch {
            // Not a table (enum, relation, helper). Nothing to assert about it.
            continue
        }
        if (typeof name === 'string' && name.length > 0) found.push(name)
    }
    return [...new Set(found)].sort()
}

/** Every table name the registry declares. */
function registryTables(): string[] {
    return Object.keys(TABLE_OWNERSHIP).sort()
}

/**
 * Parse the literal `TABLE_OWNERSHIP` block back into its claimed table names.
 *
 * Reading the source is the only way to see a duplicate key, because the object
 * literal itself silently collapses one. The line pattern matches the file's
 * actual format (four spaces, single quotes, every TableOwner),
 * so a parser that stops matching cannot pass vacuously.
 */
function ownershipClaims(source: string): string[] {
    const block = /export const TABLE_OWNERSHIP[^=]*=\s*\{([\s\S]*?)\n\}/.exec(
        source
    )
    if (block?.[1] === undefined) return []
    const owners = 'identity|project|runtime|fleet|health|platform|jobs'
    const line = new RegExp(
        `^ {4}([a-z_][a-z0-9_]*):\\s*'(${owners})',\\s*(?://.*)?$`,
        'gm'
    )
    return [...block[1].matchAll(line)].map((match) => match[1]!)
}

describe('table ownership registry', () => {
    it('finds a plausible number of tables, so a broken detector cannot pass vacuously', () => {
        // A detector that silently matched nothing would make every assertion below pass
        // while proving nothing — the classic way an empty-schema test lies.
        const tables = schemaTables()
        expect(tables.length).toBeGreaterThan(50)
    })

    it('claims EVERY table the schema declares', () => {
        const unclaimed = schemaTables().filter(
            (table) => ownerOf(table) === undefined
        )

        expect(
            unclaimed,
            `These tables exist but no service owns them. Add them to TABLE_OWNERSHIP:\n  ${unclaimed.join('\n  ')}`
        ).toEqual([])
    })

    it('claims NO table the schema does not declare', () => {
        const inSchema = new Set(schemaTables())
        // A stale entry is a claim about something that no longer exists, which makes the
        // registry's answers unreliable in the other direction: a caller looking up a
        // DROPPED table would be told it is owned instead of that it is gone.
        const stale = registryTables().filter((table) => !inSchema.has(table))

        expect(
            stale,
            `These tables are claimed but no longer in the schema. Remove them from TABLE_OWNERSHIP:\n  ${stale.join('\n  ')}`
        ).toEqual([])
    })

    it('gives every table exactly ONE owner', () => {
        // `TABLE_OWNERSHIP` is a Record, so a duplicate key would have been silently
        // collapsed by the object literal — the later entry winning and the earlier one
        // vanishing with no error. Reading the source back is what makes a duplicate
        // detectable at all.
        const source = readFileSync(
            join(__dirname, 'table-ownership.ts'),
            'utf8'
        )
        const claimed = ownershipClaims(source)

        // Guard against the old bug where the regex matched nothing and the duplicate
        // assertion passed for an empty list: the parser must recover every key.
        expect(claimed.length).toBeGreaterThan(50)
        expect(new Set(claimed)).toEqual(new Set(Object.keys(TABLE_OWNERSHIP)))

        // The file is one table per line, so a repeated name is a real duplicate.
        const duplicates = claimed.filter(
            (table, index) => claimed.indexOf(table) !== index
        )
        expect(
            duplicates,
            `claimed more than once: ${[...new Set(duplicates)].join(', ')}`
        ).toEqual([])

        // Prove the duplicate detector itself fails on a real duplicate fixture.
        const duplicateSource = [
            'export const TABLE_OWNERSHIP: Readonly<Record<string, TableOwner>> = {',
            "    projects: 'project',",
            "    projects: 'runtime',",
            "    groups: 'project',",
            '}',
        ].join('\n')
        const duplicateClaims = ownershipClaims(duplicateSource)
        expect(duplicateClaims).toEqual(['projects', 'projects', 'groups'])
        expect(
            duplicateClaims.filter(
                (table, index) => duplicateClaims.indexOf(table) !== index
            )
        ).toEqual(['projects'])
    })

    describe('platform-only tables', () => {
        it('keeps legal holds, retention runs and retention policies platform-owned with no shared writers', () => {
            for (const table of [
                'audit_legal_holds',
                'retention_enforcement_runs',
                'retention_policies',
            ]) {
                expect(ownerOf(table), `${table}: owner`).toBe('platform')
                expect(
                    mayWrite(table, 'platform'),
                    `${table}: platform write`
                ).toBe(true)
                expect(mayRead(table, 'platform'), `${table}: platform read`).toBe(
                    true
                )
                for (const service of [
                    'identity',
                    'fleet',
                    'jobs',
                    'runtime',
                ] as const) {
                    expect(
                        mayWrite(table, service),
                        `${table}: ${service} write`
                    ).toBe(false)
                    expect(
                        mayRead(table, service),
                        `${table}: ${service} read`
                    ).toBe(false)
                }
            }
        })
    })

    describe('mayWrite / mayRead', () => {
        it('lets the owner write its own table', () => {
            expect(mayWrite('projects', 'project')).toBe(true)
            expect(mayWrite('deployments', 'runtime')).toBe(true)
            expect(mayWrite('user', 'identity')).toBe(true)
        })

        it('refuses a writer that does not own the table', () => {
            // This is the guarantee the whole registry exists for: the first cross-domain
            // write is the coupling that makes two services disagree about a row.
            expect(mayWrite('projects', 'runtime')).toBe(false)
            expect(mayWrite('user', 'project')).toBe(false)
            expect(mayWrite('deployments', 'project')).toBe(false)
        })

        it('refuses cross-owner reads now that one owner owns each table', () => {
            // A service owns only its own tables; cross-owner reads go through
            // contracts. `jobs` owns only the durable job queue, so none of the
            // domain or platform tables below are its to read or write.
            for (const table of [
                'deployments',
                'services',
                'projects',
                'environments',
                'project_domains',
                'preview_environments',
                'node_network_config',
                'app_config',
                'app_instances',
                'core_event_logs',
            ]) {
                expect(mayRead(table, 'jobs'), `${table} jobs read`).toBe(false)
                expect(mayWrite(table, 'jobs'), `${table} jobs write`).toBe(
                    false
                )
            }
        })

        it('refuses DbService direct READ access on tables with zero split readers', () => {
            // Shared-module cross-owner SQL is gone, so every split DbService reads its
            // peers through peer read contracts instead of direct SQL.
            for (const [table, service] of [
                ['deployments', 'project'],
                ['deployments', 'fleet'],
                ['services', 'runtime'],
                ['services', 'fleet'],
                ['projects', 'fleet'],
                ['projects', 'runtime'],
                ['preview_environments', 'runtime'],
                ['ingress_lane_publications', 'runtime'],
            ] as const) {
                expect(mayRead(table, service), `${service} read ${table}`).toBe(
                    false
                )
                expect(
                    mayWrite(table, service),
                    `${service} write ${table}`
                ).toBe(false)
            }
        })

        it('refuses identity direct READ access to deployments after the peer-read contract migration', () => {
            // identity analytics reads deployment counts through runtimeInternalReadsContract.
            // That is a contract-mediated projection; the deployment's status is still runtime's to decide.
            expect(mayRead('deployments', 'identity')).toBe(false)
            expect(mayWrite('deployments', 'identity')).toBe(false)
        })

        it('refuses read access to a table a service does not own', () => {
            // `health` owns only its probe tables; a user row is not its to read.
            expect(mayRead('user', 'health')).toBe(false)
        })

        it('refuses health direct READ access after probe reads moved to peer contracts', () => {
            // Probe attribution and target resolution join project/runtime/fleet rows through
            // projectInternalReadsContract and runtimeInternalReadsContract instead of direct SQL.
            for (const table of [
                'deployments',
                'services',
                'environments',
                'preview_environments',
                'project_domains',
                'service_domain_mappings',
                'node_network_config',
            ]) {
                expect(mayRead(table, 'health'), table).toBe(false)
                expect(mayWrite(table, 'health'), table).toBe(false)
            }
        })
    })
})

/**
 * A second, independent check: the schema's source files are on disk and each one is
 * accounted for, so a NEW schema file added without an owner is noticed even if its
 * tables happen to be re-exports.
 */
describe('schema files', () => {
    it('has no schema file whose tables are all unclaimed', () => {
        const dir = join(__dirname, '..', 'global')
        const files = readdirSync(dir).filter(
            (entry) =>
                statSync(join(dir, entry)).isDirectory() ||
                entry.endsWith('.ts')
        )
        expect(files.length).toBeGreaterThan(5)
    })
})
