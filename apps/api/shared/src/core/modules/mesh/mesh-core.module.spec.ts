import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { MeshCoreModule } from './mesh-core.module'
import {
    noopNodeMeshConfigRepository,
    NodeMeshConfigRepository,
    type NodeMeshConfigRepositoryShape,
} from './repositories/node-mesh-config.repository'

type RepositoryProvider = {
    readonly provide?: unknown
    readonly useFactory?: (...args: readonly unknown[]) => unknown
}

function repositoryFactory(): (...args: readonly unknown[]) => unknown {
    const providers = Reflect.getMetadata('providers', MeshCoreModule) as
        readonly RepositoryProvider[] | undefined
    const provider = providers?.find(
        (candidate) => candidate.provide === NodeMeshConfigRepository
    )
    if (!provider?.useFactory) {
        throw new Error('NodeMeshConfigRepository provider not found')
    }
    return provider.useFactory
}

const fakeEnv = (values: Readonly<Record<string, unknown>>) =>
    ({ get: (key: string) => values[key] }) as never

const selectRepository = (
    values: Readonly<Record<string, unknown>>,
    localDb: unknown = {}
) => repositoryFactory()(localDb, fakeEnv(values))

describe('MeshCoreModule NodeMeshConfigRepository provider', () => {
    it('selects the neutral repository in projection mode even when local DB is enabled', () => {
        const repository = selectRepository({
            NODE_LOCAL_DB_ENABLED: true,
            NODE_CONFIG_SOURCE: 'projection',
        })

        expect(repository).toBe(noopNodeMeshConfigRepository)
    })

    it('selects the neutral repository when the local DB is disabled', () => {
        const repository = selectRepository({
            NODE_LOCAL_DB_ENABLED: false,
            NODE_CONFIG_SOURCE: 'prefer',
        })

        expect(repository).toBe(noopNodeMeshConfigRepository)
    })

    it('keeps the SQLite repository when the local DB is enabled outside projection mode', async () => {
        const use = vi.fn((_operation: string, _run: unknown) =>
            Effect.succeed([])
        )
        const repository = selectRepository(
            {
                NODE_LOCAL_DB_ENABLED: true,
                NODE_CONFIG_SOURCE: 'prefer',
            },
            { use }
        ) as NodeMeshConfigRepositoryShape

        expect(repository).not.toBe(noopNodeMeshConfigRepository)
        expect(await Effect.runPromise(repository.find())).toBeNull()
        expect(use).toHaveBeenCalledWith(
            'node_mesh_config.find',
            expect.any(Function)
        )
    })
})
