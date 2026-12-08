import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { SettingsClientsPort } from '../settings.ports'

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
    targetNodeId: string | null = 'node-a'
) {
    const fleet = {
        getLocalNode: vi.fn(() =>
            Effect.succeed(
                targetNodeId === null ? null : { nodeId: targetNodeId }
            )
        ),
    }
    const effectFor = vi.fn((name: string) =>
        name === 'fleet' ? { ...fleet, ...mesh } : {}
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
    it('forwards a matching node config update without the target id', async () => {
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

        expect(mesh.updateNodeConfig).toHaveBeenCalledWith({
            region: 'eu',
            databaseUrl: 'postgres://deployer:secret@db:5432/deployer',
        })
        expect(config.nodeId).toBe('node-a')
        expect(config.databaseUrlMasked).toBe(
            'postgres://deployer:••••@db:5432/deployer'
        )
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
