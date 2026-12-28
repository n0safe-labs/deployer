import { Effect } from 'effect'
import { beforeAll, describe, expect, it } from 'vitest'

import { configureSchemaCodecs } from '@deployer/schema/codecs/codec-registry'
import { appConfig } from '@deployer/schema/global/platform/app-config'
import { vaultSecretsProviderConfigSchema } from '@deployer/runtime-contracts/modules/secrets-providers'
import {
    DatabasePort,
    PlatformDatabasePort,
} from '@deployer/shared/core/modules/database/storage'

import { secretsProviderConfigKey } from './secrets-provider.model'
import { SecretsProviderStore } from './secrets-provider.store'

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
    rows: { value: string; updatedAt?: Date; updatedBy?: string | null }[] = []
) {
    const queriedTables: unknown[] = []
    const inserted: { table: unknown; values: Record<string, unknown> }[] = []
    const deleted: unknown[] = []
    let insertTable: unknown
    let deleting = false
    const chain = {
        select: () => {
            deleting = false
            return chain
        },
        from: (table: unknown) => {
            queriedTables.push(table)
            return chain
        },
        where: () =>
            deleting ? Effect.succeed(undefined) : chain,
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
        delete: (table: unknown) => {
            deleted.push(table)
            deleting = true
            return chain
        },
    }
    return { db: chain, queriedTables, inserted, deleted }
}

const brokenRuntimeDatabase = {
    get db(): never {
        throw new Error('Platform fallback must not read DatabasePort')
    },
}

const vault = vaultSecretsProviderConfigSchema.parse({
    type: 'vault',
    enabled: true,
    name: 'vault',
    address: 'https://vault.test',
    mount: 'secret',
    authMethod: 'token',
    token: 'vault-token',
})

describe('SecretsProviderStore platform fallback', () => {
    it('reads app_config through PlatformDatabasePort when no platform store is present', async () => {
        const platform = fakePlatformDb()
        const store = new SecretsProviderStore.live()

        const read = await Effect.runPromise(
            store.readStored('vault').pipe(
                Effect.provideService(PlatformDatabasePort, {
                    db: platform.db,
                } as never),
                Effect.provideService(DatabasePort, brokenRuntimeDatabase as never)
            )
        )

        expect(read).toEqual({ state: 'absent' })
        expect(platform.queriedTables).toEqual([appConfig])
    })

    it('writes and deletes app_config through PlatformDatabasePort when no platform store is present', async () => {
        const platform = fakePlatformDb()
        const store = new SecretsProviderStore.live()

        const saved = await Effect.runPromise(
            store.save(vault, 'user-1').pipe(
                Effect.provideService(PlatformDatabasePort, {
                    db: platform.db,
                } as never),
                Effect.provideService(DatabasePort, brokenRuntimeDatabase as never)
            )
        )
        expect(saved).toEqual(vault)
        expect(platform.inserted).toHaveLength(1)
        expect(platform.inserted[0]?.table).toBe(appConfig)
        expect(platform.inserted[0]?.values).toMatchObject({
            key: secretsProviderConfigKey('vault'),
            updatedBy: 'user-1',
        })

        await Effect.runPromise(
            store.remove('vault').pipe(
                Effect.provideService(PlatformDatabasePort, {
                    db: platform.db,
                } as never),
                Effect.provideService(DatabasePort, brokenRuntimeDatabase as never)
            )
        )
        expect(platform.deleted).toEqual([appConfig])
    })
})
