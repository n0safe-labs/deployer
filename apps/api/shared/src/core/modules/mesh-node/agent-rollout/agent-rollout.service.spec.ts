import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'
import type { NodeDoorClient } from '@deployer/mesh-client'
import type { NodeConfigRepositoryShape } from '@deployer/node-state'

import { AgentRollout } from './agent-rollout.service'

import type { ClusterSettingsShape } from '../cluster-settings/cluster-settings'

const OLD = 'registry/agent:v1'
const NEW = 'registry/agent:v2'

type Harness = {
    readonly rollout: AgentRollout['Service']
    readonly state: { image: string; env: string[]; reportsVersion: string }
    readonly labelCalls: Record<string, string>[]
    readonly creates: string[]
}

/**
 * One node: a Docker engine whose agent container the rollout can inspect, create and remove; a node door that reports
 * the version the running container names; a cluster store whose `agent.image` is NEW.
 */
function harness(
    options: {
        readonly desired?: string
        readonly members?: readonly {
            readonly nodeId: string
            readonly version: string
        }[]
        readonly reportsVersion?: string
        readonly selfVersion?: string
        readonly failedImage?: string
    } = {}
): Harness {
    const state = {
        image: OLD,
        env: [] as string[],
        reportsVersion: options.reportsVersion ?? NEW,
    }
    const labelCalls: Record<string, string>[] = []
    const creates: string[] = []
    const labels: Record<string, string> = {
        'deployer.node-id': 'n1',
        // The version label is what this node last published, not what its container currently names.
        'deployer.agent-version': options.selfVersion ?? OLD,
    }
    if (options.failedImage !== undefined)
        labels['deployer.agent-upgrade-failed'] = options.failedImage

    const members = options.members ?? [{ nodeId: 'n1', version: NEW }]

    const docker = {
        containers: {
            inspect: () =>
                Effect.succeed({
                    Id: 'agent-container',
                    State: { Running: true },
                    Config: {
                        Image: state.image,
                        Labels: { 'deployer.platform.role': 'node-agent' },
                        Env: state.env,
                    },
                }),
            create: (input: { Image?: string; Env?: string[] }) => {
                const image = input.Image ?? ''
                creates.push(image)
                state.image = image
                state.env = input.Env ?? []
                return Effect.succeed({ id: 'agent-container' })
            },
            start: () => Effect.void,
            removeIfExists: () => Effect.void,
            restart: () => Effect.void,
        },
        images: {
            exists: () => Effect.succeed(true),
            pull: () => Effect.void,
        },
        swarmNodes: { list: () => Effect.succeed([]) },
    } as unknown as DockerEngineShape

    const door = {
        status: () =>
            Promise.resolve({
                agentId: 'agent-n1',
                swarmId: 'swarm',
                version: state.reportsVersion,
                interfaceUp: true,
                meshAddress: '100.88.0.2',
                listenPort: 51_820,
                peers: [],
                load: {
                    eventLoopLagMs: 0,
                    bytesPerSecond: 0,
                    openStreams: 0,
                },
            }),
        view: () =>
            Promise.resolve({
                self: {
                    nodeId: 'agent-n1',
                    address: '',
                    labels: { ...labels },
                    overlay: null,
                },
                agents: members
                    .filter((entry) => entry.nodeId !== 'n1')
                    .map((entry) => ({
                        nodeId: `agent-${entry.nodeId}`,
                        address: '',
                        labels: {
                            'deployer.node-id': entry.nodeId,
                            'deployer.agent-version': entry.version,
                        },
                        overlay: null,
                    })),
            }),
        labels: vi.fn((next: Record<string, string>) => {
            labelCalls.push({ ...next })
            Object.assign(labels, next)
            return Promise.resolve({ ...labels })
        }),
    } as unknown as NodeDoorClient

    const cluster = {
        read: () => Effect.succeed(options.desired ?? NEW),
    } as unknown as ClusterSettingsShape
    const nodeConfig = {
        find: () => Effect.succeed({ setupState: 'setup_done', nodeId: 'n1' }),
    } as unknown as NodeConfigRepositoryShape

    const rollout = new AgentRollout.live(docker, nodeConfig, door, cluster, {
        swarmMode: () => false,
        image: () => OLD,
        settleMs: 0,
        drainMaxMs: 0,
        verifyTimeoutMs: 50,
        pollMs: 0,
        intervalMs: 1,
        sleep: () => Promise.resolve(),
    })

    return { rollout, state, labelCalls, creates }
}

describe('AgentRollout', () => {
    // The rollout's container spec now enables the runtime door; these specs have no `/run/deployer-runtime` mount.
    beforeEach(() => {
        vi.stubEnv('NODE_AGENT_RUNTIME_ENABLED', 'false')
    })
    afterEach(() => {
        vi.unstubAllEnvs()
    })

    it('drains, replaces this node then publishes the new build', async () => {
        const { rollout, state, labelCalls } = harness()

        await Effect.runPromise(rollout.reconcile())

        expect(state.image).toBe(NEW)
        const drainFirst = labelCalls.findIndex(
            (labels) => labels['deployer.agent-drain'] === 'true'
        )
        expect(drainFirst).toBe(0)
        const published = labelCalls.at(-1) ?? {}
        expect(published['deployer.agent-version']).toBe(NEW)
        expect(published['deployer.agent-drain']).toBe('')
    })

    it('rolls back and records the failure when the new agent never reports its build', async () => {
        const { rollout, state, labelCalls } = harness({
            reportsVersion: OLD,
            selfVersion: OLD,
        })

        await Effect.runPromise(rollout.reconcile())

        expect(state.image).toBe(OLD)
        const published = labelCalls.at(-1) ?? {}
        expect(published['deployer.agent-upgrade-failed']).toBe(NEW)
        expect(published['deployer.agent-version']).toBe(OLD)
        expect(published['deployer.agent-drain']).toBe('')
    })

    it('waits for the member ordered first instead of upgrading this one', async () => {
        const { rollout, state, labelCalls } = harness({
            selfVersion: NEW,
            members: [
                { nodeId: 'n0', version: OLD },
                { nodeId: 'n1', version: NEW },
            ],
        })

        await Effect.runPromise(rollout.reconcile())

        expect(state.image).toBe(OLD)
        expect(labelCalls).toEqual([])
    })

    it('does not touch anything while a member records a failed upgrade to this image', async () => {
        const { rollout, state, labelCalls } = harness({ failedImage: NEW })

        await Effect.runPromise(rollout.reconcile())

        expect(state.image).toBe(OLD)
        expect(labelCalls).toEqual([])
    })
})
