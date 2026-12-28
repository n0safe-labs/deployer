import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { appConfig } from '@deployer/schema/global/platform/app-config'
import { meteringSamples } from '@deployer/schema/global/runtime/metering'

import { MeteringRepository } from './metering.repository'

function fakePlatformDb(rows: { value: string }[]) {
    const queriedTables: unknown[] = []
    const chain = {
        select: () => chain,
        from: (table: unknown) => {
            queriedTables.push(table)
            return chain
        },
        where: () => chain,
        limit: () => Effect.succeed(rows),
    }
    return { db: chain, queriedTables }
}

function fakeRuntimeDb() {
    const queriedTables: unknown[] = []
    const chain = {
        delete: (table: unknown) => {
            queriedTables.push(table)
            return chain
        },
        where: () => chain,
        returning: () => Effect.succeed([{ id: 'row-1' }]),
    }
    return { db: chain, queriedTables }
}

const brokenDatabase = {
    get db(): never {
        throw new Error('Wrong database handle used')
    },
}

describe('MeteringRepository database split', () => {
    it('reads the registry reclaim ledger through the platform database handle', async () => {
        const platform = fakePlatformDb([
            { value: JSON.stringify({ bytes: 42 }) },
        ])
        const repository = new MeteringRepository(
            brokenDatabase as never,
            undefined,
            { db: platform.db } as never
        )

        const bytes = await Effect.runPromise(
            repository.getRegistryReclaimedBytes()
        )

        expect(bytes).toBe(42)
        expect(platform.queriedTables).toEqual([appConfig])
    })

    it('keeps runtime metering tables on the runtime database handle', async () => {
        const runtime = fakeRuntimeDb()
        const repository = new MeteringRepository(
            { db: runtime.db } as never,
            undefined,
            brokenDatabase as never
        )

        const deleted = await Effect.runPromise(
            repository.deleteSamplesBefore(new Date('2026-01-01T00:00:00.000Z'))
        )

        expect(deleted).toBe(1)
        expect(runtime.queriedTables).toEqual([meteringSamples])
    })
})
