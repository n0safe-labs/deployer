import process from 'node:process'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { GET } from './route'

describe('dashboard /health route', () => {
    const originalApiUrl = process.env.API_URL
    const originalFetch = globalThis.fetch

    afterEach(() => {
        if (originalApiUrl === undefined) delete process.env.API_URL
        else process.env.API_URL = originalApiUrl
        globalThis.fetch = originalFetch
        vi.restoreAllMocks()
    })

    it('probes /health/status and forwards only the public fields', async () => {
        process.env.API_URL = 'http://api.test/'
        const fetchMock = vi.fn(() =>
            Promise.resolve(
                Response.json({
                    status: 'degraded',
                    version: '1.2.3',
                    commit: 'abc1234',
                    checkedAt: '2026-10-09T00:00:00.000Z',
                    // Operator-only roll-up fields must never be forwarded.
                    services: [{ name: 'svc-health', url: 'http://internal' }],
                    ingress: { public: { url: 'https://api.example.com' } },
                    engine: { docker: '27.0.0' },
                    artifacts: [{ name: 'bff' }],
                })
            )
        )
        globalThis.fetch = fetchMock as unknown as typeof fetch

        const response = await GET()
        const body = (await response.json()) as Record<string, unknown>

        expect(fetchMock).toHaveBeenCalledWith(
            'http://api.test/health/status',
            expect.objectContaining({ cache: 'no-store' })
        )
        expect(Object.keys(body).sort()).toEqual([
            'api',
            'checkedAt',
            'commit',
            'ok',
            'status',
            'version',
        ])
        expect(body).toEqual({
            ok: true,
            api: 'up',
            status: 'degraded',
            version: '1.2.3',
            commit: 'abc1234',
            checkedAt: '2026-10-09T00:00:00.000Z',
        })
        for (const forbidden of [
            'services',
            'ingress',
            'engine',
            'artifacts',
        ]) {
            expect(body).not.toHaveProperty(forbidden)
        }
    })

    it('stays ok:true with null public fields when the API is unreachable', async () => {
        process.env.API_URL = 'http://api.test'
        globalThis.fetch = vi.fn(() =>
            Promise.reject(new Error('ECONNREFUSED'))
        ) as unknown as typeof fetch

        const response = await GET()
        const body = (await response.json()) as Record<string, unknown>

        expect(response.status).toBe(200)
        expect(body.ok).toBe(true)
        expect(body.api).toBe('down')
        expect(body.status).toBeNull()
        expect(body.version).toBeNull()
        expect(body.commit).toBeNull()
        expect(typeof body.checkedAt).toBe('string')
    })

    it('reports api unknown when API_URL is not configured', async () => {
        delete process.env.API_URL

        const body = (await (await GET()).json()) as Record<string, unknown>

        expect(body).toMatchObject({
            ok: true,
            api: 'unknown',
            status: null,
            version: null,
            commit: null,
        })
    })
})
