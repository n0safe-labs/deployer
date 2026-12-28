import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { appConfig } from '@deployer/schema/global/platform/app-config'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    DatabasePort,
    PlatformDatabasePort,
} from '@deployer/shared/core/modules/database/storage'

import { RegistryGcStore } from './registry-gc.store'

function fakeDb(rowsByTable: Map<unknown, unknown[]> = new Map()) {
    const queriedTables: unknown[] = []
    const inserted: { table: unknown; values: Record<string, unknown> }[] = []
    let currentTable: unknown
    let insertTable: unknown
    let currentRows: unknown[] = []
    const chain = {
        select: () => chain,
        from: (table: unknown) => {
            currentTable = table
            queriedTables.push(table)
            currentRows = rowsByTable.get(table) ?? []
            return chain
        },
        innerJoin: () => chain,
        where: () => chain,
        limit: () => Effect.succeed(currentRows),
        insert: (table: unknown) => {
            insertTable = table
            return chain
        },
        values: (values: Record<string, unknown>) => {
            inserted.push({ table: insertTable, values })
            return chain
        },
        onConflictDoUpdate: () => Effect.succeed(undefined),
        [Symbol.iterator]() {
            let started = false
            return {
                next(value?: unknown) {
                    if (!started) {
                        started = true
                        return {
                            done: false as const,
                            value: Effect.succeed(currentRows),
                        }
                    }
                    return { done: true as const, value }
                },
                [Symbol.iterator]() {
                    return this
                },
            }
        },
    }
    return { db: chain, queriedTables, inserted }
}

const brokenDatabase = {
    get db(): never {
        throw new Error('Wrong database handle used for platform access')
    },
}

describe('RegistryGcStore platform fallback', () => {
    it('reads the deployment ledger through DatabasePort', async () => {
        const runtime = fakeDb(
            new Map([
                [
                    deployments,
                    [
                        {
                            containerImage: 'ghcr.io/acme/app:latest',
                            imageDigest: null,
                            releaseManifest: null,
                        },
                    ],
                ],
            ])
        )
        const store = new RegistryGcStore.live()

        const references = await Effect.runPromise(
            store.listProtectedReferences().pipe(
                Effect.provideService(DatabasePort, {
                    db: runtime.db,
                } as never),
                Effect.provideService(
                    PlatformDatabasePort,
                    brokenDatabase as never
                )
            )
        )

        expect(references.imageReferences.has('ghcr.io/acme/app:latest')).toBe(
            true
        )
        expect(runtime.queriedTables).toContain(deployments)
    })

    it('reads and writes the reclaim ledger through PlatformDatabasePort when no platform store is present', async () => {
        const platform = fakeDb(
            new Map([
                [
                    appConfig,
                    [{ value: JSON.stringify({ bytes: 50 }) }],
                ],
            ])
        )
        const store = new RegistryGcStore.live()

        await Effect.runPromise(
            store.recordReclaimedBytes(25).pipe(
                Effect.provideService(DatabasePort, brokenDatabase as never),
                Effect.provideService(PlatformDatabasePort, {
                    db: platform.db,
                } as never)
            )
        )

        expect(platform.queriedTables).toEqual([appConfig])
        expect(platform.inserted).toHaveLength(1)
        expect(platform.inserted[0]?.table).toBe(appConfig)
        const value = platform.inserted[0]?.values.value
        expect(typeof value).toBe('string')
        expect(JSON.parse(value as string)).toMatchObject({ bytes: 75 })
    })
})
