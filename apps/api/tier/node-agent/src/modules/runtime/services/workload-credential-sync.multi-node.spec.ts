import { DatabaseSync } from 'node:sqlite'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadCredentialSyncInput } from '@deployer/node-agent-contracts/node/workload-credentials'

import {
    AgentStore,
    agentStoreOver,
} from '../../../local/agent-store/agent-store'
import { NodeIdentity } from '../../mesh/services/node-identity.service'

import {
    WorkloadCredentialSync,
    WorkloadCredentialSyncRefused,
} from './workload-credential-sync.service'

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

function fixture(nodeId = 'node-b') {
    const store = agentStoreOver(new DatabaseSync(':memory:') as never)
    const identity = { nodeId }
    const sync = new WorkloadCredentialSync.live()
    const run = <A, E>(
        effect: Effect.Effect<A, E, AgentStore | NodeIdentity>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(AgentStore, store),
                Effect.provideService(NodeIdentity, identity)
            )
        )
    const settle = <A, E>(
        effect: Effect.Effect<A, E, AgentStore | NodeIdentity>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(AgentStore, store),
                Effect.provideService(NodeIdentity, identity),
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
