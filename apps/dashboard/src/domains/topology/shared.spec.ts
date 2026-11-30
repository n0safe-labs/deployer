import { describe, expect, it } from 'vitest'

import {
    addGrants,
    bindProjects,
    canConsume,
    consumersWithoutGrant,
    crossingConsumers,
    disconnectConsumer,
    grantWarning,
    hasUnboundSlots,
    revokeGrant,
    scopeCovers,
    uniquePorts,
    type SharedService,
} from './shared'

const service = (patch: Partial<SharedService> = {}): SharedService => ({
    id: 's1',
    name: 'shared-postgres',
    description: 'A shared database.',
    image: 'postgres:16',
    ownerProjectId: 'slot:0',
    ownerName: 'Sample',
    exposure: 'global',
    ports: [{ name: 'postgres', number: 5432, protocol: 'tcp' }],
    status: 'live',
    backing: 'production',
    grants: [
        { id: 'g1', projectId: 'a', projectName: 'A', scope: 'production' },
        { id: 'g2', projectId: 'b', projectName: 'B', scope: 'all' },
    ],
    consumers: [
        { id: 'c1', projectId: 'a', projectName: 'A', serviceName: 'api', envKind: 'production', envName: 'production' },
        { id: 'c2', projectId: 'b', projectName: 'B', serviceName: 'web', envKind: 'staging', envName: 'staging' },
    ],
    ...patch,
})

describe('canConsume', () => {
    const grants = service().grants

    it('allows production only where the grant says production', () => {
        expect(canConsume(grants, 'a', 'production')).toBe(true)
        expect(canConsume(grants, 'a', 'staging')).toBe(false)
        expect(canConsume(grants, 'a', 'development')).toBe(false)
    })

    it('allows every environment for an all grant', () => {
        for (const kind of ['production', 'staging', 'development', 'custom'] as const) {
            expect(canConsume(grants, 'b', kind)).toBe(true)
        }
    })

    it('denies a project with no grant', () => {
        expect(canConsume(grants, 'zzz', 'production')).toBe(false)
        expect(canConsume([], 'a', 'production')).toBe(false)
    })

    it('treats non-production as everything but production', () => {
        expect(scopeCovers('non-production', 'production')).toBe(false)
        expect(scopeCovers('non-production', 'custom')).toBe(true)
    })

    it('lets any covering grant win', () => {
        const both = [
            { projectId: 'a', scope: 'production' as const },
            { projectId: 'a', scope: 'non-production' as const },
        ]
        expect(canConsume(both, 'a', 'production')).toBe(true)
        expect(canConsume(both, 'a', 'development')).toBe(true)
    })
})

describe('warnings', () => {
    it('warns when non-production could read production data', () => {
        expect(grantWarning('production', 'non-production')).toMatch(/staging service would read production data/)
        expect(grantWarning('production', 'all')).not.toBeNull()
        expect(grantWarning('production', 'production')).toBeNull()
    })

    it('warns when production depends on a non-production service', () => {
        expect(grantWarning('non-production', 'all')).not.toBeNull()
        expect(grantWarning('non-production', 'non-production')).toBeNull()
    })

    it('finds the consumers that cross the backing data', () => {
        expect(crossingConsumers(service()).map((c) => c.id)).toEqual(['c2'])
        expect(crossingConsumers(service({ backing: 'non-production' })).map((c) => c.id)).toEqual(['c1'])
    })
})

describe('grant changes', () => {
    it('replaces the grant of a project instead of duplicating it', () => {
        const next = addGrants(service(), [{ id: 'a', name: 'A' }], 'all', () => 'g9')
        expect(next.grants.filter((g) => g.projectId === 'a')).toEqual([
            { id: 'g9', projectId: 'a', projectName: 'A', scope: 'all' },
        ])
        expect(next.grants).toHaveLength(2)
    })

    it('adds several projects with distinct ids', () => {
        const next = addGrants(service({ grants: [] }), [{ id: 'x', name: 'X' }, { id: 'y', name: 'Y' }], 'production', (i) => `n${String(i)}`)
        expect(next.grants.map((g) => g.id)).toEqual(['n0', 'n1'])
    })

    it('disconnects the consumers a revoke leaves without access', () => {
        const { service: next, disconnected } = revokeGrant(service(), 'g2')
        expect(disconnected.map((c) => c.id)).toEqual(['c2'])
        expect(next.consumers.map((c) => c.id)).toEqual(['c1'])
        expect(consumersWithoutGrant(next)).toEqual([])
    })

    it('keeps consumers another grant still covers', () => {
        const extra = service({
            grants: [
                ...service().grants,
                { id: 'g3', projectId: 'b', projectName: 'B', scope: 'non-production' },
            ],
        })
        const { disconnected } = revokeGrant(extra, 'g2')
        expect(disconnected).toEqual([])
    })

    it('disconnects one consumer', () => {
        expect(disconnectConsumer(service(), 'c1').consumers.map((c) => c.id)).toEqual(['c2'])
    })
})

describe('binding the seed to real projects', () => {
    it('swaps slot ids for real projects and wraps around', () => {
        const seeded = service({
            grants: [{ id: 'g', projectId: 'slot:1', projectName: 'Sample', scope: 'all' }],
            consumers: [],
        })
        const bound = bindProjects([seeded], [{ id: 'p1', name: 'Shop' }])
        expect(bound[0]?.ownerProjectId).toBe('p1')
        expect(bound[0]?.grants[0]?.projectId).toBe('p1')
        expect(hasUnboundSlots(bound)).toBe(false)
        expect(hasUnboundSlots([seeded])).toBe(true)
    })

    it('leaves the seed alone without projects', () => {
        expect(bindProjects([service()], [])[0]?.ownerProjectId).toBe('slot:0')
    })
})

describe('ports', () => {
    it('collapses a repeated port', () => {
        const ports = uniquePorts([
            { name: 'a', number: 80, protocol: 'http' },
            { name: 'b', number: 80, protocol: 'http' },
            { name: 'c', number: 80, protocol: 'udp' },
        ])
        expect(ports.map((p) => p.name)).toEqual(['a', 'c'])
    })
})
