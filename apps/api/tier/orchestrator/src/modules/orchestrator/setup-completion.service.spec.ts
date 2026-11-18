import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    NodeConfigRepositoryShape,
    NodeConfigRow,
} from '@deployer/node-state'

import {
    SetupCompletionService,
    SetupStateNotPersisted,
} from './setup-completion.service'

const row = {
    id: 'row-id',
    nodeId: 'node-1',
    strategy: 'local',
    setupState: 'not_started',
    databaseUrl: null,
    databaseProvisioning: 'local',
    meshUrlsSnapshot: [],
} as unknown as NodeConfigRow

function make(stored: NodeConfigRow | null) {
    const upsert = vi.fn((data: unknown) =>
        Effect.succeed({ ...row, ...(data as object) })
    )
    const repository = {
        find: () => Effect.succeed(stored),
        upsert,
    } as unknown as NodeConfigRepositoryShape
    return { service: new SetupCompletionService.live(repository), upsert }
}

const run = Effect.runPromise

describe('SetupCompletionService', () => {
    it('writes setup_done over the persisted row, preserving the choices', async () => {
        const { service, upsert } = make(row)

        await run(service.markDone())

        expect(upsert).toHaveBeenCalledWith({
            nodeId: 'node-1',
            strategy: 'local',
            setupState: 'setup_done',
            databaseUrl: null,
            databaseProvisioning: 'local',
            meshUrlsSnapshot: [],
        })
    })

    it('refuses to mark a node with no wizard choices as configured', async () => {
        const { service, upsert } = make(null)

        const error: unknown = await run(service.markDone()).catch(
            (failure: unknown) => failure
        )

        expect(error).toBeInstanceOf(SetupStateNotPersisted)
        expect(upsert).not.toHaveBeenCalled()
    })
})
