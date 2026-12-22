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

const PLATFORM_NODE_ID = '00000000-0000-4000-8000-0000000000b3'

const projection = (
    overrides: Partial<WorkloadCredentialSyncInput['credentials'][number]> = {}
): WorkloadCredentialSyncInput['credentials'][number] => ({
    credentialId: 'credential-1',
    tokenHash: 'a'.repeat(64),
    organizationId: 'org-1',
    projectId: 'project-1',
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    nodeId: 'node-a',
    scopes: ['identity', 'discovery'],
    status: 'active',
    generation: 1,
    issuedAt: 1_000,
    expiresAt: 9_000,
    rotatedFrom: null,
    overlapExpiresAt: null,
    revokedAt: null,
    ...overrides,
})

function fixture(nodeId = 'node-a', platformNodeId?: string) {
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

describe('WorkloadCredentialSync', () => {
    it('replaces the local projection transactionally and records sync state', async () => {
        const { store, sync, run } = fixture()

        const first = await run(
            sync.sync({
                nodeId: 'node-a',
                syncedAt: 5_000,
                credentials: [projection()],
            })
        )
        expect(first).toEqual({
            nodeId: 'node-a',
            syncedAt: 5_000,
            synced: 1,
        })
        expect(await run(store.workloadCredentialSyncState())).toEqual({
            syncedAt: 5_000,
        })

        const second = await run(
            sync.sync({
                nodeId: 'node-a',
                syncedAt: 6_000,
                credentials: [
                    projection({
                        credentialId: 'credential-2',
                        status: 'retiring',
                        overlapExpiresAt: 8_000,
                    }),
                ],
            })
        )
        expect(second.synced).toBe(1)
        expect(await run(store.workloadCredential('credential-1'))).toBeNull()
        expect(await run(store.workloadCredential('credential-2'))).toEqual(
            projection({
                credentialId: 'credential-2',
                status: 'retiring',
                overlapExpiresAt: 8_000,
            })
        )
        expect(await run(store.workloadCredentialSyncState())).toEqual({
            syncedAt: 6_000,
        })
    })

    it('accepts the configured platform nodeId alias and returns the targeted node id', async () => {
        const { store, sync, run } = fixture('agent-node-a', PLATFORM_NODE_ID)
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
            await run(store.workloadCredential('credential-1'))
        ).toMatchObject({ nodeId: PLATFORM_NODE_ID })
    })

    it('refuses another node snapshot and mixed node projections when an alias is configured', async () => {
        const { sync, settle } = fixture('agent-node-a', PLATFORM_NODE_ID)
        const foreignSnapshot = await settle(
            sync.sync({
                nodeId: 'node-other',
                syncedAt: 5_000,
                credentials: [],
            })
        )
        expect(foreignSnapshot.ok).toBe(false)
        const foreignCredential = await settle(
            sync.sync({
                nodeId: PLATFORM_NODE_ID,
                syncedAt: 5_000,
                credentials: [projection({ nodeId: 'agent-node-a' })],
            })
        )
        expect(foreignCredential.ok).toBe(false)
        if (!foreignCredential.ok) {
            expect(foreignCredential.error).toBeInstanceOf(
                WorkloadCredentialSyncRefused
            )
        }
    })

    it('refuses a snapshot bound to another node', async () => {
        const { sync, settle } = fixture()

        const wrongNode = await settle(
            sync.sync({
                nodeId: 'node-b',
                syncedAt: 5_000,
                credentials: [],
            })
        )
        expect(wrongNode.ok).toBe(false)
        if (!wrongNode.ok) {
            expect(wrongNode.error).toBeInstanceOf(
                WorkloadCredentialSyncRefused
            )
        }

        const wrongCredentialNode = await settle(
            sync.sync({
                nodeId: 'node-a',
                syncedAt: 5_000,
                credentials: [projection({ nodeId: 'node-b' })],
            })
        )
        expect(wrongCredentialNode.ok).toBe(false)
        if (!wrongCredentialNode.ok) {
            expect(wrongCredentialNode.error).toBeInstanceOf(
                WorkloadCredentialSyncRefused
            )
        }
    })
})
