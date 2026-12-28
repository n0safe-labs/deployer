import { describe, expect, it } from 'vitest'

import { WORKER_SERVICES } from '@deployer/env'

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

    const WORKER_NAMES = Object.keys(WORKER_SERVICES)

    it('lists every catalog service, the four workers and the bff, once each', () => {
        expect(catalog.map((e) => e.name)).toEqual([
            'orchestrator',
            'health',
            'identity',
            'project',
            'fleet',
            'runtime',
            'node-agent',
            'jobs',
            'agent',
            'execution-worker',
            'delivery-worker',
            'maintenance-worker',
            'reconciliation-worker',
            'bff',
        ])
        expect(catalog).toHaveLength(14)
    })

    it('takes address and port from the env helpers', () => {
        expect(byName('fleet')).toMatchObject({
            engineName: 'svc-fleet',
            address: 'http://svc-fleet:3104',
            port: 3104,
            role: 'control-plane',
        })
        expect(byName('node-agent')).toMatchObject({ role: 'mesh', port: 3106 })
        expect(byName('jobs')).toMatchObject({
            engineName: 'svc-jobs',
            address: 'http://svc-jobs:3107',
            port: 3107,
            role: 'control-plane',
        })
        expect(byName('agent')).toMatchObject({
            engineName: 'svc-agent',
            address: 'http://svc-agent:3114',
            port: 3114,
            role: 'control-plane',
        })
        expect(byName('bff')).toMatchObject({
            engineName: 'svc-bff',
            address: 'http://svc-bff:3005',
            port: 3005,
        })
    })

    it('lists each worker at its catalog port, description and role', () => {
        expect(
            WORKER_NAMES.map((name) => {
                const entry = byName(name)
                return {
                    name,
                    port: entry?.port,
                    role: entry?.role,
                    description: entry?.description,
                    address: entry?.address,
                }
            })
        ).toEqual([
            {
                name: 'execution-worker',
                port: 3108,
                role: 'control-plane',
                description: WORKER_SERVICES['execution-worker'].description,
                address: 'http://svc-execution-worker:3108',
            },
            {
                name: 'delivery-worker',
                port: 3109,
                role: 'control-plane',
                description: WORKER_SERVICES['delivery-worker'].description,
                address: 'http://svc-delivery-worker:3109',
            },
            {
                name: 'maintenance-worker',
                port: 3110,
                role: 'control-plane',
                description: WORKER_SERVICES['maintenance-worker'].description,
                address: 'http://svc-maintenance-worker:3110',
            },
            {
                name: 'reconciliation-worker',
                port: 3111,
                role: 'control-plane',
                description:
                    WORKER_SERVICES['reconciliation-worker'].description,
                address: 'http://svc-reconciliation-worker:3111',
            },
        ])
    })

    it('applies the deployment prefix to engine names and addresses, workers included', () => {
        const prefixed = platformCatalog('acme', 3005)
        const find = (name: string) => prefixed.find((e) => e.name === name)
        expect(find('fleet')).toMatchObject({
            engineName: 'svc-fleet-acme',
            address: 'http://svc-fleet-acme:3104',
        })
        expect(find('bff')).toMatchObject({
            engineName: 'svc-bff-acme',
            address: 'http://svc-bff-acme:3005',
        })
        expect(find('execution-worker')).toMatchObject({
            engineName: 'svc-execution-worker-acme',
            address: 'http://svc-execution-worker-acme:3108',
            port: 3108,
        })
        expect(find('maintenance-worker')).toMatchObject({
            engineName: 'svc-maintenance-worker-acme',
            address: 'http://svc-maintenance-worker-acme:3110',
            port: 3110,
        })
    })

    it('encodes only the edges provisioning states', () => {
        expect(byName('bff')?.dependsOn.map((d) => d.service)).toEqual([
            'health',
            'identity',
            'project',
            'fleet',
            'runtime',
            'jobs',
            'agent',
            'node-agent',
        ])
        // Workers get the agent socket but are not BFF dial dependencies.
        expect(byName('bff')?.dependsOn.map((d) => d.service)).not.toContain(
            'execution-worker'
        )
        for (const name of WORKER_NAMES) {
            expect(byName(name)?.dependsOn).toEqual([
                {
                    service: 'node-agent',
                    label: 'agent socket',
                    kind: 'socket',
                },
            ])
        }
        expect(byName('fleet')?.dependsOn).toEqual([
            { service: 'node-agent', label: 'agent socket', kind: 'socket' },
        ])
        expect(byName('jobs')?.dependsOn).toEqual([
            { service: 'node-agent', label: 'agent socket', kind: 'socket' },
        ])
        expect(byName('agent')?.dependsOn).toEqual([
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
        expect(services).toHaveLength(14)
        expect(services.every((s) => s.processes.length === 0)).toBe(true)
        expect(services.every((s) => s.runningReplicas === null)).toBe(true)
    })
})
