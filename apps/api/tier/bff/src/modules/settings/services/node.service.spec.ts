import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { SettingsClientsPort } from '../settings.clients.port'

import { NodeService } from './node.service'

const CONFIG = {
    nodeId: 'node-a',
    strategy: 'local' as const,
    meshUrlsSnapshot: ['http://mesh-a:3000'],
    databaseUrl: 'postgres://deployer:secret@db:5432/deployer',
    configuredAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    region: 'eu',
}

function makeService(
    mesh: Record<string, unknown>,
    targetNodeId: string | null = 'node-a',
    stepUpCritical = true
) {
    const fleet = {
        getLocalNode: vi.fn(() =>
            Effect.succeed(
                targetNodeId === null ? null : { nodeId: targetNodeId }
            )
        ),
    }
    const identity = {
        status: vi.fn(() => Effect.succeed({ critical: stepUpCritical })),
    }
    const effectFor = vi.fn((name: string) =>
        name === 'fleet' ? { ...fleet, ...mesh } : identity
    )
    const service = provideTo(new NodeService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(SettingsClientsPort, {
                effectFor,
            } as never)
        )
    )
    return { service, effectFor, fleet, mesh }
}

describe('the node settings write surface', () => {
    it('forwards a matching node config update without the target id or a node-reported field', async () => {
        const mesh = {
            updateNodeConfig: vi.fn(() =>
                Effect.succeed({ success: true, config: CONFIG })
            ),
        }
        const { service } = makeService(mesh)

        const input = {
            nodeId: 'node-a',
            region: 'eu',
            databaseUrl: 'postgres://deployer:secret@db:5432/deployer',
        }

        const config = await Effect.runPromise(
            service.updateConfig(input.nodeId, input)
        )

        // `region` is reported by the node; the shared mesh controller discards
        // it, so the BFF no longer forwards it (and no longer claims it was saved).
        expect(mesh.updateNodeConfig).toHaveBeenCalledWith({
            databaseUrl: 'postgres://deployer:secret@db:5432/deployer',
        })
        expect(config.nodeId).toBe('node-a')
        expect(config.databaseUrlMasked).toBe(
            'postgres://deployer:••••@db:5432/deployer'
        )
    })

    it('refuses a database URL change without a critical step-up', async () => {
        const mesh = {
            updateNodeConfig: vi.fn(() =>
                Effect.succeed({ success: true, config: CONFIG })
            ),
        }
        const { service } = makeService(mesh, 'node-a', false)

        await expect(
            Effect.runPromise(
                service.updateConfig('node-a', {
                    databaseUrl: 'postgres://elsewhere/db',
                })
            )
        ).rejects.toMatchObject({ _tag: 'SettingsNodeStepUpRequired' })
        expect(mesh.updateNodeConfig).not.toHaveBeenCalled()
    })

    it('does not require a step-up for the fields the file actually stores', async () => {
        const mesh = {
            updateNodeConfig: vi.fn(() =>
                Effect.succeed({ success: true, config: CONFIG })
            ),
        }
        const { service } = makeService(mesh, 'node-a', false)

        await expect(
            Effect.runPromise(
                service.updateConfig('node-a', { strategy: 'local' })
            )
        ).resolves.toMatchObject({ nodeId: 'node-a' })
        expect(mesh.updateNodeConfig).toHaveBeenCalledWith({
            strategy: 'local',
        })
    })

    it('forwards a database test for the matching node', async () => {
        const mesh = {
            testNodeConfigDb: vi.fn(() =>
                Effect.succeed({
                    connected: true,
                    isNewDatabase: false,
                    error: null,
                })
            ),
        }
        const { service } = makeService(mesh)

        await expect(
            Effect.runPromise(
                service.testDatabase('node-a', 'postgres://db:5432/app')
            )
        ).resolves.toEqual({
            connected: true,
            isNewDatabase: false,
            error: null,
        })

        expect(mesh.testNodeConfigDb).toHaveBeenCalledWith({
            databaseUrl: 'postgres://db:5432/app',
        })
    })

    it('refuses a database test without a critical step-up', async () => {
        const mesh = {
            testNodeConfigDb: vi.fn(() =>
                Effect.succeed({
                    connected: true,
                    isNewDatabase: false,
                    error: null,
                })
            ),
        }
        const { service } = makeService(mesh, 'node-a', false)

        await expect(
            Effect.runPromise(
                service.testDatabase('node-a', 'postgres://db:5432/app')
            )
        ).rejects.toMatchObject({ _tag: 'SettingsNodeStepUpRequired' })
        expect(mesh.testNodeConfigDb).not.toHaveBeenCalled()
    })

    it('refuses a mismatched node without calling the mesh write', async () => {
        const mesh = {
            updateNodeConfig: vi.fn(() =>
                Effect.succeed({ success: true, config: CONFIG })
            ),
            testNodeConfigDb: vi.fn(() =>
                Effect.succeed({
                    connected: true,
                    isNewDatabase: false,
                    error: null,
                })
            ),
        }
        const { service, fleet } = makeService(mesh)

        await expect(
            Effect.runPromise(service.updateConfig('node-b', { region: 'eu' }))
        ).rejects.toMatchObject({
            code: 'NODE_SCOPE_UNSUPPORTED',
            data: { requestedNodeId: 'node-b', targetNodeId: 'node-a' },
        })
        await expect(
            Effect.runPromise(
                service.testDatabase('node-b', 'postgres://db:5432/app')
            )
        ).rejects.toMatchObject({
            code: 'NODE_SCOPE_UNSUPPORTED',
        })

        expect(fleet.getLocalNode).toHaveBeenCalledWith({})
        expect(mesh.updateNodeConfig).not.toHaveBeenCalled()
        expect(mesh.testNodeConfigDb).not.toHaveBeenCalled()
    })

    it('refuses when the BFF cannot resolve its own node', async () => {
        const mesh = {
            updateNodeConfig: vi.fn(() =>
                Effect.succeed({ success: true, config: CONFIG })
            ),
        }
        const { service } = makeService(mesh, null)

        await expect(
            Effect.runPromise(service.updateConfig('node-a', { region: 'eu' }))
        ).rejects.toMatchObject({
            code: 'NODE_SCOPE_UNSUPPORTED',
            data: {
                requestedNodeId: 'node-a',
                targetNodeId: null,
                reason: 'target-node-unknown',
            },
        })

        expect(mesh.updateNodeConfig).not.toHaveBeenCalled()
    })
})

describe('the node app-instance rotation', () => {
    it('forwards rotation to fleet and returns the minted token shape with an ISO expiry', async () => {
        const rotateAppInstance = vi.fn(() =>
            Effect.succeed({
                status: 201,
                body: {
                    instanceId: 'inst-1',
                    appToken: 'raw-token',
                    expiresAt: new Date('2026-12-17T00:00:00.000Z'),
                    tokenGeneration: 2,
                },
            })
        )
        const { service } = makeService({ rotateAppInstance })

        await expect(
            Effect.runPromise(service.rotateAppInstance('inst-1'))
        ).resolves.toEqual({
            instanceId: 'inst-1',
            appToken: 'raw-token',
            expiresAt: '2026-12-17T00:00:00.000Z',
            tokenGeneration: 2,
        })
        expect(rotateAppInstance).toHaveBeenCalledWith({ instanceId: 'inst-1' })
    })
})

describe('the node overview managed-web read', () => {
    const PUBLIC_STATE = {
        enabled: true,
        external: false,
        supervisorState: 'idle',
        healthy: true,
    }
    const ACCESS = {
        webHostname: 'web.example.com',
        customOrigin: 'https://custom.example.com',
        tunnel: {
            tunnelId: 't1',
            hostname: 'web.example.com',
            providerId: 'cf-1',
        },
        detail: null,
    }

    function overviewMesh(access: () => Effect.Effect<unknown, unknown>) {
        return {
            getManagedWebState: vi.fn(() => Effect.succeed(PUBLIC_STATE)),
            getManagedWebAccess: vi.fn(access),
            membershipSnapshot: vi.fn(() =>
                Effect.succeed({
                    nodes: [
                        {
                            nodeId: 'node-a',
                            address: 'http://mesh-a:3000',
                            local: true,
                        },
                    ],
                    replicas: [],
                })
            ),
            listAppInstances: vi.fn(() => Effect.succeed({ instances: [] })),
            getNodeConfig: vi.fn(() => Effect.succeed(CONFIG)),
        }
    }

    it('merges the public state with the admin access read when both succeed', async () => {
        const mesh = overviewMesh(() => Effect.succeed(ACCESS))
        const { service } = makeService(mesh)

        const node = await Effect.runPromise(service.overview())

        expect(mesh.getManagedWebState).toHaveBeenCalledWith({})
        expect(mesh.getManagedWebAccess).toHaveBeenCalledWith({})
        expect(node.managedWeb).toEqual({
            enabled: true,
            external: false,
            webHostname: 'web.example.com',
            customOrigin: 'https://custom.example.com',
            tunnel: {
                tunnelId: 't1',
                hostname: 'web.example.com',
                providerId: 'cf-1',
            },
            supervisorState: 'idle',
            healthy: true,
            detail: null,
        })
    })

    it('shows no managed web block when the access read is refused', async () => {
        const mesh = overviewMesh(() =>
            Effect.fail({ code: 'FORBIDDEN', status: 403 })
        )
        const { service } = makeService(mesh)

        const node = await Effect.runPromise(service.overview())

        expect(mesh.getManagedWebState).toHaveBeenCalledWith({})
        expect(mesh.getManagedWebAccess).toHaveBeenCalledWith({})
        expect(node.managedWeb).toBeNull()
        expect(node.denied).toContain('managedWeb')
    })
})
