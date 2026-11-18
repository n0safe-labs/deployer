import { Database } from 'bun:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { seedNodeConfigPlugin } from './node-config-seed'

/**
 * The fixture DEPLOY-116/117 depend on: without a `node_config` row the tier cannot boot
 * (`Cannot start Better Auth: this node has no platform secret`). This checks the row the
 * plugin writes, without booting Nest.
 */
describe('seedNodeConfigPlugin', () => {
    const dirs: string[] = []

    afterAll(async () => {
        for (const dir of dirs) await rm(dir, { recursive: true, force: true })
    })

    async function runPlugin(): Promise<string> {
        const dir = await mkdtemp(path.join(tmpdir(), 'deployer-seed-'))
        dirs.push(dir)
        const databasePath = path.join(dir, 'local.db')
        const hook = seedNodeConfigPlugin.onEnvironmentPrepared
        if (hook === undefined) throw new Error('plugin has no hook')
        await hook({
            instanceKey: 'seed-spec',
            databaseName: 'seed_spec',
            databaseUrl: 'postgres://unused',
            postgresContainer: {
                getConnectionUri: () => 'postgres://unused',
                stop: () => Promise.resolve(undefined),
            },
            env: { NODE_LOCAL_DB_PATH: databasePath },
        })
        return databasePath
    }

    it('migrates the local schema and writes the platform secret', async () => {
        const databasePath = await runPlugin()
        const client = new Database(databasePath, { readonly: true })
        try {
            const row = client
                .query(
                    'select node_id, platform_secret, platform_secret_generation from node_config where id = 1'
                )
                .get() as {
                node_id: string
                platform_secret: string
                platform_secret_generation: number
            }
            expect(row.node_id.length).toBeGreaterThan(0)
            expect(row.platform_secret).toMatch(/^[0-9a-f]{64}$/)
            expect(row.platform_secret_generation).toBe(1)
        } finally {
            client.close()
        }
    })

    it('is idempotent: a second pass keeps one row with a secret', async () => {
        const databasePath = await runPlugin()
        const hook = seedNodeConfigPlugin.onEnvironmentPrepared
        if (hook === undefined) throw new Error('plugin has no hook')
        await hook({
            instanceKey: 'seed-spec',
            databaseName: 'seed_spec',
            databaseUrl: 'postgres://unused',
            postgresContainer: {
                getConnectionUri: () => 'postgres://unused',
                stop: () => Promise.resolve(undefined),
            },
            env: { NODE_LOCAL_DB_PATH: databasePath },
        })

        const client = new Database(databasePath, { readonly: true })
        try {
            const count = client
                .query('select count(*) as n from node_config')
                .get() as { n: number }
            const row = client
                .query('select platform_secret from node_config where id = 1')
                .get() as { platform_secret: string }
            expect(count.n).toBe(1)
            expect(row.platform_secret).toMatch(/^[0-9a-f]{64}$/)
        } finally {
            client.close()
        }
    })
})
