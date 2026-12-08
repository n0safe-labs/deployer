import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    StatusCheckProbe,
    probeUrlAllowed,
    type StatusCheckProbeRequest,
} from './status-check-probe.service'

const certificate = {
    issuer: 'Example CA',
    notAfter: new Date('2027-01-01T00:00:00.000Z'),
}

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
        const probe = new StatusCheckProbe.live(request)
        const result = await Effect.runPromise(
            probe.probe({ url: 'https://app.example.com/' })
        )
        expect(result).toEqual(ok)
        expect(request).toHaveBeenCalledWith(
            expect.objectContaining({ method: 'HEAD' })
        )
    })

    it('retries with GET only when the server refuses HEAD', async () => {
        const request = fakeRequest([
            { ...ok, statusCode: 405 },
            { ...ok, statusCode: 200, latencyMs: 25 },
        ])
        const probe = new StatusCheckProbe.live(request)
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
        const probe = new StatusCheckProbe.live(request)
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
        const probe = new StatusCheckProbe.live(request)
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
