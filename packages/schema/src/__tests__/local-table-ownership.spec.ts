import { getTableName, type Table } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import * as localSchema from '../local'
import { LOCAL_TABLE_OWNERSHIP } from '../ownership/local-table-ownership'

/**
 * The local SQLite file is node state; every table in it belongs to the node.
 *
 * A table added to `src/local` without a claim fails here, and a table claimed
 * without existing fails too. That keeps "the local DB is node-scoped" a fact
 * the build checks, not a convention a future service-local table can erode.
 */
function localTableNames(): string[] {
    const names: string[] = []
    for (const value of Object.values(localSchema as Record<string, unknown>)) {
        if (value === null || typeof value !== 'object') continue
        let name: unknown
        try {
            name = getTableName(value as unknown as Table)
        } catch {
            continue
        }
        if (typeof name === 'string' && name.length > 0) names.push(name)
    }
    return [...new Set(names)].sort()
}

describe('local table ownership', () => {
    it('finds the local tables, so a broken detector cannot pass vacuously', () => {
        expect(localTableNames().length).toBeGreaterThan(5)
    })

    it('claims every local table and nothing else', () => {
        const tables = localTableNames()
        const claimed = Object.keys(LOCAL_TABLE_OWNERSHIP).sort()

        expect(claimed).toEqual(tables)
        for (const table of tables) {
            expect(LOCAL_TABLE_OWNERSHIP[table], table).toBe('node')
        }
    })
})
