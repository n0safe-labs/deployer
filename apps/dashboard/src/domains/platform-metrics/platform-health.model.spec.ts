import { describe, expect, it } from 'vitest'

import type { ArtifactRef, PlatformHealthView } from '@deployer/bff-contracts'

import {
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

function row(overrides: Partial<PlatformHealthView['services'][number]>) {
    return {
        name: 'bff',
        healthy: true,
        url: 'http://bff:3000/health/ready',
        latencyMs: 12,
        ...overrides,
    }
}

describe('the platform verdict', () => {
    it('keeps the three states distinct and never collapses degraded into unreachable', () => {
        expect(platformVerdict(view()).word).toBe('Healthy')
        expect(platformVerdict(view({ state: 'degraded' })).tone).toBe('motion')
        expect(platformVerdict(view({ state: 'unreachable' })).tone).toBe(
            'fault'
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

    it('turns a missing ingress, engine or artifact list into unknown, never healthy', () => {
        const subsystems = platformSubsystems(
            view({ ingress: null, engine: null, artifacts: [] })
        )
        const byKey = new Map(subsystems.map((item) => [item.key, item]))
        expect(byKey.get('ingress')?.state).toBe('unknown')
        expect(byKey.get('engine')?.state).toBe('unknown')
        expect(byKey.get('artifacts')?.state).toBe('unknown')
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
        const byKey = new Map(subsystems.map((item) => [item.key, item]))
        expect(byKey.get('engine')?.state).toBe('degraded')
        expect(byKey.get('artifacts')?.state).toBe('degraded')
        expect(byKey.get('artifacts')?.detail).toContain('api')
    })

    it('counts every state so the header and the rows cannot disagree', () => {
        const counts = subsystemCounts(platformSubsystems(view()))
        expect(counts).toEqual({
            healthy: 4,
            degraded: 0,
            unreachable: 0,
            unknown: 0,
        })
    })

    it('maps a state to the one status vocabulary the design system owns', () => {
        expect(subsystemTone('healthy')).toBe('live')
        expect(subsystemTone('degraded')).toBe('motion')
        expect(subsystemTone('unreachable')).toBe('fault')
        expect(subsystemTone('unknown')).toBe('idle')
        expect(subsystemStateLabel('unknown')).toBe('Unknown')
    })
})
