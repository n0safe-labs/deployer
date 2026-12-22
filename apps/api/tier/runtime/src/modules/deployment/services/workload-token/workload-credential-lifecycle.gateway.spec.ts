/* eslint-disable turbo/no-undeclared-env-vars -- the spec isolates env socket maps */
import { describe, expect, it, vi } from 'vitest'

import { WorkloadCredentialSyncError } from './workload-token.errors'
import { WorkloadCredentialTargetError } from './workload-credential-lifecycle.errors'
import { MultiNodeWorkloadCredentialGateway } from './workload-credential-lifecycle.gateway'
import type { WorkloadCredentialSyncSnapshot } from './workload-token.policy'

import type { ClientContext, ClientLink } from '@orpc/client'

const snapshot = (nodeId: string): WorkloadCredentialSyncSnapshot => ({
    nodeId,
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
            nodeId,
            scopes: ['identity'],
            status: 'active',
            generation: 1,
            issuedAt: 1_700_000_000_000,
            expiresAt: 1_700_604_800_000,
            rotatedFrom: null,
            overlapExpiresAt: null,
            revokedAt: null,
        },
    ],
})

describe('MultiNodeWorkloadCredentialGateway target resolution', () => {
    it('resolves explicit targets sorted and de-duplicated', async () => {
        const gateway = new MultiNodeWorkloadCredentialGateway()
        await expect(
            gateway.resolveTargetNodeIds({
                explicitTargetNodeIds: ['node-b', 'node-a', 'node-b'],
            })
        ).resolves.toEqual(['node-a', 'node-b'])
    })

    it('resolves placement node ids and injectable deployment placement', async () => {
        const gateway = new MultiNodeWorkloadCredentialGateway({
            resolvePlacement: vi.fn(async () => ['node-c', 'node-b']),
        })
        await expect(
            gateway.resolveTargetNodeIds({ placementNodeIds: ['node-z'] })
        ).resolves.toEqual(['node-z'])
        await expect(
            gateway.resolveTargetNodeIds({ deploymentId: 'dep-1' })
        ).resolves.toEqual(['node-b', 'node-c'])
    })

    it('refuses empty explicit/placement sets and empty placement results typed', async () => {
        const gateway = new MultiNodeWorkloadCredentialGateway({
            resolvePlacement: async () => [],
        })
        await expect(
            gateway.resolveTargetNodeIds({ explicitTargetNodeIds: [] })
        ).rejects.toBeInstanceOf(WorkloadCredentialTargetError)
        await expect(
            gateway.resolveTargetNodeIds({ placementNodeIds: [] })
        ).rejects.toBeInstanceOf(WorkloadCredentialTargetError)
        await expect(
            gateway.resolveTargetNodeIds({ deploymentId: 'dep-1' })
        ).rejects.toBeInstanceOf(WorkloadCredentialTargetError)
    })

    it('preserves typed placement resolution errors instead of wrapping them as sync failures', async () => {
        const gateway = new MultiNodeWorkloadCredentialGateway({
            resolvePlacement: async () => {
                throw new WorkloadCredentialTargetError({
                    reason: 'constraints matched no eligible cluster nodes',
                })
            },
        })
        const error = await gateway
            .resolveTargetNodeIds({ deploymentId: 'dep-1' })
            .catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(WorkloadCredentialTargetError)
        expect((error as Error).message).toContain(
            'constraints matched no eligible cluster nodes'
        )
    })

    it('uses legacy local fallback only when persisted placement returns null/undefined', async () => {
        const paths: string[] = []
        const gateway = new MultiNodeWorkloadCredentialGateway({
            resolvePlacement: async () => null,
            defaultSocketPath: () => '/run/local-admin.sock',
            link: ((socketPath: string) => {
                paths.push(socketPath)
                return {
                    call: async (path: readonly string[]) => {
                        if (path[0] === 'node' && path[1] === 'statePublic') {
                            return { agentId: 'node-local' }
                        }
                        throw new Error(`unexpected ${path.join('.')}`)
                    },
                    closeAll: async () => undefined,
                } as unknown as ClientLink<ClientContext>
            }) as never,
        })
        await expect(
            gateway.resolveTargetNodeIds({ deploymentId: 'dep-1' })
        ).resolves.toEqual(['node-local'])
        expect(paths).toEqual(['/run/local-admin.sock'])
    })

    it('refuses local fallback with a typed target error when multi-node admin sockets are configured and no placement resolved', async () => {
        const gateway = new MultiNodeWorkloadCredentialGateway({
            sockets: () => ({
                'node-a': '/run/a.sock',
                'node-b': '/run/b.sock',
            }),
            resolvePlacement: async () => null,
        })
        const error = await gateway
            .resolveTargetNodeIds({ deploymentId: 'dep-1' })
            .catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(WorkloadCredentialTargetError)
        expect((error as Error).message).toContain('placement')
        expect((error as Error).message).toContain('node-admin-transport')
        expect((error as Error).message).toContain('NODE_AGENT_ADMIN_SOCKETS')
        expect((error as Error).message).toContain('node-a')
        expect((error as Error).message).toContain('node-b')
    })

    it('falls back to local node identity only when no target source is provided', async () => {
        const paths: string[] = []
        const gateway = new MultiNodeWorkloadCredentialGateway({
            defaultSocketPath: () => '/run/local-admin.sock',
            link: ((socketPath: string) => {
                paths.push(socketPath)
                return {
                    call: async (path: readonly string[]) => {
                        if (path[0] === 'node' && path[1] === 'statePublic') {
                            return { agentId: 'node-local' }
                        }
                        throw new Error(`unexpected ${path.join('.')}`)
                    },
                    closeAll: async () => undefined,
                } as unknown as ClientLink<ClientContext>
            }) as never,
        })
        await expect(gateway.resolveTargetNodeIds({})).resolves.toEqual([
            'node-local',
        ])
        expect(paths).toEqual(['/run/local-admin.sock'])
    })
})

describe('MultiNodeWorkloadCredentialGateway syncNode', () => {
    it('pushes each target snapshot over its own admin socket and verifies node ack', async () => {
        const calls: { socket: string; path: string[]; input: unknown }[] = []
        const gateway = new MultiNodeWorkloadCredentialGateway({
            sockets: () => ({
                'node-a': '/run/a.sock',
                'node-b': '/run/b.sock',
            }),
            link: ((socketPath: string) => ({
                call: async (path: readonly string[], input: unknown) => {
                    calls.push({ socket: socketPath, path: [...path], input })
                    if (path[0] === 'workload' && path[1] === 'credentials') {
                        return {
                            nodeId:
                                socketPath === '/run/a.sock'
                                    ? 'node-a'
                                    : 'node-b',
                            syncedAt: 1_700_000_000_000,
                            synced: 1,
                        }
                    }
                    throw new Error(`unexpected ${path.join('.')}`)
                },
                closeAll: async () => undefined,
            })) as never,
        })
        await gateway.syncNode('node-a', snapshot('node-a'))
        await gateway.syncNode('node-b', snapshot('node-b'))

        expect(calls.map((call) => call.socket)).toEqual([
            '/run/a.sock',
            '/run/b.sock',
        ])
        expect(calls[0]?.path).toEqual(['workload', 'credentials'])
        expect(calls[0]?.input).toMatchObject({ nodeId: 'node-a' })
        expect(calls[1]?.input).toMatchObject({ nodeId: 'node-b' })
        expect(JSON.stringify(calls)).not.toContain('"token"')
    })

    it('fails typed naming node and admin socket when a mapped socket is missing', async () => {
        const gateway = new MultiNodeWorkloadCredentialGateway({
            sockets: () => ({ 'node-a': '/run/a.sock' }),
            link: (() => {
                throw new Error('should not dial')
            }) as never,
        })
        const error = await gateway
            .syncNode('node-b', snapshot('node-b'))
            .catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(WorkloadCredentialSyncError)
        expect((error as Error).message).toContain('node node-b')
        expect((error as Error).message).toContain('node-admin-transport')
        expect((error as Error).message).toContain('NODE_AGENT_ADMIN_SOCKETS')
    })

    it('fails typed naming node and socket when the agent refuses or acks another node', async () => {
        const refusing = new MultiNodeWorkloadCredentialGateway({
            socketForNode: () => '/run/a.sock',
            link: (() => ({
                call: async () => {
                    throw new Error('connection refused')
                },
                closeAll: async () => undefined,
            })) as never,
        })
        const refused = await refusing
            .syncNode('node-a', snapshot('node-a'))
            .catch((cause: unknown) => cause)
        expect(refused).toBeInstanceOf(WorkloadCredentialSyncError)
        expect((refused as Error).message).toContain('node node-a')
        expect((refused as Error).message).toContain('/run/a.sock')
        expect((refused as Error).message).toContain('connection refused')

        const wrongAck = new MultiNodeWorkloadCredentialGateway({
            socketForNode: () => '/run/a.sock',
            link: (() => ({
                call: async () => ({
                    nodeId: 'node-other',
                    syncedAt: 1,
                    synced: 0,
                }),
                closeAll: async () => undefined,
            })) as never,
        })
        const mismatch = await wrongAck
            .syncNode('node-a', snapshot('node-a'))
            .catch((cause: unknown) => cause)
        expect(mismatch).toBeInstanceOf(WorkloadCredentialSyncError)
        expect((mismatch as Error).message).toContain('node node-a')
        expect((mismatch as Error).message).toContain('/run/a.sock')
    })
})
