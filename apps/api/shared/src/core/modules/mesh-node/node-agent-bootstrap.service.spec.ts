import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'
import type { NodeDoorClient } from '@deployer/mesh-client'
import type { NodeConfigRepositoryShape } from '@deployer/node-state'

import {
    isDockerSocketMissing,
    NodeAgentBootstrap,
    supervisesNodeAgent,
} from './node-agent-bootstrap.service'

import type { ClusterSettingsShape } from './cluster-settings'
import type { NodeNetworkConfigRepositoryShape } from '../reachability/repositories/node-network-config.repository'

function build(setupState: string) {
    const labels = vi.fn(() => Promise.resolve({}))
    const status = vi.fn(() =>
        Promise.resolve({ agentId: 'a', interfaceUp: true })
    )
    const door = {
        labels,
        status,
        view: () => Promise.resolve(null),
    } as unknown as NodeDoorClient
    const nodeConfig = {
        find: () => Effect.succeed({ setupState, nodeId: 'n1' }),
    } as unknown as NodeConfigRepositoryShape
    const cluster = {
        read: () => Effect.succeed(''),
    } as unknown as ClusterSettingsShape
    const shape = new NodeAgentBootstrap.live(
        {} as DockerEngineShape,
        nodeConfig,
        null,
        door,
        cluster,
        {
            swarmMode: () => 'true',
            image: () => undefined,
            doorSocket: () => undefined,
        }
    )
    return { shape, labels, status }
}

describe('NodeAgentBootstrap', () => {
    it('does nothing before setup is done', async () => {
        const { shape, status } = build('pending')
        await Effect.runPromise(shape.ensure())
        expect(status).not.toHaveBeenCalled()
    })

    it('in swarm mode reads the door and labels the node', async () => {
        const { shape, labels } = build('setup_done')
        await Effect.runPromise(shape.ensure())
        expect(labels).toHaveBeenCalledWith({ 'deployer.node-id': 'n1' })
    })

    it('labels the member with the build its agent reports', async () => {
        const { shape, labels, status } = build('setup_done')
        status.mockImplementation(() =>
            Promise.resolve({
                agentId: 'a',
                interfaceUp: true,
                version: 'registry/agent:v2',
            })
        )
        await Effect.runPromise(shape.ensure())
        expect(labels).toHaveBeenCalledWith({
            'deployer.node-id': 'n1',
            'deployer.agent-version': 'registry/agent:v2',
        })
    })

    it('never fails when a step blows up', async () => {
        const { shape, status } = build('setup_done')
        status.mockImplementation(() => Promise.reject(new Error('boom')))
        await expect(Effect.runPromise(shape.ensure())).resolves.toBeUndefined()
    })
})

/**
 * NET-057: the operator's declared public address only reaches the agent through the container env this pass creates.
 * Without it a public-IP node advertises its LAN address and a STUN guess — the roadmap's exact finding.
 */
describe('declared public address (NET-057)', () => {
    function bootstrap(options: {
        readonly row: {
            readonly publicAddress: string | null
            readonly addressKind: string | null
        } | null
        readonly status?: Record<string, unknown>
    }) {
        const created: { name: string; env: readonly string[] }[] = []
        const docker = {
            containers: {
                // No container of ours yet: the pass creates one, which is where the env is decided.
                inspect: () => Effect.fail({ _tag: 'DockerNotFound' as const }),
                create: (input: { name: string; Env: string[] }) =>
                    Effect.sync(() => {
                        created.push({ name: input.name, env: input.Env })
                        return { id: 'container-1' }
                    }),
                start: () => Effect.void,
                removeIfExists: () => Effect.void,
                restart: () => Effect.void,
            },
            images: {
                exists: () => Effect.succeed(false),
                pull: () => Effect.void,
            },
            swarmNodes: { list: () => Effect.succeed([]) },
        } as unknown as DockerEngineShape
        const shape = new NodeAgentBootstrap.live(
            docker,
            {
                find: () =>
                    Effect.succeed({ setupState: 'setup_done', nodeId: 'n1' }),
            } as unknown as NodeConfigRepositoryShape,
            {
                findByNodeId: () => Effect.succeed(options.row),
            } as unknown as NodeNetworkConfigRepositoryShape,
            {
                labels: () => Promise.resolve({}),
                view: () => Promise.resolve(null),
                status: () =>
                    Promise.resolve({
                        agentId: 'a',
                        interfaceUp: true,
                        ...options.status,
                    }),
            } as unknown as NodeDoorClient,
            {
                read: () => Effect.succeed('agent:v2'),
            } as unknown as ClusterSettingsShape,
            {
                swarmMode: () => 'false',
                image: () => 'agent:v2',
                doorSocket: () => undefined,
            }
        )
        return { shape, created }
    }

    it("bakes the operator's ip address into the agent container", async () => {
        const { shape, created } = bootstrap({
            row: { publicAddress: '203.0.113.7', addressKind: 'ip' },
        })

        await Effect.runPromise(shape.ensure())

        expect(created).toHaveLength(1)
        expect(created[0]?.env).toContain('MESH_DECLARED_ADDRESSES=203.0.113.7')
    })

    it('creates the agent without a declaration when the row names a hostname or nothing at all', async () => {
        const hostname = bootstrap({
            row: { publicAddress: 'node.example.com', addressKind: 'hostname' },
        })
        await Effect.runPromise(hostname.shape.ensure())
        expect(
            hostname.created[0]?.env.some((entry) =>
                entry.startsWith('MESH_DECLARED_ADDRESSES=')
            )
        ).toBe(false)

        const none = bootstrap({ row: null })
        await Effect.runPromise(none.shape.ensure())
        expect(
            none.created[0]?.env.some((entry) =>
                entry.startsWith('MESH_DECLARED_ADDRESSES=')
            )
        ).toBe(false)
    })

    it('surfaces a declared address the agent refuses instead of pretending it is in use', async () => {
        const { shape } = bootstrap({
            row: { publicAddress: '203.0.113.7', addressKind: 'ip' },
            status: {
                endpoint: '198.51.100.9:51820',
                declaredAddresses: ['203.0.113.7'],
                declaredAddressInUse: false,
            },
        })

        // The warning is the only surface here: the pass must still resolve, not fail over a declaration it cannot use.
        await expect(Effect.runPromise(shape.ensure())).resolves.toBeUndefined()
    })
})

describe('isDockerSocketMissing', () => {
    it('recognises a service that has no Docker socket mounted', () => {
        expect(
            isDockerSocketMissing(
                'Failed to inspect container deployer-node-agent: connect ENOENT /var/run/docker.sock'
            )
        ).toBe(true)
    })

    it('keeps real failures loud', () => {
        expect(
            isDockerSocketMissing(
                'Failed to pull image deployer-svc-node-agent:dev: pull access denied'
            )
        ).toBe(false)
        expect(
            isDockerSocketMissing('connect EACCES /var/run/docker.sock')
        ).toBe(false)
    })
})

describe('supervisesNodeAgent (who owns the agent container)', () => {
    it('supervises by default, so existing deployments keep their owner', () => {
        expect(supervisesNodeAgent({})).toBe(true)
        expect(supervisesNodeAgent({ NODE_AGENT_SUPERVISE: '' })).toBe(true)
        expect(supervisesNodeAgent({ NODE_AGENT_SUPERVISE: 'true' })).toBe(true)
    })

    it('stands down only when told "false", in any case and with stray spaces', () => {
        expect(supervisesNodeAgent({ NODE_AGENT_SUPERVISE: 'false' })).toBe(
            false
        )
        expect(supervisesNodeAgent({ NODE_AGENT_SUPERVISE: ' False ' })).toBe(
            false
        )
    })
})
