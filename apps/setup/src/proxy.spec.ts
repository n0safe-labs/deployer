import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

import { proxy } from './proxy'
import { SETUP_CLAIM_COOKIE } from './lib/server/claim/claim'
import type { ClaimRuntime } from './lib/server/claim/claim-runtime'

const TOKEN = 'test-claim-token-0123456789'
const RUNTIME_KEY = Symbol.for('deployer.setup.claim-runtime')

function installRuntime(overrides: Partial<ClaimRuntime> = {}): ClaimRuntime {
    const runtime: ClaimRuntime = {
        token: TOKEN,
        generated: false,
        expiresAt: Date.now() + 60_000,
        state: { completed: false, exchanged: false },
        ...overrides,
    }
    ;(globalThis as Record<symbol, unknown>)[RUNTIME_KEY] = runtime
    return runtime
}

afterEach(() => {
    delete (globalThis as Record<symbol, unknown>)[RUNTIME_KEY]
    vi.restoreAllMocks()
})

describe('proxy claim lifecycle logs', () => {
    it('logs a successful exchange with path/status and no token', () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        installRuntime()

        const response = proxy(
            new NextRequest(`http://setup.deployer.localhost/?claim=${TOKEN}`)
        )

        expect(response.status).toBe(302)
        expect(warn).not.toHaveBeenCalled()
        expect(info).toHaveBeenCalledTimes(1)
        const line = String(info.mock.calls[0]?.[0])
        expect(line).toContain('[setup] claim exchanged')
        expect(line).toContain('path=/')
        expect(line).toContain('status=302')
        expect(line).not.toContain(TOKEN)
        expect(line).not.toContain('claim=')
    })

    it('logs expired, completed, reused, invalid and missing refusals without the token', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})

        const cases: Array<{
            runtime?: Partial<ClaimRuntime>
            url: string
            reason: string
            status: number
            path: string
            forbidden?: string
        }> = [
            {
                runtime: { expiresAt: Date.now() - 1 },
                url: `http://setup.deployer.localhost/?claim=${TOKEN}`,
                reason: 'expired',
                status: 410,
                path: '/',
            },
            {
                runtime: {
                    state: { completed: true, exchanged: false },
                },
                url: `http://setup.deployer.localhost/?claim=${TOKEN}`,
                reason: 'completed',
                status: 410,
                path: '/',
            },
            {
                runtime: { state: { completed: false, exchanged: true } },
                url: `http://setup.deployer.localhost/?claim=${TOKEN}`,
                reason: 'reused',
                status: 410,
                path: '/',
            },
            {
                url: 'http://setup.deployer.localhost/?claim=wrong-token-000000',
                reason: 'invalid_token',
                status: 401,
                path: '/',
                forbidden: 'wrong-token-000000',
            },
            {
                url: 'http://setup.deployer.localhost/setup/trigger',
                reason: 'missing_claim',
                status: 401,
                path: '/setup/trigger',
            },
        ]

        for (const entry of cases) {
            delete (globalThis as Record<symbol, unknown>)[RUNTIME_KEY]
            installRuntime(entry.runtime)
            warn.mockClear()
            info.mockClear()

            const response = proxy(new NextRequest(entry.url))
            expect(response.status, entry.reason).toBe(entry.status)
            expect(info).not.toHaveBeenCalled()
            expect(warn).toHaveBeenCalledTimes(1)
            const line = String(warn.mock.calls[0]?.[0])
            expect(line).toContain('[setup] claim refused')
            expect(line).toContain(`reason=${entry.reason}`)
            expect(line).toContain(`status=${String(entry.status)}`)
            expect(line).toContain(`path=${entry.path}`)
            expect(line).not.toContain(TOKEN)
            expect(line).not.toContain('claim=')
            if (entry.forbidden !== undefined) {
                expect(line).not.toContain(entry.forbidden)
            }
        }
    })

    it('does not log anonymous pass-through requests', () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        installRuntime()

        const response = proxy(
            new NextRequest('http://setup.deployer.localhost/setup/state')
        )

        expect(response.status).toBe(200)
        expect(info).not.toHaveBeenCalled()
        expect(warn).not.toHaveBeenCalled()
    })

    it('allows a presented claim cookie without logging', () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        installRuntime()

        const response = proxy(
            new NextRequest('http://setup.deployer.localhost/setup/trigger', {
                headers: { cookie: `${SETUP_CLAIM_COOKIE}=${TOKEN}` },
            })
        )

        expect(response.status).toBe(200)
        expect(info).not.toHaveBeenCalled()
        expect(warn).not.toHaveBeenCalled()
    })
})
