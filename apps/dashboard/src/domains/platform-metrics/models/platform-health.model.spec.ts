import { describe, expect, it } from 'vitest'

import type { ArtifactRef, PlatformHealthView } from '@deployer/bff-contracts'

import {
    platformOmissions,
    platformSubsystems,
    platformVerdict,
    subsystemCounts,
    subsystemStateLabel,
    subsystemTone,
} from './platform-health.model'

const artifact: ArtifactRef = {
    name: 'api',
    reference: 'registry.example/api:1',
    source: 'registry',
    version: '1',
    digest: null,
    present: true,
    pinned: true,
}

function view(overrides: Partial<PlatformHealthView> = {}): PlatformHealthView {
    return {
        state: 'healthy',
        convergedAt: '2026-12-08T11:00:00.000Z',
        services: [
            {
                name: 'bff',
                healthy: true,
                required: true,
                url: 'http://bff:3000/health/ready',
                latencyMs: 12,
            },
        ],
        ingress: {
            public: { url: 'https://app.example.com', edge: 'traefik' },
            private: { url: 'http://10.0.0.2:8080' },
        },
        engine: {
            docker: '27.0',
            swarm: 'active',
            managers: 3,
            nodes: 3,
        },
        mode: 'production',
        artifacts: [artifact],
        generatedAt: '2026-12-08T12:00:00.000Z',
        ...overrides,
    }
}

function row(overrides: Partial<PlatformHealthView['services'][number]> = {}) {
    return {
        name: 'bff',
        healthy: true,
        required: true,
        url: 'http://bff:3000/health/ready',
        latencyMs: 12,
        ...overrides,
    }
}

function byKey(subsystems: ReturnType<typeof platformSubsystems>) {
    return new Map(subsystems.map((item) => [item.key, item]))
}

describe('the platform verdict', () => {
    it('keeps the three states distinct and never collapses degraded into unreachable', () => {
        expect(platformVerdict(view()).word).toBe('Healthy')
        expect(platformVerdict(view({ state: 'degraded' })).tone).toBe('motion')
        expect(platformVerdict(view({ state: 'unreachable' })).tone).toBe(
            'fault'
        )
    })

    it('describes a healthy platform as every required service answering', () => {
        expect(platformVerdict(view()).description).toBe(
            'Every required service answered. Optional services are listed but do not change the verdict.'
        )
    })

    it('describes degradation as a required service failing', () => {
        expect(platformVerdict(view({ state: 'degraded' })).description).toBe(
            'The platform is reachable, but at least one required service is not ready or did not answer.'
        )
    })

    it('says what the operator should look at when nothing answered', () => {
        const verdict = platformVerdict(view({ state: 'unreachable' }))
        expect(verdict.description).toContain('ingress')
        expect(verdict.description).toContain('API tier')
    })
})

describe('the subsystem rows', () => {
    it('renders a service that answered with a failure as degraded, not unreachable', () => {
        const subsystems = platformSubsystems(
            view({
                services: [
                    row({ healthy: false, latencyMs: 40, reason: 'not ready' }),
                ],
            })
        )
        const service = subsystems.find((item) => item.key === 'service:bff')
        expect(service?.state).toBe('degraded')
        expect(service?.detail).toContain('not ready')
        expect(service?.detail).toContain('40 ms')
    })

    it('renders no answer as unreachable, with the reason', () => {
        const subsystems = platformSubsystems(
            view({
                services: [
                    row({
                        healthy: false,
                        latencyMs: undefined,
                        reason: 'connection refused',
                    }),
                ],
            })
        )
        expect(subsystems[0]?.state).toBe('unreachable')
        expect(subsystems[0]?.detail).toContain('connection refused')
    })

    it('omits unreported sources instead of inventing unknown rows or counts', () => {
        const data = view({ ingress: null, engine: null, artifacts: [] })
        const subsystems = platformSubsystems(data)
        const rows = byKey(subsystems)
        expect(rows.has('ingress')).toBe(false)
        expect(rows.has('engine')).toBe(false)
        expect(rows.has('artifacts')).toBe(false)
        expect(platformOmissions(data).map((item) => item.key)).toEqual([
            'ingress',
            'engine',
            'artifacts',
        ])
        expect(subsystemCounts(subsystems)).toEqual({
            healthy: 1,
            degraded: 0,
            unreachable: 0,
        })
    })

    it('keeps an optional service real state without letting it change the verdict or counts', () => {
        const data = view({
            services: [
                row(),
                row({
                    name: 'node-agent',
                    required: false,
                    healthy: false,
                    latencyMs: undefined,
                    reason: 'not scheduled',
                }),
            ],
        })
        const subsystems = platformSubsystems(data)
        const optional = subsystems.find(
            (item) => item.key === 'service:node-agent'
        )
        expect(optional?.state).toBe('unreachable')
        expect(optional?.partOfVerdict).toBe(false)
        expect(optional?.note).toBe('optional, not counted')
        expect(subsystemCounts(subsystems)).toEqual({
            healthy: 1,
            degraded: 0,
            unreachable: 0,
        })
        expect(platformVerdict(data).word).toBe('Healthy')
    })

    it('gives a service its probe address as text and no link', () => {
        const service = platformSubsystems(view())[0]
        expect(service?.href).toBeNull()
        expect(service?.address).toBe('http://bff:3000/health/ready')
    })

    it('links the engine to the fleet screen and keeps it outside the verdict', () => {
        const rows = byKey(platformSubsystems(view()))
        expect(rows.get('engine')?.href).toBe('/fleet')
        expect(rows.get('engine')?.partOfVerdict).toBe(false)
        expect(rows.get('artifacts')?.partOfVerdict).toBe(false)
    })

    it('treats present ingress as configuration, not as a health probe', () => {
        const rows = byKey(platformSubsystems(view()))
        expect(rows.get('ingress')?.state).toBe('configured')
        expect(rows.get('ingress')?.href).toBe('/network/routes')
        expect(rows.get('ingress')?.partOfVerdict).toBe(false)
        expect(rows.get('ingress')?.address).toBeNull()
    })

    it('omits ingress when both lanes have no address', () => {
        const data = view({
            ingress: {
                public: { url: null, edge: null },
                private: { url: null },
            },
        })
        expect(platformSubsystems(data).map((item) => item.key)).not.toContain(
            'ingress'
        )
        expect(platformOmissions(data).map((item) => item.key)).toContain(
            'ingress'
        )
    })

    it('degrades an engine that is not a swarm member and artifacts that are missing', () => {
        const subsystems = platformSubsystems(
            view({
                engine: {
                    docker: '27.0',
                    swarm: null,
                    managers: null,
                    nodes: null,
                },
                artifacts: [{ ...artifact, present: false }],
            })
        )
        const rows = byKey(subsystems)
        expect(rows.get('engine')?.state).toBe('degraded')
        expect(rows.get('artifacts')?.state).toBe('degraded')
        expect(rows.get('artifacts')?.detail).toContain('api')
    })

    it('counts only the rows the verdict was computed from', () => {
        const counts = subsystemCounts(platformSubsystems(view()))
        expect(counts).toEqual({
            healthy: 1,
            degraded: 0,
            unreachable: 0,
        })
    })

    it('maps a state to the one status vocabulary the design system owns', () => {
        expect(subsystemTone('healthy')).toBe('live')
        expect(subsystemTone('degraded')).toBe('motion')
        expect(subsystemTone('unreachable')).toBe('fault')
        expect(subsystemTone('configured')).toBe('idle')
        expect(subsystemStateLabel('configured')).toBe('Configured')
    })
})
