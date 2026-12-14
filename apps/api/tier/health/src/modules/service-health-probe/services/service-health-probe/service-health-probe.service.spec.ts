import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import {
    ServiceHealthProbe,
    probeRequestOptions,
    probeUrlAllowed,
    type ServiceHealthProbeRawResponse,
    type ServiceHealthProbeRequest,
} from './service-health-probe.service'

const resolvesTo =
    (...addresses: string[]): TargetGuardOptions['resolve'] =>
    () =>
        Promise.resolve(
            addresses.map((address) => ({
                address,
                family: address.includes(':') ? 6 : 4,
            }))
        )

const PUBLIC = resolvesTo('93.184.216.34')

const raw = (
    over: Partial<ServiceHealthProbeRawResponse> = {}
): ServiceHealthProbeRawResponse => ({
    statusCode: 200,
    latencyMs: 24,
    body: null,
    error: null,
    ...over,
})

function fakeRequest(responses: ServiceHealthProbeRawResponse[]) {
    const request = vi.fn<ServiceHealthProbeRequest>()
    for (const response of responses) request.mockResolvedValueOnce(response)
    return request
}

function probeWith(
    request: ServiceHealthProbeRequest,
    resolve: TargetGuardOptions['resolve'] = PUBLIC
) {
    return new ServiceHealthProbe.live(request, resolve)
}

describe('ServiceHealthProbe verdicts', () => {
    it('accepts a 2xx by default and a declared expected status', async () => {
        const request = fakeRequest([raw({ statusCode: 204 })])
        const probe = probeWith(request)

        const implicit = await Effect.runPromise(
            probe.probe({
                url: 'https://app.example.com/health',
                method: 'GET',
                timeoutMs: 5_000,
                expectedStatus: null,
                expectedText: null,
            })
        )
        expect(implicit.healthy).toBe(true)
        expect(implicit.statusCode).toBe(204)
        expect(implicit.latencyMs).toBe(24)

        const explicit = fakeRequest([raw({ statusCode: 201 })])
        const declared = await Effect.runPromise(
            probeWith(explicit).probe({
                url: 'https://app.example.com/health',
                method: 'GET',
                timeoutMs: 5_000,
                expectedStatus: 201,
                expectedText: null,
            })
        )
        expect(declared.healthy).toBe(true)
        expect(declared.message).toBe('expected 201, got 201')
    })

    it('fails a wrong status with a safe category, not the response body', async () => {
        const request = fakeRequest([
            raw({
                statusCode: 503,
                body: 'SECRET_MARKER upstream at 10.0.0.5',
            }),
        ])
        const result = await Effect.runPromise(
            probeWith(request).probe({
                url: 'https://app.example.com/health',
                method: 'GET',
                timeoutMs: 5_000,
                expectedStatus: 200,
                expectedText: null,
            })
        )
        expect(result.healthy).toBe(false)
        expect(result.statusCode).toBe(503)
        expect(result.message).toBe('expected 200, got 503')
        expect(result.message).not.toContain('SECRET_MARKER')
        expect(result.message).not.toContain('10.0.0.5')
        expect(JSON.stringify(result)).not.toContain('SECRET_MARKER')
    })

    it('fails a non-2xx when no expected status is declared', async () => {
        const result = await Effect.runPromise(
            probeWith(fakeRequest([raw({ statusCode: 302 })])).probe({
                url: 'https://app.example.com/health',
                method: 'GET',
                timeoutMs: 5_000,
                expectedStatus: null,
                expectedText: null,
            })
        )
        expect(result.healthy).toBe(false)
        expect(result.message).toBe('expected 2xx, got 302')
    })

    it('checks the expected text without ever surfacing the body', async () => {
        const found = await Effect.runPromise(
            probeWith(
                fakeRequest([raw({ body: '{"status":"ok","token":"SECRET"}' })])
            ).probe({
                url: 'https://app.example.com/health',
                method: 'GET',
                timeoutMs: 5_000,
                expectedStatus: null,
                expectedText: '"status":"ok"',
            })
        )
        expect(found.healthy).toBe(true)

        const missing = await Effect.runPromise(
            probeWith(
                fakeRequest([raw({ body: '{"token":"SECRET_MARKER"}' })])
            ).probe({
                url: 'https://app.example.com/health',
                method: 'GET',
                timeoutMs: 5_000,
                expectedStatus: null,
                expectedText: 'ready',
            })
        )
        expect(missing.healthy).toBe(false)
        expect(missing.message).toBe('expected text not found')
        expect(JSON.stringify(missing)).not.toContain('SECRET_MARKER')
    })

    it('classifies transport failures as safe categories', async () => {
        const timeout = await Effect.runPromise(
            probeWith(
                fakeRequest([
                    raw({ statusCode: null, error: 'timeout' }),
                    raw({ statusCode: null, error: 'timeout' }),
                    raw({ statusCode: null, error: 'timeout' }),
                ])
            ).probe({
                url: 'https://app.example.com/health',
                method: 'GET',
                timeoutMs: 5_000,
                expectedStatus: null,
                expectedText: null,
            })
        )
        expect(timeout.healthy).toBe(false)
        expect(timeout.statusCode).toBeNull()
        expect(timeout.message).toBe('timeout')

        const refused = await Effect.runPromise(
            probeWith(
                fakeRequest([
                    raw({ statusCode: null, error: 'connection refused' }),
                    raw({ statusCode: null, error: 'connection refused' }),
                    raw({ statusCode: null, error: 'connection refused' }),
                ])
            ).probe({
                url: 'https://app.example.com/health',
                method: 'GET',
                timeoutMs: 5_000,
                expectedStatus: null,
                expectedText: null,
            })
        )
        expect(refused.message).toBe('connection refused')
    })
})

describe('ServiceHealthProbe request shape', () => {
    it('passes GET, HEAD and POST through with the pinned addresses', async () => {
        for (const method of ['GET', 'HEAD', 'POST'] as const) {
            const request = fakeRequest([raw()])
            await Effect.runPromise(
                probeWith(request).probe({
                    url: 'https://app.example.com/health',
                    method,
                    timeoutMs: 1_000,
                    expectedStatus: null,
                    expectedText: null,
                })
            )
            expect(request).toHaveBeenCalledWith(
                expect.objectContaining({
                    method,
                    addresses: [{ address: '93.184.216.34', family: 4 }],
                })
            )
        }
    })

    it('retries a transport failure at most twice, re-resolving each time', async () => {
        const request = fakeRequest([
            raw({ statusCode: null, error: 'connection refused' }),
            raw({ statusCode: null, error: 'timeout', latencyMs: 10 }),
            raw({ statusCode: 200, latencyMs: 5 }),
        ])
        const resolve = vi.fn((_host: string) =>
            Promise.resolve([{ address: '93.184.216.34', family: 4 }])
        )
        const result = await Effect.runPromise(
            probeWith(request, resolve).probe({
                url: 'https://app.example.com/health',
                method: 'GET',
                timeoutMs: 5_000,
                expectedStatus: null,
                expectedText: null,
            })
        )
        expect(result.healthy).toBe(true)
        expect(request).toHaveBeenCalledTimes(3)
        expect(resolve).toHaveBeenCalledTimes(3)
        expect(result.latencyMs).toBe(24 + 10 + 5)
    })

    it('does not retry a wrong status, which is the route’s real answer', async () => {
        const request = fakeRequest([raw({ statusCode: 500 })])
        const result = await Effect.runPromise(
            probeWith(request).probe({
                url: 'https://app.example.com/health',
                method: 'GET',
                timeoutMs: 5_000,
                expectedStatus: 200,
                expectedText: null,
            })
        )
        expect(result.healthy).toBe(false)
        expect(request).toHaveBeenCalledTimes(1)
    })

    it('pins the validated address in the socket lookup', () => {
        const options = probeRequestOptions({
            url: new URL('https://app.example.com/health'),
            method: 'GET',
            timeoutMs: 1_000,
            expectedText: null,
            addresses: [
                { address: '93.184.216.34', family: 4 },
                { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
            ],
        })

        const answer = (
            hostname: string,
            lookup: { family?: number; all?: boolean }
        ): unknown =>
            new Promise((resolve, reject) => {
                options.lookup?.(hostname, lookup, (error, value) => {
                    if (error !== null) reject(error)
                    else resolve(value)
                })
            })

        return expect(
            answer('app.example.com', { all: true })
        ).resolves.toEqual([
            { address: '93.184.216.34', family: 4 },
            {
                address: '2606:2800:220:1:248:1893:25c8:1946',
                family: 6,
            },
        ])
    })
})

describe('ServiceHealthProbe SSRF guard', () => {
    it('refuses loopback, private and metadata answers before opening a socket', async () => {
        for (const address of [
            '127.0.0.1',
            '10.42.0.7',
            '192.168.1.20',
            '169.254.169.254',
            'fd00::1',
        ]) {
            const request = fakeRequest([raw()])
            const result = await Effect.runPromise(
                probeWith(request, resolvesTo(address)).probe({
                    url: 'https://app.example.com/health',
                    method: 'GET',
                    timeoutMs: 5_000,
                    expectedStatus: null,
                    expectedText: null,
                })
            )
            expect(result.healthy, address).toBe(false)
            expect(result.statusCode).toBeNull()
            expect(result.message).toMatch(/^target refused:/)
            expect(request).not.toHaveBeenCalled()
        }
    })

    it('refuses a non-public URL before resolving it', async () => {
        const request = fakeRequest([raw()])
        const resolve = vi.fn((_host: string) =>
            Promise.resolve([{ address: '93.184.216.34', family: 4 }])
        )
        const result = await Effect.runPromise(
            probeWith(request, resolve).probe({
                url: 'https://169.254.169.254/latest/meta-data',
                method: 'GET',
                timeoutMs: 5_000,
                expectedStatus: null,
                expectedText: null,
            })
        )
        expect(result.message).toMatch(/^target refused:/)
        expect(resolve).not.toHaveBeenCalled()
        expect(request).not.toHaveBeenCalled()
    })

    it('accepts only HTTP(S) public hosts with no credentials or query', () => {
        expect(probeUrlAllowed(new URL('https://app.example.com/health'))).toBe(
            true
        )
        expect(probeUrlAllowed(new URL('http://app.example.com/health'))).toBe(
            true
        )
        for (const url of [
            'ftp://app.example.com/health',
            'https://127.0.0.1/health',
            'https://localhost/health',
            'https://user:pass@app.example.com/health',
            'https://app.example.com/health?next=https://metadata',
            'https://app.example.com/health#fragment',
            'https://app.example.com/%2Fadmin',
        ]) {
            expect(probeUrlAllowed(new URL(url)), url).toBe(false)
        }
    })
})
