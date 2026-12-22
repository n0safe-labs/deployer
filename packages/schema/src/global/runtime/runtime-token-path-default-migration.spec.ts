import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it, vi } from 'vitest'

// The table's foreign-key targets pull in unrelated schema packages whose
// workspace build artifacts are absent in source-only test runs.
vi.mock('../project/deployment', () => ({
    projects: { id: { name: 'id' } },
    services: { id: { name: 'id' } },
}))
vi.mock('./deployment', () => ({
    deployments: { id: { name: 'id' } },
}))

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { deploymentRuntimeBindings } from './deployment-runtime-binding'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0319_runtime_token_path_default')
)
const sql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = sql.replace(/\s+/g, ' ').trim()

describe('0319 runtime token path default migration', () => {
    it('ships at slot 0319 after 0318 in global order with unique names', () => {
        expect(migration?.name).toBe(
            '20261216012000_0319_runtime_token_path_default'
        )
        expect(sql).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual(
            [...names].sort((left, right) => left.localeCompare(right))
        )
        const previous = names.findIndex((name) =>
            name.endsWith('_0318_app_instance_token_lifecycle')
        )
        const index = names.findIndex((name) =>
            name.endsWith('_0319_runtime_token_path_default')
        )
        expect(previous).toBeGreaterThanOrEqual(0)
        expect(index).toBeGreaterThan(previous)
        expect(names.filter((name) => name.includes('_0319_'))).toEqual([
            '20261216012000_0319_runtime_token_path_default',
        ])
    })

    it('sets the unified default and migrates only rows still on the old default', () => {
        expect(flat).toContain(
            `ALTER TABLE "deployment_runtime_bindings" ALTER COLUMN "token_path" SET DEFAULT '/run/deployer-runtime-token/token'`
        )
        expect(flat).toContain(
            `UPDATE "deployment_runtime_bindings" SET "token_path" = '/run/deployer-runtime-token/token' WHERE "token_path" = '/run/deployer-runtime/token'`
        )
        expect(
            flat.indexOf(`ALTER COLUMN "token_path" SET DEFAULT`)
        ).toBeLessThan(flat.indexOf(`UPDATE "deployment_runtime_bindings"`))
    })

    it('matches the Drizzle table default', () => {
        const tokenPath = getTableConfig(
            deploymentRuntimeBindings
        ).columns.find((column) => column.name === 'token_path')
        expect(tokenPath?.notNull).toBe(true)
        expect(tokenPath?.default).toBe('/run/deployer-runtime-token/token')
        expect(flat).toContain(`SET DEFAULT '${String(tokenPath?.default)}'`)
    })
})
