import { NextRequest, NextResponse } from 'next/server'
import { describe, expect, it, vi } from 'vitest'

import {
    createWithHealthCheck,
    decideHealthGate,
    type HealthProbeFn,
    type HealthProbeResult,
} from './WithHealthCheck'

describe('decideHealthGate', () => {
    it('redirects only on a well-formed unreachable probe (protected paths)', () => {
        const p = '/settings'
        expect(
            decideHealthGate({
                pathname: p,
                probe: { kind: 'ok', state: 'unreachable' },
            })
        ).toBe('unavailable')
        expect(
            decideHealthGate({
                pathname: p,
                probe: { kind: 'ok', state: 'degraded' },
            })
        ).toBe('allow')
        expect(
            decideHealthGate({
                pathname: p,
                probe: { kind: 'ok', state: 'healthy' },
            })
        ).toBe('allow')
        expect(
            decideHealthGate({ pathname: p, probe: { kind: 'error' } })
        ).toBe('allow')
        expect(decideHealthGate({ pathname: p, probe: null })).toBe('allow')
    })

    it('allows public paths even on an unreachable probe', () => {
        for (const p of [
            '/signin',
            '/unavailable',
            '/health',
            '/api/x',
            '/status/acme',
        ]) {
            expect(
                decideHealthGate({
                    pathname: p,
                    probe: { kind: 'ok', state: 'unreachable' },
                }),
                p
            ).toBe('allow')
        }
    })
})

describe('WithHealthCheck handler', () => {
    const terminal = (): Promise<NextResponse> =>
        Promise.resolve(NextResponse.next())

    function countingProbe(result: HealthProbeResult): {
        probe: HealthProbeFn
        calls: () => number
    } {
        const fn = vi.fn((): Promise<HealthProbeResult> =>
            Promise.resolve(result)
        )
        return { probe: fn, calls: () => fn.mock.calls.length }
    }

    it('redirects protected paths to /unavailable when unreachable', async () => {
        const { probe } = countingProbe({
            kind: 'ok',
            state: 'unreachable',
        })
        const handler = createWithHealthCheck({ probe })(terminal)
        const res = await handler(new NextRequest('http://localhost/settings'))
        expect(res.status).toBe(307)
        expect(new URL(res.headers.get('location') ?? '').pathname).toBe(
            '/unavailable'
        )
    })

    it('allows degraded, healthy and error probes through', async () => {
        for (const result of [
            { kind: 'ok', state: 'degraded' },
            { kind: 'ok', state: 'healthy' },
            { kind: 'error' },
        ] as HealthProbeResult[]) {
            const { probe } = countingProbe(result)
            const handler = createWithHealthCheck({ probe })(terminal)
            const res = await handler(
                new NextRequest('http://localhost/settings')
            )
            expect(res.status, JSON.stringify(result)).toBe(200)
        }
    })

    it('a throwing probe fails open', async () => {
        const probe: HealthProbeFn = () =>
            Promise.reject(new Error('probe exploded'))
        const handler = createWithHealthCheck({ probe })(terminal)
        const res = await handler(new NextRequest('http://localhost/settings'))
        expect(res.status).toBe(200)
    })

    it('public paths skip the probe entirely (probe never called)', async () => {
        const { probe, calls } = countingProbe({
            kind: 'ok',
            state: 'unreachable',
        })
        const handler = createWithHealthCheck({ probe })(terminal)
        for (const p of [
            '/signin',
            '/unavailable',
            '/health',
            '/api/auth/get-session',
            '/status/acme',
            '/favicon.ico',
        ]) {
            const res = await handler(new NextRequest(`http://localhost${p}`))
            expect(res.status, p).toBe(200)
        }
        expect(calls()).toBe(0)
    })

    it('protected paths probe exactly once', async () => {
        const { probe, calls } = countingProbe({
            kind: 'ok',
            state: 'healthy',
        })
        const handler = createWithHealthCheck({ probe })(terminal)
        await handler(new NextRequest('http://localhost/fleet'))
        expect(calls()).toBe(1)
    })
})
