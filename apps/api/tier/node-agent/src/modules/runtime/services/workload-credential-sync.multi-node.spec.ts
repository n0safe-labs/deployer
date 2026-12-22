import { DatabaseSync } from 'node:sqlite'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadCredentialSyncInput } from '@deployer/node-agent-contracts/node/workload-credentials'

import {
    AgentStore,
    agentStoreOver,
} from '../../../local/agent-store/agent-store'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    WorkloadCredentialSync,
    WorkloadCredentialSyncRefused,
} from './workload-credential-sync.service'

const PLATFORM_NODE_ID = '00000000-0000-4000-8000-0000000000b4'

const projection = (
    overrides: Partial<WorkloadCredentialSyncInput['credentials'][number]> = {}
): WorkloadCredentialSyncInput['credentials'][number] => ({
    credentialId: 'credential-multi-1',
    tokenHash: 'a'.repeat(64),
    organizationId: 'org-1',
    projectId: 'project-1',
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    nodeId: 'node-b',
    scopes: ['identity'],
    status: 'active',
    generation: 1,
    issuedAt: 1_000,
    expiresAt: 9_000,
    rotatedFrom: null,
    overlapExpiresAt: null,
    revokedAt: null,
    ...overrides,
})

function fixture(nodeId = 'node-b', platformNodeId?: string) {
    const store = agentStoreOver(new DatabaseSync(':memory:') as never)
    const identity = { nodeId }
    const sync = new WorkloadCredentialSync.live()
    const provide = <A, E>(
        effect: Effect.Effect<A, E, AgentStore | NodeIdentity>
    ) => {
        const withDeps = effect.pipe(
            Effect.provideService(AgentStore, store),
            Effect.provideService(NodeIdentity, identity)
        )
        return platformNodeId === undefined
            ? withDeps
            : withDeps.pipe(
                  Effect.provideService(NodeState, {
                      state: () =>
                          Effect.succeed({
                              agentId: nodeId,
                              configured: true,
                              config: { nodeId: platformNodeId },
                          }),
                  } as never)
              )
    }
    const run = <A, E>(
        effect: Effect.Effect<A, E, AgentStore | NodeIdentity>
    ) => Effect.runPromise(provide(effect))
    const settle = <A, E>(
        effect: Effect.Effect<A, E, AgentStore | NodeIdentity>
    ) =>
        Effect.runPromise(
            provide(effect).pipe(
                Effect.match({
                    onSuccess: (value) => ({ ok: true as const, value }),
                    onFailure: (error) => ({ ok: false as const, error }),
                })
            )
        )
    return { store, sync, run, settle }
}

describe('WorkloadCredentialSync multi-node projections', () => {
    it('accepts a target-node projection whose nodeId matches the local node', async () => {
        const { store, sync, run } = fixture('node-b')
        const result = await run(
            sync.sync({
                nodeId: 'node-b',
                syncedAt: 5_000,
                credentials: [
                    projection({ nodeId: 'node-b' }),
                    projection({
                        credentialId: 'credential-retiring',
                        nodeId: 'node-b',
                        status: 'retiring',
                        overlapExpiresAt: 8_000,
                    }),
                ],
            })
        )
        expect(result).toEqual({
            nodeId: 'node-b',
            syncedAt: 5_000,
            synced: 2,
        })
        expect(
            await run(store.workloadCredential('credential-multi-1'))
        ).toMatchObject({ nodeId: 'node-b' })
    })

    it('accepts the configured platform nodeId alias for a target-node snapshot', async () => {
        const { store, sync, run } = fixture('agent-node-b', PLATFORM_NODE_ID)
        const result = await run(
            sync.sync({
                nodeId: PLATFORM_NODE_ID,
                syncedAt: 5_000,
                credentials: [projection({ nodeId: PLATFORM_NODE_ID })],
            })
        )
        expect(result).toEqual({
            nodeId: PLATFORM_NODE_ID,
            syncedAt: 5_000,
            synced: 1,
        })
        expect(
            await run(store.workloadCredential('credential-multi-1'))
        ).toMatchObject({ nodeId: PLATFORM_NODE_ID })
    })

    it('rejects a foreign node snapshot and foreign credential even with a platform alias', async () => {
        const { sync, settle } = fixture('agent-node-b', PLATFORM_NODE_ID)
        expect(
            (
                await settle(
                    sync.sync({
                        nodeId: 'node-other',
                        syncedAt: 5_000,
                        credentials: [],
                    })
                )
            ).ok
        ).toBe(false)
        const foreignCredential = await settle(
            sync.sync({
                nodeId: PLATFORM_NODE_ID,
                syncedAt: 5_000,
                credentials: [projection({ nodeId: 'node-other' })],
            })
        )
        expect(foreignCredential.ok).toBe(false)
    })

    it('rejects a snapshot carrying another node projection or foreign snapshot node', async () => {
        const { sync, settle } = fixture('node-b')
        const foreignProjection = await settle(
            sync.sync({
                nodeId: 'node-b',
                syncedAt: 5_000,
                credentials: [projection({ nodeId: 'node-a' })],
            })
        )
        expect(foreignProjection.ok).toBe(false)
        if (!foreignProjection.ok) {
            expect(foreignProjection.error).toBeInstanceOf(
                WorkloadCredentialSyncRefused
            )
        }
        const foreignSnapshot = await settle(
            sync.sync({
                nodeId: 'node-a',
                syncedAt: 5_000,
                credentials: [],
            })
        )
        expect(foreignSnapshot.ok).toBe(false)
    })
})
