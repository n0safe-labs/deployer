import { Effect } from 'effect'
import { beforeAll, describe, expect, it } from 'vitest'

import { configureSchemaCodecs } from '@deployer/schema/codecs/codec-registry'
import { appConfig } from '@deployer/schema/global/platform/app-config'
import { buildServerConfigSchema } from '@deployer/runtime-contracts'
import {
    DatabasePort,
    PlatformDatabasePort,
} from '@deployer/shared/core/modules/database/storage'

import { BUILD_SERVER_CONFIG_KEY } from './build-server.model'
import { BuildServerConfigStore } from './build-server.store'

beforeAll(() => {
    configureSchemaCodecs({
        sealing: {
            seal: (plaintext) =>
                `enc:v1:${Buffer.from(plaintext).toString('base64')}`,
            open: (stored) =>
                Buffer.from(stored.slice('enc:v1:'.length), 'base64').toString(
                    'utf8'
                ),
        },
    })
})

function fakePlatformDb(
    rows: { value: string; updatedAt?: Date }[] = []
) {
    const queriedTables: unknown[] = []
    const inserted: { table: unknown; values: Record<string, unknown> }[] = []
    let insertTable: unknown
    const chain = {
        select: () => chain,
        from: (table: unknown) => {
            queriedTables.push(table)
            return chain
        },
        where: () => chain,
        limit: () => Effect.succeed(rows),
        insert: (table: unknown) => {
            insertTable = table
            return chain
        },
        values: (values: Record<string, unknown>) => {
            inserted.push({ table: insertTable, values })
            return chain
        },
        onConflictDoUpdate: () => Effect.succeed(undefined),
        *[Symbol.iterator]() {
            yield Effect.succeed(undefined)
        },
    }
    return { db: chain, queriedTables, inserted }
}

const brokenRuntimeDatabase = {
    get db(): never {
        throw new Error('Platform fallback must not read DatabasePort')
    },
}

describe('BuildServerConfigStore platform fallback', () => {
    it('reads app_config through PlatformDatabasePort when no platform store is present', async () => {
        const platform = fakePlatformDb()
        const store = new BuildServerConfigStore.live()

        const read = await Effect.runPromise(
            store.readStored().pipe(
                Effect.provideService(PlatformDatabasePort, {
                    db: platform.db,
                } as never),
                Effect.provideService(DatabasePort, brokenRuntimeDatabase as never)
            )
        )

        expect(read).toEqual({ state: 'absent' })
        expect(platform.queriedTables).toEqual([appConfig])
    })

    it('writes app_config through PlatformDatabasePort when no platform store is present', async () => {
        const platform = fakePlatformDb()
        const store = new BuildServerConfigStore.live()
        const config = buildServerConfigSchema.parse({
            enabled: true,
            name: 'builder-1',
            url: 'https://build.example.com:2376',
            concurrency: 2,
        })

        const saved = await Effect.runPromise(
            store.save(config, 'user-1').pipe(
                Effect.provideService(PlatformDatabasePort, {
                    db: platform.db,
                } as never),
                Effect.provideService(DatabasePort, brokenRuntimeDatabase as never)
            )
        )

        expect(saved.name).toBe('builder-1')
        expect(platform.inserted).toHaveLength(1)
        expect(platform.inserted[0]?.table).toBe(appConfig)
        expect(platform.inserted[0]?.values).toMatchObject({
            key: BUILD_SERVER_CONFIG_KEY,
            updatedBy: 'user-1',
        })
    })
})
