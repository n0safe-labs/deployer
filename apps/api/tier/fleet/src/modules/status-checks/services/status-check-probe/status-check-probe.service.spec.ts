import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import {
    StatusCheckProbe,
    probeRequestOptions,
    probeUrlAllowed,
    type StatusCheckProbeRequest,
} from './status-check-probe.service'

const certificate = {
    issuer: 'Example CA',
    notAfter: new Date('2027-01-01T00:00:00.000Z'),
}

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

function fakeRequest(
    responses: Awaited<ReturnType<StatusCheckProbeRequest>>[]
) {
    const request = vi.fn<StatusCheckProbeRequest>()
    for (const response of responses) request.mockResolvedValueOnce(response)
    return request
}

const ok = {
    outcome: 'up' as const,
    latencyMs: 18,
    statusCode: 200,
    error: null,
    certificate,
}

describe('StatusCheckProbe', () => {
    it('classifies a HEAD response and reads the certificate', async () => {
        const request = fakeRequest([ok])
        const probe = new StatusCheckProbe.live(request, undefined, PUBLIC)
        const result = await Effect.runPromise(
            probe.probe({ url: 'https://app.example.com/' })
        )
        expect(result).toEqual(ok)
        expect(request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'HEAD',
                addresses: [{ address: '93.184.216.34', family: 4 }],
            })
        )
    })

    it('retries with GET only when the server refuses HEAD', async () => {
        const request = fakeRequest([
            { ...ok, statusCode: 405 },
            { ...ok, statusCode: 200, latencyMs: 25 },
        ])
        const probe = new StatusCheckProbe.live(request, undefined, PUBLIC)
        const result = await Effect.runPromise(
            probe.probe({ url: 'https://app.example.com/' })
        )
        expect(result.statusCode).toBe(200)
        expect(request.mock.calls.map((call) => call[0].method)).toEqual([
            'HEAD',
            'GET',
        ])
    })

    it('does not retry a real 404 or 500 answer', async () => {
        const request = fakeRequest([
            { ...ok, outcome: 'down', statusCode: 404 },
        ])
        const probe = new StatusCheckProbe.live(request, undefined, PUBLIC)
        const result = await Effect.runPromise(
            probe.probe({ url: 'https://app.example.com/' })
        )
        expect(result.outcome).toBe('down')
        expect(request).toHaveBeenCalledTimes(1)
    })

    it('refuses a target that is not a public HTTPS host, without opening a socket', async () => {
        for (const url of [
            'http://app.example.com/',
            'https://127.0.0.1/',
            'https://localhost/',
            'https://169.254.169.254/latest/meta-data',
            'https://app.example.com:8443/',
            'https://user:pass@app.example.com/',
            'https://app.example.com/?target=169.254.169.254',
        ]) {
            expect(probeUrlAllowed(new URL(url)), url).toBe(false)
        }
        const request = fakeRequest([ok])
        const probe = new StatusCheckProbe.live(request, undefined, PUBLIC)
        const result = await Effect.runPromise(
            probe.probe({ url: 'https://169.254.169.254/latest/meta-data' })
        )
        expect(result.outcome).toBe('down')
        expect(result.statusCode).toBeNull()
        expect(request).not.toHaveBeenCalled()
    })

    it('accepts a normal published target', () => {
        expect(probeUrlAllowed(new URL('https://app.example.com/'))).toBe(true)
        expect(probeUrlAllowed(new URL('https://app.example.com/api/v1'))).toBe(
            true
        )
    })
})

describe('StatusCheckProbe target resolution', () => {
    it.each([
        ['loopback', '127.0.0.1'],
        ['RFC1918', '10.42.0.7'],
        ['CGNAT', '100.64.0.1'],
        ['link-local metadata', '169.254.169.254'],
        ['IPv6 ULA', 'fd00::1'],
        ['IPv6 link-local', 'fe80::1'],
    ])('refuses a public name that resolves to %s', async (_label, address) => {
        const request = fakeRequest([ok])
        const probe = new StatusCheckProbe.live(
            request,
            undefined,
            resolvesTo(address)
        )
        const result = await Effect.runPromise(
            probe.probe({ url: 'https://app.example.com/' })
        )

        expect(result.outcome).toBe('down')
        expect(result.statusCode).toBeNull()
        expect(result.error).toMatch(/non-public/)
        expect(request).not.toHaveBeenCalled()
    })

    it('refuses a mixed A/AAAA answer set rather than racing the private one', async () => {
        const request = fakeRequest([ok])
        const probe = new StatusCheckProbe.live(
            request,
            undefined,
            resolvesTo('93.184.216.34', 'fd00::1')
        )
        const result = await Effect.runPromise(
            probe.probe({ url: 'https://app.example.com/' })
        )

        expect(result.outcome).toBe('down')
        expect(request).not.toHaveBeenCalled()
    })

    it('re-resolves before every probe, so a changed answer is refused', async () => {
        const request = fakeRequest([ok])
        const resolve: NonNullable<TargetGuardOptions['resolve']> = vi
            .fn()
            .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }])
            .mockResolvedValueOnce([{ address: '192.168.1.20', family: 4 }])
        const probe = new StatusCheckProbe.live(request, undefined, resolve)

        const first = await Effect.runPromise(
            probe.probe({ url: 'https://app.example.com/' })
        )
        const second = await Effect.runPromise(
            probe.probe({ url: 'https://app.example.com/' })
        )

        expect(first.outcome).toBe('up')
        expect(second.outcome).toBe('down')
        expect(resolve).toHaveBeenCalledTimes(2)
        expect(request).toHaveBeenCalledTimes(1)
    })

    it('pins the validated address in the socket lookup', () => {
        const options = probeRequestOptions({
            url: new URL('https://app.example.com/'),
            method: 'HEAD',
            timeoutMs: 1_000,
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

        // A hostile resolver that now answers private is irrelevant: the lookup can
        // only hand back the guard-approved addresses.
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
