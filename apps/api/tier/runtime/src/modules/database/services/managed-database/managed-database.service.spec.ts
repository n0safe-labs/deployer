import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { ManagedDatabase } from '@deployer/contracts-entities'

import { RuntimeNotFound } from '../../../../core/runtime.errors'
import { provideTo } from '../../../runners/testing'
import { ManagedDatabaseStore } from '../../repositories/managed-database.repository'

import { ManagedDatabaseService } from './managed-database.service'

const NOW = new Date('2026-12-08T12:00:00.000Z')
const DATABASE_ID = '11111111-1111-4111-8111-111111111111'

const DATABASE: ManagedDatabase = {
    id: DATABASE_ID,
    projectId: '22222222-2222-4222-8222-222222222222',
    serviceId: '33333333-3333-4333-8333-333333333333',
    name: 'orders',
    engine: 'postgres',
    image: 'postgres:16-alpine',
    port: 5432,
    databaseName: 'app',
    username: 'app',
    volumeName: 'deployer-db-orders',
    status: 'running',
    publicPort: null,
    publicPortExpiresAt: null,
    cpuLimitMillicores: null,
    memoryLimitMb: null,
    metadata: null,
    createdAt: NOW,
    updatedAt: NOW,
}

function makeService(row: ManagedDatabase | null) {
    const findById = vi.fn(() => Effect.succeed(row))
    const findCredentials = vi.fn(() =>
        Effect.succeed({ ...DATABASE, password: 'must-not-be-read' })
    )
    const service = provideTo(ManagedDatabaseService.live, (effect) =>
        effect.pipe(
            Effect.provideService(ManagedDatabaseStore, {
                findById,
                findCredentials,
            } as never)
        )
    )
    return { service, findById, findCredentials }
}

describe('the managed-database connection helper', () => {
    it('builds commands from the row without decrypting the password', async () => {
        const { service, findById, findCredentials } = makeService(DATABASE)

        const helper = await Effect.runPromise(
            service.connectionHelper(DATABASE_ID)
        )

        expect(findById).toHaveBeenCalledWith(DATABASE_ID)
        expect(findCredentials).not.toHaveBeenCalled()
        expect(helper.urlTemplate).toBe(
            'postgresql://app:<password>@db-22222222-orders:5432/app'
        )
        expect(helper.commands[0]?.command).toBe('psql "$DATABASE_URL"')
        expect(JSON.stringify(helper)).not.toContain('must-not-be-read')
    })

    it('reports a missing database instead of inventing a helper', async () => {
        const { service, findCredentials } = makeService(null)

        const error = await Effect.runPromise(
            Effect.flip(service.connectionHelper(DATABASE_ID))
        )

        expect(error).toBeInstanceOf(RuntimeNotFound)
        expect(findCredentials).not.toHaveBeenCalled()
    })
})
