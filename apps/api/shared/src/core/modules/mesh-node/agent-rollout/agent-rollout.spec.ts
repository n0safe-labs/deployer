import { describe, expect, it } from 'vitest'

import type {
    NodeDoorAgent,
    NodeDoorStatus,
    NodeDoorView,
} from '@deployer/mesh-client'

import {
    agentDrained,
    agentMembersOf,
    agentUpgradeVerdict,
    planAgentRollout,
    type AgentMember,
} from './agent-rollout'

const member = (
    nodeId: string,
    version: string,
    extra: Partial<AgentMember> = {}
): AgentMember => ({
    nodeId,
    agentId: `agent-${nodeId}`,
    version,
    draining: false,
    failedImage: '',
    ...extra,
})

const doorAgent = (
    nodeId: string,
    labels: Record<string, string>
): NodeDoorAgent => ({
    nodeId: `agent-${nodeId}`,
    address: 'ws://node/mesh/ws',
    labels,
    overlay: null,
})

const view = (agents: readonly NodeDoorAgent[]): NodeDoorView => ({
    self: agents[0] ?? doorAgent('self', {}),
    agents: agents.slice(1),
})

describe('agentMembersOf', () => {
    it('reads the platform id, build, drain and failure facts from the roster labels', () => {
        const members = agentMembersOf(
            view([
                doorAgent('a', {
                    'deployer.node-id': 'n1',
                    'deployer.agent-version': 'agent:v2',
                }),
                doorAgent('b', {
                    'deployer.node-id': 'n2',
                    'deployer.agent-drain': 'true',
                }),
                doorAgent('c', {
                    'deployer.node-id': 'n3',
                    'deployer.agent-upgrade-failed': 'agent:v3',
                }),
            ])
        )

        expect(members.map((entry) => entry.nodeId)).toEqual(['n1', 'n2', 'n3'])
        expect(members[0]?.version).toBe('agent:v2')
        expect(members[1]?.draining).toBe(true)
        expect(members[1]?.version).toBe('')
        expect(members[2]?.failedImage).toBe('agent:v3')
    })

    it('leaves out a member no API has identified yet', () => {
        expect(agentMembersOf(view([doorAgent('a', {})]))).toEqual([])
    })
})

describe('planAgentRollout', () => {
    it('is idle when no image is declared', () => {
        expect(
            planAgentRollout({
                desiredImage: '  ',
                members: [member('n1', 'agent:v1')],
                selfNodeId: 'n1',
            })
        ).toEqual({ kind: 'idle', reason: 'no agent image declared' })
    })

    it('is idle once every member reports the desired build', () => {
        expect(
            planAgentRollout({
                desiredImage: 'agent:v2',
                members: [member('n1', 'agent:v2'), member('n2', 'agent:v2')],
                selfNodeId: 'n2',
            })
        ).toEqual({ kind: 'idle', reason: 'every member runs agent:v2' })
    })

    it('picks the first stale member by node id, so only one member moves at a time', () => {
        const members = [
            member('n3', 'agent:v1'),
            member('n2', 'agent:v1'),
            member('n1', 'agent:v1'),
        ]
        expect(
            planAgentRollout({
                desiredImage: 'agent:v2',
                members,
                selfNodeId: 'n2',
            })
        ).toEqual({ kind: 'waiting', nodeId: 'n1', image: 'agent:v2' })
        expect(
            planAgentRollout({
                desiredImage: 'agent:v2',
                members,
                selfNodeId: 'n1',
            })
        ).toEqual({ kind: 'upgrade-self', image: 'agent:v2' })
    })

    it('moves to the next member only after the first reports the new build', () => {
        expect(
            planAgentRollout({
                desiredImage: 'agent:v2',
                members: [member('n1', 'agent:v2'), member('n2', 'agent:v1')],
                selfNodeId: 'n2',
            })
        ).toEqual({ kind: 'upgrade-self', image: 'agent:v2' })
    })

    it('halts on a member that failed THIS image, and ignores a failure of another build', () => {
        const failed = [
            member('n1', 'agent:v2'),
            member('n2', 'agent:v1', { failedImage: 'agent:v2' }),
        ]
        expect(
            planAgentRollout({
                desiredImage: 'agent:v2',
                members: failed,
                selfNodeId: 'n2',
            })
        ).toEqual({ kind: 'halted', nodeId: 'n2', image: 'agent:v2' })

        expect(
            planAgentRollout({
                desiredImage: 'agent:v3',
                members: failed,
                selfNodeId: 'n2',
            })
        ).toEqual({ kind: 'waiting', nodeId: 'n1', image: 'agent:v3' })
    })
})

describe('agentUpgradeVerdict', () => {
    const status = (overrides: Record<string, unknown> = {}) =>
        ({
            agentId: 'agent-a',
            swarmId: null,
            version: 'agent:v2',
            interfaceUp: true,
            meshAddress: '100.88.0.2',
            listenPort: 51_820,
            peers: [],
            load: {
                eventLoopLagMs: 0,
                bytesPerSecond: 0,
                openStreams: 0,
            },
            ...overrides,
        }) as never

    it('needs the door to answer on the new build', () => {
        expect(
            agentUpgradeVerdict({ status: null, desiredImage: 'agent:v2' })
        ).toEqual({
            ready: false,
            reason: 'the node door did not answer',
        })
        expect(
            agentUpgradeVerdict({
                status: status({ version: 'agent:v1' }),
                desiredImage: 'agent:v2',
            })
        ).toEqual({
            ready: false,
            reason: 'the agent reports agent:v1, not agent:v2',
        })
        expect(
            agentUpgradeVerdict({
                status: status({ interfaceUp: false }),
                desiredImage: 'agent:v2',
            })
        ).toEqual({ ready: false, reason: 'the mesh interface is down' })
        expect(
            agentUpgradeVerdict({
                status: status(),
                desiredImage: 'agent:v2',
            })
        ).toEqual({ ready: true })
    })

    it('accepts an agent that predates version reporting when its door is healthy', () => {
        expect(
            agentUpgradeVerdict({
                status: status({ version: '' }),
                desiredImage: 'agent:v2',
            })
        ).toEqual({ ready: true })
    })
})

const statusWithLoad = (openStreams: number): NodeDoorStatus => ({
    agentId: 'a',
    swarmId: null,
    load: { eventLoopLagMs: 0, bytesPerSecond: 0, openStreams },
    interfaceUp: true,
    meshAddress: null,
    listenPort: null,
    peers: [],
})

describe('agentDrained', () => {
    it('waits for the agent to carry no streams', () => {
        expect(agentDrained(null)).toBe(false)
        expect(agentDrained(statusWithLoad(2))).toBe(false)
        expect(agentDrained(statusWithLoad(0))).toBe(true)
    })
})
