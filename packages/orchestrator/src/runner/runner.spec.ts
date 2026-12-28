import { describe, expect, it } from 'vitest'

import { SERVICES } from '../resources'
import {
    allHealthy,
    nextPhaseFromHealth,
    PROBED_SERVICES,
    probeServices,
    serviceHealthUrl,
    type HealthSignal,
    type ServiceHealth,
} from './runner'

import type { FetchLike } from '../client/client'

function health(overrides: Partial<ServiceHealth> = {}): ServiceHealth {
    return {
        health: true,
        identity: true,
        project: true,
        fleet: true,
        runtime: true,
        jobs: true,
        agent: true,
        ...overrides,
    }
}

function signal(
    phase: HealthSignal['phase'],
    healthy: ServiceHealth
): HealthSignal {
    return { phase, healthy }
}

describe('serviceHealthUrl', () => {
    it('dials the catalog address and the readiness path', () => {
        expect(serviceHealthUrl('project')).toBe(
            'http://svc-project:3103/health/ready'
        )
    })

    it('probes exactly the services the gate releases in ready', () => {
        expect([...PROBED_SERVICES]).toEqual([...SERVICES])
    })
})

describe('nextPhaseFromHealth', () => {
    it('advances ready to running once every service is healthy', () => {
        expect(nextPhaseFromHealth(signal('ready', health()))).toBe('running')
    })

    it('stays in ready while one service is not healthy', () => {
        expect(
            nextPhaseFromHealth(signal('ready', health({ fleet: false })))
        ).toBe('ready')
    })

    it('never auto-advances launching on service health', () => {
        expect(nextPhaseFromHealth(signal('launching', health()))).toBe(
            'launching'
        )
    })

    it('leaves every other phase unchanged, healthy or not', () => {
        for (const phase of [
            'inactive',
            'collecting',
            'clustering',
            'running',
            'recovering',
            'failed',
        ] as const) {
            expect(nextPhaseFromHealth(signal(phase, health()))).toBe(phase)
            expect(
                nextPhaseFromHealth(signal(phase, health({ health: false })))
            ).toBe(phase)
        }
    })

    it('treats a partially known map as not healthy', () => {
        const partial = { health: true } as ServiceHealth
        expect(allHealthy(partial)).toBe(false)
    })
})

describe('probeServices', () => {
    const urlOf = (input: string | URL | Request): string =>
        typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url

    it('reports one boolean per service from its status code', async () => {
        const requested: string[] = []
        const fetchImpl: FetchLike = (input) => {
            const url = urlOf(input)
            requested.push(url)
            return Promise.resolve(
                new Response(null, {
                    status: url.includes('svc-runtime') ? 503 : 200,
                })
            )
        }

        const healthy = await probeServices(fetchImpl)

        expect(requested.sort()).toEqual(
            [
                'http://svc-fleet:3104/health/ready',
                'http://svc-health:3101/health/ready',
                'http://svc-identity:3102/health/ready',
                'http://svc-project:3103/health/ready',
                'http://svc-runtime:3105/health/ready',
                'http://svc-jobs:3107/health/ready',
                'http://svc-agent:3114/health/ready',
            ].sort()
        )
        expect(healthy).toEqual({
            health: true,
            identity: true,
            project: true,
            fleet: true,
            runtime: false,
            jobs: true,
            agent: true,
        })
    })

    it('turns an unreachable service into false, not a rejected probe', async () => {
        const fetchImpl: FetchLike = () =>
            Promise.reject(new Error('ENOTFOUND'))

        await expect(probeServices(fetchImpl)).resolves.toEqual({
            health: false,
            identity: false,
            project: false,
            fleet: false,
            runtime: false,
            jobs: false,
            agent: false,
        })
    })

    it('bounds every probe with a timeout signal', async () => {
        const signals: (AbortSignal | undefined)[] = []
        const fetchImpl: FetchLike = (_input, init) => {
            signals.push(init?.signal ?? undefined)
            return Promise.resolve(new Response(null, { status: 200 }))
        }

        await probeServices(fetchImpl)

        expect(signals).toHaveLength(7)
        for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal)
    })

    it('reports per-service probe outcomes and failure reasons to onProbe', async () => {
        const events: {
            service: string
            ok: boolean
            error?: string
        }[] = []
        const fetchImpl: FetchLike = (input) => {
            const url = urlOf(input)
            if (url.includes('svc-runtime')) {
                return Promise.reject(new Error('ECONNREFUSED'))
            }
            return Promise.resolve(
                new Response(null, {
                    status: url.includes('svc-fleet') ? 503 : 200,
                })
            )
        }

        await probeServices(fetchImpl, 2_000, (event) => {
            events.push(event)
        })

        expect(events).toHaveLength(7)
        expect(
            events.find((event) => event.service === 'runtime')
        ).toMatchObject({ ok: false, error: 'ECONNREFUSED' })
        expect(events.find((event) => event.service === 'fleet')).toEqual({
            service: 'fleet',
            ok: false,
            status: 503,
            error: 'HTTP 503',
        })
        expect(events.find((event) => event.service === 'health')).toEqual({
            service: 'health',
            ok: true,
        })
    })
})
