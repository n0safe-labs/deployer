import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { retentionPolicies } from '@deployer/schema/global/platform/retention'
import { runtimeLogs } from '@deployer/schema/global/runtime/logs'

import { RuntimeLogsRepository } from './runtime-logs.repository'

function fakePlatformDb(
    rows: { enabled: boolean; retentionDays: number; maxRows: number }[]
) {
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
        select: () => chain,
        from: (table: unknown) => {
            queriedTables.push(table)
            return chain
        },
        where: () => chain,
        groupBy: () =>
            Effect.succeed([
                {
                    containerId: 'container-1',
                    occurredAt: new Date('2026-12-08T11:59:00.000Z'),
                },
            ]),
    }
    return { db: chain, queriedTables }
}

const brokenDatabase = {
    get db(): never {
        throw new Error('Wrong database handle used')
    },
}

describe('RuntimeLogsRepository database split', () => {
    it('reads the retention policy through the platform database handle when no platform store is present', async () => {
        const platform = fakePlatformDb([
            { enabled: true, retentionDays: 30, maxRows: 50_000 },
        ])
        const repository = new RuntimeLogsRepository(
            brokenDatabase as never,
            undefined,
            { db: platform.db } as never
        )

        const policy = await Effect.runPromise(
            repository.readRetentionPolicy()
        )

        expect(policy).toEqual({
            enabled: true,
            retentionDays: 30,
            maxRows: 50_000,
        })
        expect(platform.queriedTables).toEqual([retentionPolicies])
    })

    it('keeps runtime log tables on the runtime database handle', async () => {
        const runtime = fakeRuntimeDb()
        const repository = new RuntimeLogsRepository(
            { db: runtime.db } as never,
            undefined,
            brokenDatabase as never
        )

        const latest = await Effect.runPromise(
            repository.latestByContainer(['container-1'])
        )

        expect(latest.get('container-1')).toEqual(
            new Date('2026-12-08T11:59:00.000Z')
        )
        expect(runtime.queriedTables).toEqual([runtimeLogs])
    })
})
