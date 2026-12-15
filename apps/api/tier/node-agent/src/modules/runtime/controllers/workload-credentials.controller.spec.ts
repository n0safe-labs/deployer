import '@orpc/effect/extensions/effect'
import { DatabaseSync } from 'node:sqlite'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import {
    AgentStore,
    agentStoreOver,
} from '../../../local/agent-store/agent-store'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { WorkloadCredentialSync } from '../services/workload-credential-sync.service'

import { WorkloadCredentialsController } from './workload-credentials.controller'

const input = {
    nodeId: 'node-a',
    syncedAt: 5_000,
    credentials: [
        {
            credentialId: 'credential-1',
            tokenHash: 'a'.repeat(64),
            organizationId: 'org-1',
            projectId: 'project-1',
            workloadId: 'api:production',
            serviceId: 'api',
            deploymentId: 'dep-1',
            environment: 'production',
            nodeId: 'node-a',
            scopes: ['identity'],
            status: 'active' as const,
            generation: 1,
            issuedAt: 1_000,
            expiresAt: 9_000,
            rotatedFrom: null,
            overlapExpiresAt: null,
            revokedAt: null,
        },
    ],
}

describe('WorkloadCredentialsController', () => {
    it('declares the admin-only workload.credentials procedure', () => {
        expect(
            WorkloadCredentialsController.procedures.credentials
        ).toMatchObject({
            door: 'node',
            group: 'workload',
            key: 'credentials',
        })
    })

    it('writes the synced projection through WorkloadCredentialSync', async () => {
        const store = agentStoreOver(new DatabaseSync(':memory:') as never)
        const identity = { nodeId: 'node-a' }
        const context = {
            ...effectContext(
                Context.empty().pipe(
                    Context.add(AgentStore, store),
                    Context.add(NodeIdentity, identity),
                    Context.add(
                        WorkloadCredentialSync,
                        new WorkloadCredentialSync.live()
                    )
                )
            ),
            nodeDoor: true,
            door: 'admin',
        }
        const controller = new WorkloadCredentialsController()

        await expect(
            callProcedure(controller.credentials(), input, context)
        ).resolves.toEqual({
            nodeId: 'node-a',
            syncedAt: 5_000,
            synced: 1,
        })
        await expect(
            Effect.runPromise(store.workloadCredential('credential-1'))
        ).resolves.toMatchObject({
            credentialId: 'credential-1',
            status: 'active',
            nodeId: 'node-a',
        })
    })

    it('refuses a caller that did not arrive on the node/admin door', async () => {
        const store = agentStoreOver(new DatabaseSync(':memory:') as never)
        const context = {
            ...effectContext(
                Context.empty().pipe(
                    Context.add(AgentStore, store),
                    Context.add(NodeIdentity, { nodeId: 'node-a' }),
                    Context.add(
                        WorkloadCredentialSync,
                        new WorkloadCredentialSync.live()
                    )
                )
            ),
            nodeDoor: false,
        }
        const controller = new WorkloadCredentialsController()

        await expect(
            callProcedure(controller.credentials(), input, context)
        ).rejects.toBeDefined()
    })
})
