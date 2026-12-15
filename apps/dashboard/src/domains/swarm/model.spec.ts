import { describe, expect, it } from 'vitest'

import {
    cidrsOverlap,
    countBySeverity,
    eventsToJson,
    filterEvents,
    filterSummary,
    formatIp,
    incompleteVulnerabilityScanners,
    parseCidr,
    parseConstraint,
    parseIp,
    parseReplicas,
    placementPreview,
    replicaPercent,
    replicaTone,
    scannerOutcomeLine,
    toggleValue,
    usableHosts,
    validateNetworkName,
    validateSubnet,
    vulnerabilityScannerCompleted,
    type EngineEventLike,
    type PlacementNode,
} from './model'

describe('parseIp and formatIp', () => {
    it('round-trips an address', () => {
        expect(formatIp(parseIp('10.20.30.40') ?? 0)).toBe('10.20.30.40')
    })
    it('rejects malformed addresses', () => {
        expect(parseIp('10.0.0')).toBeNull()
        expect(parseIp('10.0.0.256')).toBeNull()
        expect(parseIp('a.b.c.d')).toBeNull()
    })
})

describe('parseCidr', () => {
    it('finds the first and last address of the block', () => {
        const cidr = parseCidr('10.0.1.0/24')
        expect(cidr).not.toBeNull()
        expect(formatIp(cidr?.network ?? 0)).toBe('10.0.1.0')
        expect(formatIp(cidr?.broadcast ?? 0)).toBe('10.0.1.255')
    })
    it('masks a host address down to its network', () => {
        expect(formatIp(parseCidr('192.168.5.77/16')?.network ?? 0)).toBe(
            '192.168.0.0'
        )
    })
    it('rejects a missing or oversized prefix', () => {
        expect(parseCidr('10.0.0.0')).toBeNull()
        expect(parseCidr('10.0.0.0/33')).toBeNull()
        expect(parseCidr('10.0.0.0/')).toBeNull()
    })
    it('counts usable hosts', () => {
        expect(usableHosts(parseCidr('10.0.0.0/24')!)).toBe(253)
    })
})

describe('cidrsOverlap', () => {
    const cidr = (text: string) => parseCidr(text)!
    it('detects containment and partial overlap', () => {
        expect(cidrsOverlap(cidr('10.0.0.0/16'), cidr('10.0.4.0/24'))).toBe(
            true
        )
        expect(cidrsOverlap(cidr('10.0.0.0/24'), cidr('10.0.0.128/25'))).toBe(
            true
        )
    })
    it('tells disjoint blocks apart', () => {
        expect(cidrsOverlap(cidr('10.0.0.0/24'), cidr('10.0.1.0/24'))).toBe(
            false
        )
    })
})

describe('validateSubnet', () => {
    const existing = [{ name: 'deployer_edge', subnet: '10.20.0.0/24' }]
    it('accepts an empty value (the engine picks one)', () => {
        expect(validateSubnet('', existing)).toBeNull()
    })
    it('accepts a free block', () => {
        expect(validateSubnet('10.30.0.0/24', existing)).toBeNull()
    })
    it('explains a malformed value', () => {
        expect(validateSubnet('10.30.0/24', existing)).toContain(
            'Enter a subnet'
        )
    })
    it('refuses a prefix that is too small or too large', () => {
        expect(validateSubnet('10.0.0.0/4', existing)).toContain('/8 and /29')
        expect(validateSubnet('10.0.0.0/30', existing)).toContain('/8 and /29')
    })
    it('asks for the network address', () => {
        expect(validateSubnet('10.30.0.5/24', existing)).toContain(
            '10.30.0.0/24'
        )
    })
    it('names the network it overlaps', () => {
        expect(validateSubnet('10.20.0.0/25', existing)).toContain(
            'deployer_edge'
        )
    })
})

describe('validateNetworkName', () => {
    it('requires a name', () => {
        expect(validateNetworkName(' ', [])).toContain('Enter')
    })
    it('refuses spaces and duplicates', () => {
        expect(validateNetworkName('my net', [])).toContain('letters')
        expect(validateNetworkName('edge', ['edge'])).toContain(
            'already exists'
        )
    })
    it('accepts a normal name', () => {
        expect(validateNetworkName('shop_backend', [])).toBeNull()
    })
})

describe('replicaPercent and replicaTone', () => {
    it('rounds and clamps', () => {
        expect(replicaPercent(2, 3)).toBe(67)
        expect(replicaPercent(5, 3)).toBe(100)
    })
    it('treats a service that wants nothing as complete', () => {
        expect(replicaPercent(0, 0)).toBe(100)
    })
    it('uses orange only while an update is moving', () => {
        expect(replicaTone(1, 3, 'updating')).toBe('motion')
        expect(replicaTone(3, 3, 'completed')).toBe('live')
        expect(replicaTone(1, 3, 'none')).toBe('fault')
        expect(replicaTone(0, 2, 'paused')).toBe('fault')
    })
})

describe('parseConstraint', () => {
    it('reads equality and inequality', () => {
        expect(parseConstraint('node.role==worker')).toEqual({
            key: 'node.role',
            operator: '==',
            value: 'worker',
        })
        expect(parseConstraint('node.labels.zone != eu')).toEqual({
            key: 'node.labels.zone',
            operator: '!=',
            value: 'eu',
        })
    })
    it('returns null for text that is not a constraint', () => {
        expect(parseConstraint('worker')).toBeNull()
    })
})

describe('placementPreview', () => {
    const nodes: PlacementNode[] = [
        {
            name: 'a',
            role: 'manager',
            labels: { zone: 'eu' },
            schedulable: true,
        },
        {
            name: 'b',
            role: 'worker',
            labels: { zone: 'eu' },
            schedulable: true,
        },
        {
            name: 'c',
            role: 'worker',
            labels: { zone: 'us' },
            schedulable: true,
        },
        { name: 'd', role: 'worker', labels: {}, schedulable: false },
    ]
    it('spreads replicas evenly, earlier nodes first on ties', () => {
        expect(placementPreview(nodes, [], 'replicated', 4).perNode).toEqual([
            { node: 'a', tasks: 2 },
            { node: 'b', tasks: 1 },
            { node: 'c', tasks: 1 },
        ])
    })
    it('honours constraints and skips unschedulable nodes', () => {
        const placement = placementPreview(
            nodes,
            ['node.role==worker'],
            'replicated',
            3
        )
        expect(placement.perNode).toEqual([
            { node: 'b', tasks: 2 },
            { node: 'c', tasks: 1 },
        ])
    })
    it('reports tasks no node can take', () => {
        expect(
            placementPreview(nodes, ['node.labels.zone==asia'], 'replicated', 2)
        ).toEqual({
            perNode: [],
            unplaced: 2,
        })
    })
    it('puts one task on every eligible node for a global service', () => {
        expect(
            placementPreview(nodes, ['node.labels.zone==eu'], 'global', 9)
                .perNode
        ).toHaveLength(2)
    })
})

describe('parseReplicas', () => {
    it('accepts whole numbers in range', () => {
        expect(parseReplicas('0')).toBe(0)
        expect(parseReplicas('12')).toBe(12)
    })
    it('rejects the rest', () => {
        expect(parseReplicas('-1')).toBeNull()
        expect(parseReplicas('2.5')).toBeNull()
        expect(parseReplicas('101')).toBeNull()
        expect(parseReplicas('')).toBeNull()
    })
})

describe('filterEvents', () => {
    const events: EngineEventLike[] = [
        {
            id: '1',
            at: '2026-11-25T10:00:00Z',
            node: 'alpha',
            type: 'container',
            action: 'start',
            actor: { id: 'c1', name: 'api-1' },
            attributes: { image: 'api:1' },
        },
        {
            id: '2',
            at: '2026-11-25T10:00:01Z',
            node: 'beta',
            type: 'image',
            action: 'pull',
            actor: { id: 'i1', name: 'redis' },
            attributes: {},
        },
        {
            id: '3',
            at: '2026-11-25T10:00:02Z',
            node: 'beta',
            type: 'container',
            action: 'die',
            actor: { id: 'c2', name: 'worker-1' },
            attributes: { exitCode: '137' },
        },
    ]
    it('returns everything for an empty filter', () => {
        expect(
            filterEvents(events, { types: [], nodes: [], query: '' })
        ).toHaveLength(3)
    })
    it('combines type and node filters', () => {
        const out = filterEvents(events, {
            types: ['container'],
            nodes: ['beta'],
            query: '',
        })
        expect(out.map((e) => e.id)).toEqual(['3'])
    })
    it('searches action, actor and attribute values, ignoring case', () => {
        expect(
            filterEvents(events, { types: [], nodes: [], query: 'PULL' })
        ).toHaveLength(1)
        expect(
            filterEvents(events, { types: [], nodes: [], query: '137' })
        ).toHaveLength(1)
        expect(
            filterEvents(events, { types: [], nodes: [], query: 'api' })
        ).toHaveLength(1)
    })
})

describe('toggleValue and filterSummary', () => {
    it('toggles while keeping the original order', () => {
        const all = ['a', 'b', 'c']
        expect(toggleValue(['c'], 'a', all)).toEqual(['a', 'c'])
        expect(toggleValue(['a', 'c'], 'a', all)).toEqual(['c'])
    })
    it('summarises a selection', () => {
        expect(filterSummary([], 'type')).toBe('All types')
        expect(filterSummary(['image'], 'type')).toBe('image')
        expect(filterSummary(['a', 'b'], 'node')).toBe('2 nodes')
    })
})

describe('eventsToJson', () => {
    it('writes the Docker event shape', () => {
        const parsed = JSON.parse(
            eventsToJson([
                {
                    id: '1',
                    at: '2026-11-25T10:00:00Z',
                    node: 'alpha',
                    type: 'container',
                    action: 'start',
                    actor: { id: 'c1', name: 'api-1' },
                    attributes: { image: 'api:1' },
                },
            ])
        ) as { Type: string; Actor: { Attributes: Record<string, string> } }[]
        expect(parsed[0]?.Type).toBe('container')
        expect(parsed[0]?.Actor.Attributes.name).toBe('api-1')
    })
})

describe('scanner outcome rules', () => {
    it('requires a completed vulnerability scanner, not dive alone', () => {
        expect(
            vulnerabilityScannerCompleted([
                { scanner: 'dive', status: 'completed', error: null },
            ])
        ).toBe(false)
        expect(
            vulnerabilityScannerCompleted([
                { scanner: 'dive', status: 'completed', error: null },
                { scanner: 'trivy', status: 'failed', error: 'boom' },
            ])
        ).toBe(false)
        expect(
            vulnerabilityScannerCompleted([
                { scanner: 'grype', status: 'completed', error: null },
            ])
        ).toBe(true)
    })

    it('lists incomplete vulnerability scanners with their errors and ignores dive', () => {
        const results = [
            { scanner: 'trivy', status: 'unavailable', error: 'pull failed' },
            { scanner: 'grype', status: 'completed', error: null },
            { scanner: 'dive', status: 'failed', error: 'no layer data' },
        ]
        expect(incompleteVulnerabilityScanners(results)).toEqual([results[0]])
        expect(scannerOutcomeLine([results[0]!])).toBe(
            'trivy unavailable — pull failed'
        )
    })
})

describe('countBySeverity', () => {
    it('counts each severity, including zeros', () => {
        expect(
            countBySeverity([
                { severity: 'high' },
                { severity: 'high' },
                { severity: 'low' },
            ])
        ).toEqual({
            critical: 0,
            high: 2,
            medium: 0,
            low: 1,
        })
    })
})
