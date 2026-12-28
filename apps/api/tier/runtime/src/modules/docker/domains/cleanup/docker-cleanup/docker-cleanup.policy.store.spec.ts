import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { appConfig } from '@deployer/schema/global/platform/app-config'
import {
    dockerCleanupPolicySchema,
    type DockerCleanupPolicy,
} from '@deployer/runtime-contracts/modules/docker/cleanup'
import {
    DatabasePort,
    PlatformDatabasePort,
} from '@deployer/shared/core/modules/database/storage'

import {
    DOCKER_CLEANUP_POLICY_KEY,
    DockerCleanupPolicyStore,
} from './docker-cleanup.policy.store'

function fakePlatformDb(rows: { value: string }[] = []) {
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

const policy: DockerCleanupPolicy = dockerCleanupPolicySchema.parse({
    enabled: true,
    diskThresholdPercent: 80,
    minAgeHours: 1,
    danglingImagesOnly: false,
})

describe('DockerCleanupPolicyStore platform fallback', () => {
    it('reads the policy from app_config through PlatformDatabasePort when no platform store is present', async () => {
        const platform = fakePlatformDb([
            { value: JSON.stringify(policy) },
        ])
        const store = new DockerCleanupPolicyStore.live()

        const read = await Effect.runPromise(
            store.get().pipe(
                Effect.provideService(PlatformDatabasePort, {
                    db: platform.db,
                } as never),
                Effect.provideService(DatabasePort, brokenRuntimeDatabase as never)
            )
        )

        expect(read).toEqual(policy)
        expect(platform.queriedTables).toEqual([appConfig])
    })

    it('writes the policy to app_config through PlatformDatabasePort when no platform store is present', async () => {
        const platform = fakePlatformDb()
        const store = new DockerCleanupPolicyStore.live()

        const saved = await Effect.runPromise(
            store.save(policy, 'user-1').pipe(
                Effect.provideService(PlatformDatabasePort, {
                    db: platform.db,
                } as never),
                Effect.provideService(DatabasePort, brokenRuntimeDatabase as never)
            )
        )

        expect(saved).toEqual(policy)
        expect(platform.inserted).toHaveLength(1)
        expect(platform.inserted[0]?.table).toBe(appConfig)
        expect(platform.inserted[0]?.values).toMatchObject({
            key: DOCKER_CLEANUP_POLICY_KEY,
            updatedBy: 'user-1',
        })
    })
})
