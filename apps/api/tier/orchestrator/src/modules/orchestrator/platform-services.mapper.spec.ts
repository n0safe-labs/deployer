import { describe, expect, it } from 'vitest'

import {
    belongsTo,
    buildPlatformServices,
    healthFromStatus,
    platformCatalog,
    readInspect,
    replicaCounts,
    toPorts,
    toProcess,
    type EngineContainer,
} from './platform-services.mapper'

function container(over: Partial<EngineContainer> = {}): EngineContainer {
    return {
        Id: 'abc',
        Names: ['/svc-fleet.1.t1'],
        Image: 'deployer-svc-fleet:dev',
        State: 'running',
        Status: 'Up 2 hours (healthy)',
        Labels: { 'com.docker.swarm.service.name': 'svc-fleet' },
        Ports: [],
        ...over,
    }
}

describe('platformCatalog', () => {
    const catalog = platformCatalog('', 3005)
    const byName = (name: string) => catalog.find((e) => e.name === name)

    it('lists every catalog service plus the bff, once each', () => {
        expect(catalog.map((e) => e.name)).toEqual([
            'orchestrator',
            'health',
            'identity',
            'project',
            'fleet',
            'runtime',
            'node-agent',
            'bff',
        ])
    })

    it('takes address and port from the env helpers', () => {
        expect(byName('fleet')).toMatchObject({
            engineName: 'svc-fleet',
            address: 'http://svc-fleet:3104',
            port: 3104,
            role: 'control-plane',
        })
        expect(byName('node-agent')).toMatchObject({ role: 'mesh', port: 3106 })
        expect(byName('bff')).toMatchObject({
            engineName: 'svc-bff',
            address: 'http://svc-bff:3005',
            port: 3005,
        })
    })

    it('applies the deployment prefix to the engine name only', () => {
        const prefixed = platformCatalog('acme', 3005)
        const fleet = prefixed.find((e) => e.name === 'fleet')
        expect(fleet?.engineName).toBe('svc-fleet-acme')
        expect(fleet?.address).toBe('http://svc-fleet:3104')
    })

    it('encodes only the edges provisioning states', () => {
        expect(byName('bff')?.dependsOn.map((d) => d.service)).toEqual([
            'health',
            'identity',
            'project',
            'fleet',
            'runtime',
            'node-agent',
        ])
        expect(byName('fleet')?.dependsOn).toEqual([
            { service: 'node-agent', label: 'agent socket', kind: 'socket' },
        ])
        // Not scheduled by the tier provisioner, so no edge is stated for them.
        expect(byName('orchestrator')?.dependsOn).toEqual([])
        expect(byName('node-agent')?.dependsOn).toEqual([])
    })
})

describe('belongsTo', () => {
    it('matches the swarm service label, the compose label and a task name', () => {
        expect(belongsTo(container(), 'svc-fleet')).toBe(true)
        expect(
            belongsTo(
                container({
                    Labels: { 'com.docker.compose.service': 'svc-fleet' },
                    Names: ['/other'],
                }),
                'svc-fleet'
            )
        ).toBe(true)
        expect(
            belongsTo(
                container({ Labels: {}, Names: ['/svc-fleet.2.zz'] }),
                'svc-fleet'
            )
        ).toBe(true)
    })

    it('does not match a longer name sharing the prefix', () => {
        expect(
            belongsTo(
                container({ Labels: {}, Names: ['/svc-fleet-other.1.x'] }),
                'svc-fleet'
            )
        ).toBe(false)
    })
})

describe('healthFromStatus', () => {
    it('reads the engine status text', () => {
        expect(healthFromStatus('Up 2 hours (healthy)')).toBe('healthy')
        expect(healthFromStatus('Up 2 hours (unhealthy)')).toBe('unhealthy')
        expect(healthFromStatus('Up 3 seconds (health: starting)')).toBe(
            'starting'
        )
        expect(healthFromStatus('Up 2 hours')).toBe('none')
    })
})

describe('readInspect', () => {
    it('reads the fields and drops the zero date', () => {
        expect(
            readInspect({
                RestartCount: 2,
                State: {
                    Status: 'running',
                    StartedAt: '2026-01-01T00:00:00Z',
                    Health: { Status: 'healthy' },
                },
            })
        ).toEqual({
            restartCount: 2,
            startedAt: '2026-01-01T00:00:00Z',
            state: 'running',
            health: 'healthy',
        })
        expect(
            readInspect({ State: { StartedAt: '0001-01-01T00:00:00Z' } })
        ).toEqual({
            restartCount: null,
            startedAt: null,
            state: null,
            health: null,
        })
        expect(readInspect(null).restartCount).toBeNull()
    })
})

describe('toPorts', () => {
    it('dedupes, sorts and keeps unpublished ports', () => {
        expect(
            toPorts([
                { PrivatePort: 3105, Type: 'tcp' },
                { PrivatePort: 80, PublicPort: 8080, Type: 'tcp' },
                { PrivatePort: 80, PublicPort: 8080, Type: 'tcp' },
                { PrivatePort: 9, Type: 'icmp' },
            ])
        ).toEqual([
            { container: 80, published: 8080, protocol: 'tcp' },
            { container: 3105, published: null, protocol: 'tcp' },
        ])
    })
})

describe('toProcess', () => {
    it('prefers the inspect answer and falls back to the list', () => {
        const listed = toProcess(container(), null)
        expect(listed).toMatchObject({
            id: 'abc',
            name: 'svc-fleet.1.t1',
            state: 'running',
            health: 'healthy',
            restartCount: null,
            startedAt: null,
        })
        const inspected = toProcess(container(), {
            restartCount: 4,
            startedAt: '2026-01-01T00:00:00Z',
            state: 'restarting',
            health: 'unhealthy',
        })
        expect(inspected).toMatchObject({
            state: 'restarting',
            health: 'unhealthy',
            restartCount: 4,
        })
    })
})

describe('replicaCounts', () => {
    it('counts running tasks that are meant to run, per engine name', () => {
        const counts = replicaCounts(
            [
                {
                    ID: 's1',
                    Spec: {
                        Name: 'svc-fleet',
                        Mode: { Replicated: { Replicas: 2 } },
                    },
                },
                { ID: 's2', Spec: { Name: 'svc-agent', Mode: {} } },
            ],
            [
                {
                    ServiceID: 's1',
                    DesiredState: 'running',
                    Status: { State: 'running' },
                },
                {
                    ServiceID: 's1',
                    DesiredState: 'running',
                    Status: { State: 'starting' },
                },
                {
                    ServiceID: 's1',
                    DesiredState: 'shutdown',
                    Status: { State: 'running' },
                },
            ]
        )
        expect(counts.get('svc-fleet')).toEqual({ desired: 2, running: 1 })
        expect(counts.get('svc-agent')).toEqual({ desired: null, running: 0 })
    })
})

describe('buildPlatformServices', () => {
    const catalog = platformCatalog('', 3005)

    it('attaches processes to their service', () => {
        const services = buildPlatformServices({
            catalog,
            containers: [container()],
            inspects: new Map(),
            replicas: new Map([['svc-fleet', { desired: 1, running: 1 }]]),
        })
        const fleet = services.find((s) => s.name === 'fleet')
        expect(fleet?.processes).toHaveLength(1)
        expect(fleet?.desiredReplicas).toBe(1)
        expect(services.find((s) => s.name === 'runtime')?.processes).toEqual(
            []
        )
        expect(
            services.find((s) => s.name === 'runtime')?.desiredReplicas
        ).toBeNull()
    })

    it('keeps every service, with no processes, when the engine was not read', () => {
        const services = buildPlatformServices({
            catalog,
            containers: null,
            inspects: new Map(),
            replicas: null,
        })
        expect(services).toHaveLength(8)
        expect(services.every((s) => s.processes.length === 0)).toBe(true)
        expect(services.every((s) => s.runningReplicas === null)).toBe(true)
    })
})
