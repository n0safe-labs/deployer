/* eslint-disable turbo/no-undeclared-env-vars -- the spec saves/restores the admin-socket env input it isolates */
import { describe, expect, it, vi } from 'vitest'

import { AdminNodeAgentWorkloadCredentialGateway } from './workload-token.gateway'
import { WorkloadCredentialSyncError } from './workload-token.errors'
import type { WorkloadCredentialSyncSnapshot } from './workload-token.policy'

import type { ClientContext, ClientLink } from '@orpc/client'

const snapshot: WorkloadCredentialSyncSnapshot = {
    nodeId: 'node-a',
    syncedAt: 1_700_000_000_000,
    credentials: [
        {
            credentialId: 'credential-1',
            tokenHash: 'a'.repeat(64),
            organizationId: 'org-1',
            projectId: 'project-1',
            workloadId: 'service-1:production',
            serviceId: 'service-1',
            deploymentId: 'deployment-1',
            environment: 'production',
            nodeId: 'node-a',
            scopes: ['identity', 'discovery', 'logs.read'],
            status: 'active',
            generation: 1,
            issuedAt: 1_700_000_000_000,
            expiresAt: 1_700_604_800_000,
            rotatedFrom: null,
            overlapExpiresAt: null,
            revokedAt: null,
        },
    ],
}

describe('AdminNodeAgentWorkloadCredentialGateway', () => {
    it('reads NODE_AGENT_ADMIN_SOCKET, calls statePublic then workload.credentials and closes the link', async () => {
        const previous = process.env.NODE_AGENT_ADMIN_SOCKET
        process.env.NODE_AGENT_ADMIN_SOCKET = '/run/admin.sock'
        try {
            const calls: { path: string[]; input: unknown }[] = []
            const closeAll = vi.fn(async () => undefined)
            const link = ((socketPath: string) => {
                expect(socketPath).toBe('/run/admin.sock')
                const fakeLink: ClientLink<ClientContext> & {
                    closeAll: () => Promise<void>
                } = {
                    call: async (path, input) => {
                        calls.push({ path: [...path], input })
                        if (path[0] === 'node' && path[1] === 'statePublic') {
                            return { agentId: 'node-a' }
                        }
                        if (
                            path[0] === 'workload' &&
                            path[1] === 'credentials'
                        ) {
                            return {
                                nodeId: 'node-a',
                                syncedAt: snapshot.syncedAt,
                                synced: 1,
                            }
                        }
                        throw new Error(`unexpected path ${path.join('.')}`)
                    },
                    closeAll,
                }
                return fakeLink
            }) as never
            const gateway = new AdminNodeAgentWorkloadCredentialGateway({
                link,
            })

            await expect(gateway.resolveNodeId()).resolves.toBe('node-a')
            await gateway.sync(snapshot)

            expect(calls.map((call) => call.path)).toEqual([
                ['node', 'statePublic'],
                ['workload', 'credentials'],
            ])
            expect(calls[1]?.input).toEqual(snapshot)
            expect(JSON.stringify(calls[1]?.input)).not.toContain('"token"')
            expect(closeAll).toHaveBeenCalledTimes(2)
        } finally {
            if (previous === undefined) {
                Reflect.deleteProperty(process.env, 'NODE_AGENT_ADMIN_SOCKET')
            } else {
                process.env.NODE_AGENT_ADMIN_SOCKET = previous
            }
        }
    })

    it('fails with a typed sync error when the admin socket is unavailable', async () => {
        const gateway = new AdminNodeAgentWorkloadCredentialGateway({
            socketPath: () => '/does/not/exist/admin.sock',
        })
        await expect(gateway.resolveNodeId()).rejects.toBeInstanceOf(
            WorkloadCredentialSyncError
        )
        await expect(gateway.sync(snapshot)).rejects.toBeInstanceOf(
            WorkloadCredentialSyncError
        )
    })
})
