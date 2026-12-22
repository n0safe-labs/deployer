import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { ManagedDatabase } from '@deployer/contracts-entities'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { ManagedDatabaseService } from '../../../database/services/managed-database/managed-database.service'
import { provideTo } from '../../../runners/testing'
import { DatabaseBranchStore } from '../repositories/database-branch.repository'

import { DatabaseBranchService } from './database-branch.service'

const NOW = new Date('2026-12-15T12:00:00.000Z')
const SOURCE_ID = '11111111-1111-4111-8111-111111111111'

function source(overrides: Partial<ManagedDatabase> = {}): ManagedDatabase {
    return {
        id: SOURCE_ID,
        projectId: '22222222-2222-4222-8222-222222222222',
        serviceId: '33333333-3333-4333-8333-333333333333',
        name: 'shop-db',
        engine: 'postgres',
        image: 'postgres:16-alpine',
        port: 5432,
        databaseName: 'shop',
        username: 'app',
        volumeName: 'deployer-db-shop',
        status: 'running',
        publicPort: null,
        publicPortExpiresAt: null,
        cpuLimitMillicores: null,
        memoryLimitMb: null,
        metadata: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function makeService(database: ManagedDatabase) {
    const store = {
        countActiveBySource: vi.fn(() => Effect.succeed(0)),
        findBySourceAndName: vi.fn(() => Effect.succeed(null)),
        insert: vi.fn(() => Effect.die('must not insert')),
    }
    const service = provideTo(
        new DatabaseBranchService.live({ now: () => NOW }),
        (effect) =>
            effect.pipe(
                Effect.provideService(DatabaseBranchStore, store as never),
                Effect.provideService(ManagedDatabaseService, {
                    findById: vi.fn(() => Effect.succeed(database)),
                } as never)
            )
    )
    return { service, store }
}

const input = {
    projectId: '22222222-2222-4222-8222-222222222222',
    sourceDatabaseId: SOURCE_ID,
    name: 'pr-1',
    mode: 'live' as const,
    createdBy: 'user-1',
}

describe('database branch service negative checks', () => {
    it('refuses a source database that belongs to another project', async () => {
        const { service, store } = makeService(source())
        const error = await Effect.runPromise(
            Effect.flip(
                service.create({
                    ...input,
                    projectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toContain(
            'does not belong to the named project'
        )
        expect(store.insert).not.toHaveBeenCalled()
    })

    it('refuses a redis source with engine_unsupported naming redis', async () => {
        const { service, store } = makeService(source({ engine: 'redis' }))
        const error = await Effect.runPromise(
            Effect.flip(service.create(input))
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toContain('engine_unsupported')
        expect((error as RuntimeInvalid).reason).toContain('redis')
        expect(store.insert).not.toHaveBeenCalled()
    })

    it('refuses a PITR branch on a non-Postgres engine with branch_source_unsupported naming engine/mode', async () => {
        const { service, store } = makeService(source({ engine: 'mysql' }))
        const error = await Effect.runPromise(
            Effect.flip(
                service.create({
                    ...input,
                    mode: 'pitr',
                    pitrTargetAt: NOW,
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toContain(
            'branch_source_unsupported'
        )
        expect((error as RuntimeInvalid).reason).toContain('mysql')
        expect((error as RuntimeInvalid).reason).toContain('pitr')
        expect(store.insert).not.toHaveBeenCalled()
    })
})
