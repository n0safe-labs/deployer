import { describe, expect, it } from 'vitest'

import type { FleetNode } from '@deployer/bff-contracts'

import {
    CONSOLE_NODE_UNKNOWN_MESSAGE,
    consoleNodePhrase,
    onConsoleNode,
    requireConsoleNodeId,
    resolveConsoleNode,
} from './model'

import type { ConsoleNodeResolution } from './model'

function node(
    overrides: Partial<FleetNode> & Pick<FleetNode, 'id' | 'name'>
): FleetNode {
    return {
        swarmNodeId: null,
        hostname: null,
        serverUrl: null,
        presence: 'online',
        scheduling: null,
        role: null,
        isMaster: false,
        isIngress: false,
        platformRole: null,
        labels: {},
        revoked: false,
        engineState: null,
        lastSeenAt: null,
        agentVersion: null,
        cpuUsage: null,
        memoryUsage: null,
        runningContainers: null,
        ceilingCpuMillicores: null,
        ceilingMemoryMb: null,
        committedCpuMillicores: null,
        committedMemoryMb: null,
        committedServices: null,
        actions: [],
        ...overrides,
    }
}

const known = (
    id: string,
    name: string,
    presence: FleetNode['presence'] = 'online'
): ConsoleNodeResolution => ({
    kind: 'known',
    node: { id, name, presence },
})

describe('resolveConsoleNode', () => {
    it('prefers the node marked as this one over a config id match', () => {
        const nodes = [
            node({ id: 'yard-a', name: 'Yard A' }),
            node({ id: 'yard-b', name: 'Yard B', presence: 'this-node' }),
        ]
        expect(resolveConsoleNode(nodes, 'yard-a')).toEqual(
            known('yard-b', 'Yard B', 'this-node')
        )
    })

    it('falls back to the settings file node id', () => {
        const nodes = [
            node({ id: 'yard-a', name: 'Yard A' }),
            node({ id: 'yard-b', name: 'Yard B' }),
        ]
        expect(resolveConsoleNode(nodes, 'yard-a')).toEqual(
            known('yard-a', 'Yard A')
        )
    })

    it('matches the engine id as well as the registry id', () => {
        const nodes = [
            node({
                id: 'registry-1',
                swarmNodeId: 'engine-1',
                name: 'Yard A',
            }),
        ]
        expect(resolveConsoleNode(nodes, 'engine-1')).toEqual(
            known('registry-1', 'Yard A')
        )
    })

    it('ignores a revoked node even when the settings file names it', () => {
        const nodes = [
            node({ id: 'yard-a', name: 'Yard A', revoked: true }),
            node({ id: 'yard-b', name: 'Yard B' }),
        ]
        expect(resolveConsoleNode(nodes, 'yard-a')).toEqual({ kind: 'unknown' })
    })

    it('ignores a revoked node that is marked as this one', () => {
        const nodes = [
            node({
                id: 'yard-a',
                name: 'Yard A',
                presence: 'this-node',
                revoked: true,
            }),
        ]
        expect(resolveConsoleNode(nodes, null)).toEqual({ kind: 'unknown' })
    })

    it('is unknown when nothing matches', () => {
        expect(resolveConsoleNode([], 'yard-a')).toEqual({ kind: 'unknown' })
        expect(
            resolveConsoleNode([node({ id: 'yard-a', name: 'Yard A' })], null)
        ).toEqual({ kind: 'unknown' })
        expect(
            resolveConsoleNode(
                [node({ id: 'yard-a', name: 'Yard A' })],
                undefined
            )
        ).toEqual({ kind: 'unknown' })
        expect(
            resolveConsoleNode([node({ id: 'yard-a', name: 'Yard A' })], '')
        ).toEqual({ kind: 'unknown' })
    })
})

describe('consoleNodePhrase', () => {
    it('names the node when it is known', () => {
        expect(consoleNodePhrase(known('yard-a', 'Yard A'))).toBe(
            'This console runs on Yard A'
        )
    })

    it('stays generic when the node is unknown', () => {
        expect(consoleNodePhrase({ kind: 'unknown' })).toBe('This console')
    })
})

describe('onConsoleNode', () => {
    it('names the node when it is known', () => {
        expect(onConsoleNode(known('yard-a', 'Yard A'))).toBe('on Yard A')
    })

    it('stays generic when the node is unknown', () => {
        expect(onConsoleNode({ kind: 'unknown' })).toBe('on this console node')
    })
})

describe('requireConsoleNodeId', () => {
    it('returns the id of the resolved console node', () => {
        expect(requireConsoleNodeId(known('yard-a', 'Yard A'))).toBe('yard-a')
    })

    it('refuses to guess when the console node is unknown', () => {
        expect(() => requireConsoleNodeId({ kind: 'unknown' })).toThrow(
            CONSOLE_NODE_UNKNOWN_MESSAGE
        )
    })
})
