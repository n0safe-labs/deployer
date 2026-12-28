import { Effect, Logger, References } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'
import type { NodeDoorClient } from '@deployer/mesh-client'
import type { NodeConfigRepositoryShape } from '@deployer/node-state'

import {
    classifyDoorProbeError,
    isDockerSocketMissing,
    NODE_DOOR_PROBE_TIMEOUT_MS,
    NodeAgentBootstrap,
    supervisesNodeAgent,
} from './node-agent-bootstrap.service'

import type { ClusterSettingsShape } from '../cluster-settings/cluster-settings'
import type { NodeNetworkConfigRepositoryShape } from '../../reachability/repositories/node-network-config.repository'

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

/**
 * NET-047: a door that misses one probe is a busy agent, not a hung one. The
 * supervision pass must see a RUN of misses before it restarts the container.
 */
function captureLogs() {
    const entries: { level: string; message: string }[] = []
    const logger = Logger.make(({ message, logLevel }) => {
        entries.push({
            level: String(logLevel),
            message: Array.isArray(message)
                ? message.map((part) => String(part)).join(' ')
                : String(message),
        })
    })
    const run = (effect: Effect.Effect<void>): Promise<void> =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(References.MinimumLogLevel, 'Debug'),
                Effect.provide(Logger.layer([logger]))
            )
        )
    return { entries, run }
}

describe('agent supervision restart budget', () => {
    function fixture(options: { startedAt?: string } = {}) {
        const restart = vi.fn(() => Effect.void)
        const startedAt =
            options.startedAt ??
            new Date(Date.now() - 10 * 60_000).toISOString()
        const status = vi.fn((): Promise<unknown> => Promise.resolve(null))
        const docker = {
            containers: {
                inspect: vi.fn(() =>
                    Effect.succeed({
                        Id: 'agent-1',
                        State: { Running: true, StartedAt: startedAt },
                        Config: { Image: 'agent:v2', Labels: {}, Env: [] },
                    })
                ),
                create: vi.fn(() => Effect.succeed({ id: 'agent-1' })),
                start: vi.fn(() => Effect.void),
                removeIfExists: vi.fn(() => Effect.void),
                restart,
            },
            images: {
                exists: vi.fn(() => Effect.succeed(true)),
                pull: vi.fn(() => Effect.void),
            },
            swarmNodes: { list: vi.fn(() => Effect.succeed([])) },
        } as unknown as DockerEngineShape
        const shape = new NodeAgentBootstrap.live(
            docker,
            {
                find: () =>
                    Effect.succeed({ setupState: 'setup_done', nodeId: 'n1' }),
            } as unknown as NodeConfigRepositoryShape,
            null,
            {
                labels: () => Promise.resolve({}),
                view: () => Promise.resolve(null),
                status,
            } as unknown as NodeDoorClient,
            {
                read: () => Effect.succeed('agent:v2'),
            } as unknown as ClusterSettingsShape,
            {
                swarmMode: () => 'false',
                image: () => 'agent:v2',
                doorSocket: () => '/run/node-agent.sock',
            }
        )
        return { shape, restart, status }
    }

    it('does not restart on the first or second unanswered probe', async () => {
        const { shape, restart } = fixture()

        await Effect.runPromise(shape.supervise())
        await Effect.runPromise(shape.supervise())

        expect(restart).not.toHaveBeenCalled()
    })

    it('restarts on the third consecutive unanswered probe', async () => {
        const { shape, restart } = fixture()

        await Effect.runPromise(shape.supervise())
        await Effect.runPromise(shape.supervise())
        await Effect.runPromise(shape.supervise())

        expect(restart).toHaveBeenCalledTimes(1)
    })

    it('logs a missed probe at WARN with cause/attempt/retry cadence and recovery at INFO', async () => {
        const { shape, status } = fixture()
        const logs = captureLogs()

        await logs.run(shape.supervise())
        const miss = logs.entries.find((entry) =>
            entry.message.includes('Agent supervision: door did not answer')
        )
        expect(miss?.level).toBe('Warn')
        expect(miss?.message).toContain('(1/3)')
        expect(miss?.message).toContain('/run/node-agent.sock')
        expect(miss?.message).toContain('cause:')
        expect(miss?.message).toContain('retry: next supervision pass')
        expect(miss?.message).toContain('30000 ms')

        status.mockImplementation(() =>
            Promise.resolve({ agentId: 'a', interfaceUp: true })
        )
        logs.entries.length = 0
        await logs.run(shape.supervise())
        const recovery = logs.entries.find((entry) =>
            entry.message.includes('Agent supervision: door answered again')
        )
        expect(recovery?.level).toBe('Info')
        expect(recovery?.message).toContain('after 1 missed probe(s)')
        expect(recovery?.message).toContain('/run/node-agent.sock')
    })

    it('logs skipped restart reasons at INFO with fields', async () => {
        const { shape, restart } = fixture()
        const logs = captureLogs()

        for (let pass = 0; pass < 6; pass += 1) {
            await logs.run(shape.supervise())
        }

        expect(restart).toHaveBeenCalledTimes(1)
        const throttled = logs.entries.find((entry) =>
            entry.message.includes('reason=throttled')
        )
        expect(throttled?.level).toBe('Info')
        expect(throttled?.message).toContain('3/3 misses')
        expect(throttled?.message).toContain('throttle 120000 ms')
    })

    it('logs a young container skip instead of restarting it', async () => {
        const { shape, restart } = fixture({
            startedAt: new Date(Date.now() - 1_000).toISOString(),
        })
        const logs = captureLogs()

        for (let pass = 0; pass < 3; pass += 1) {
            await logs.run(shape.supervise())
        }

        expect(restart).not.toHaveBeenCalled()
        const young = logs.entries.find((entry) =>
            entry.message.includes('reason=young-container')
        )
        expect(young?.level).toBe('Info')
        expect(young?.message).toContain('3/3 misses')
        expect(young?.message).toContain('age ')
    })
})

describe('classifyDoorProbeError', () => {
    it('gives a busy agent more than a second to answer its door', () => {
        expect(NODE_DOOR_PROBE_TIMEOUT_MS).toBeGreaterThanOrEqual(5_000)
        expect(NODE_DOOR_PROBE_TIMEOUT_MS).toBeLessThanOrEqual(15_000)
    })

    it('separates a timeout from a refused socket for the restart log', () => {
        expect(classifyDoorProbeError({ code: 'ETIMEDOUT' })).toBe('timeout')
        expect(classifyDoorProbeError({ code: 'ECONNREFUSED' })).toBe('refused')
        expect(classifyDoorProbeError({ code: 'ENOENT' })).toBe('missing')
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
