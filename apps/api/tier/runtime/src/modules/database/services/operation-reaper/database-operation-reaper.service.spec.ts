import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { provideTo } from '../../../runners/testing'
import {
    databaseImportContainerName,
    databaseImportVolumeName,
} from '../../database-import/database-import.rules'
import { DatabaseImportStore } from '../../repositories/database-import.repository'
import { DatabaseOperationStore } from '../../repositories/database-operation.repository'

import { DatabaseOperationReaper } from './database-operation-reaper.service'

const NOW = new Date('2026-12-15T10:00:00.000Z')
const EXECUTION_ID = '11111111-1111-4111-8111-111111111111'

function operation(overrides: Record<string, unknown> = {}) {
    return {
        id: '22222222-2222-4222-8222-222222222222',
        databaseId: '33333333-3333-4333-8333-333333333333',
        databaseName: 'orders',
        kind: 'import',
        status: 'failed',
        state: 'interrupted',
        actor: null,
        attempt: 1,
        params: { executionId: EXECUTION_ID },
        result: null,
        errorCode: 'operation_interrupted',
        error: 'operation_interrupted: stale',
        leased: null,
        startedAt: NOW,
        finishedAt: NOW,
        createdAt: NOW,
        ...overrides,
    }
}

function makeService(input: {
    readonly reaped: readonly ReturnType<typeof operation>[]
}) {
    const removeIfExists = vi.fn(() => Effect.void)
    const removeVolume = vi.fn(() => Effect.void)
    const finishImport = vi.fn(() => Effect.void)
    const reapStale = vi.fn(() => Effect.succeed(input.reaped))
    const docker = {
        containers: { removeIfExists },
        volumes: { remove: removeVolume },
    }
    const service = provideTo(new DatabaseOperationReaper.live(), (effect) =>
        effect.pipe(
            Effect.provideService(DatabaseOperationStore, {
                reapStale,
            } as never),
            Effect.provideService(DockerEngine, docker as never),
            Effect.provideService(DatabaseImportStore, {
                finish: finishImport,
            } as never)
        )
    )
    return {
        service,
        reapStale,
        removeIfExists,
        removeVolume,
        finishImport,
    }
}

describe('database operation reaper', () => {
    it('marks stale operations interrupted through the store and cleans deterministic import resources', async () => {
        const h = makeService({ reaped: [operation()] })

        const result = await Effect.runPromise(
            h.service.reapStale({ now: NOW, staleMs: 1_000 })
        )

        expect(h.reapStale).toHaveBeenCalledWith(NOW, 1_000)
        expect(h.removeIfExists).toHaveBeenCalledWith(
            databaseImportContainerName(EXECUTION_ID),
            { removeVolumes: true }
        )
        expect(h.removeVolume).toHaveBeenCalledWith(
            databaseImportVolumeName(EXECUTION_ID)
        )
        expect(h.finishImport).toHaveBeenCalledWith(
            EXECUTION_ID,
            expect.objectContaining({ status: 'failed' })
        )
        expect(result).toMatchObject({ cleaned: 1 })
        expect(result.reaped).toHaveLength(1)
    })

    it('does not touch Docker for a reaped operation without deterministic execution params', async () => {
        const h = makeService({
            reaped: [operation({ kind: 'resize', params: null })],
        })

        const result = await Effect.runPromise(h.service.reapStale())

        expect(result.cleaned).toBe(0)
        expect(h.removeIfExists).not.toHaveBeenCalled()
        expect(h.finishImport).not.toHaveBeenCalled()
    })
})
