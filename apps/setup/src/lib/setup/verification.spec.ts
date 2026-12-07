import { describe, expect, it } from 'vitest'

import type { SetupVerificationTarget } from '@deployer/contracts-entities'

import {
    buildVerificationTasks,
    isVerified,
    judgeTarget,
    probeFromBrowser,
    verificationFailed,
} from './verification'

const target = (
    over: Partial<SetupVerificationTarget> = {}
): SetupVerificationTarget => ({
    id: 'api',
    expected: true,
    host: 'api.deployer.localhost',
    probeUrl: 'http://api.deployer.localhost/health',
    routed: { ok: true, status: 200, detail: 'HTTP 200' },
    ...over,
})

describe('judgeTarget', () => {
    it('waits while the platform has not been asked, and says so when it cannot be', () => {
        expect(
            judgeTarget('The API', {
                target: null,
                browser: null,
                serverUnavailable: false,
            }).state
        ).toBe('pending')
        expect(
            judgeTarget('The API', {
                target: null,
                browser: null,
                serverUnavailable: true,
            }).state
        ).toBe('checking')
    })

    it('skips a target the install does not include', () => {
        expect(
            judgeTarget('The dashboard', {
                target: target({ id: 'web', expected: false }),
                browser: null,
                serverUnavailable: false,
            }).state
        ).toBe('skipped')
    })

    it('fails until the ingress routes the host', () => {
        expect(
            judgeTarget('The API', {
                target: target({
                    routed: { ok: false, status: 404, detail: 'no route' },
                }),
                browser: null,
                serverUnavailable: false,
            }).state
        ).toBe('failing')
    })

    it('needs the browser too, once the ingress routes', () => {
        expect(
            judgeTarget('The API', {
                target: target(),
                browser: null,
                serverUnavailable: false,
            }).state
        ).toBe('checking')
        expect(
            judgeTarget('The API', {
                target: target(),
                browser: { ok: true, detail: 'answered' },
                serverUnavailable: false,
            }).state
        ).toBe('ok')
        expect(
            judgeTarget('The API', {
                target: target(),
                browser: { ok: false, detail: 'dns' },
                serverUnavailable: false,
            }).state
        ).toBe('failing')
    })

    it('passes on the server half alone when there is nothing to probe', () => {
        expect(
            judgeTarget('The API', {
                target: target({ probeUrl: null }),
                browser: null,
                serverUnavailable: false,
            }).state
        ).toBe('ok')
    })
})

describe('buildVerificationTasks', () => {
    const base = { browserByTarget: {}, serverUnavailable: false }

    it('is pending until active', () => {
        const tasks = buildVerificationTasks({
            ...base,
            verification: null,
            active: false,
            expired: false,
        })
        expect(tasks.map((task) => task.status)).toEqual(['pending', 'pending'])
        expect(isVerified(tasks)).toBe(false)
    })

    it('treats a failing target as running until the deadline, then as an error', () => {
        const verification = {
            checkedAt: '2026-01-01T00:00:00.000Z',
            targets: [
                target({
                    routed: { ok: false, status: 404, detail: 'no route' },
                }),
                target({ id: 'web', expected: false }),
            ],
        }
        const waiting = buildVerificationTasks({
            ...base,
            verification,
            active: true,
            expired: false,
        })
        expect(waiting.map((task) => task.status)).toEqual(['running', 'done'])
        expect(verificationFailed(waiting)).toBe(false)

        const expired = buildVerificationTasks({
            ...base,
            verification,
            active: true,
            expired: true,
        })
        expect(expired[0]).toMatchObject({ status: 'error' })
        expect(verificationFailed(expired)).toBe(true)
    })

    it('passes when everything answers or is skipped', () => {
        const verification = {
            checkedAt: '2026-01-01T00:00:00.000Z',
            targets: [target(), target({ id: 'web', expected: false })],
        }
        const tasks = buildVerificationTasks({
            verification,
            browserByTarget: { api: { ok: true, detail: 'answered' } },
            serverUnavailable: false,
            active: true,
            expired: false,
        })
        expect(isVerified(tasks)).toBe(true)
    })
})

describe('probeFromBrowser', () => {
    it('reports an answer', async () => {
        const result = await probeFromBrowser('http://x', {
            fetchImpl: (() =>
                Promise.resolve(new Response(null))) as unknown as typeof fetch,
        })
        expect(result).toEqual({ ok: true, detail: 'answered' })
    })

    it('reports a network failure with its reason', async () => {
        const result = await probeFromBrowser('http://x', {
            fetchImpl: (() =>
                Promise.reject(
                    new TypeError('Failed to fetch')
                )) as unknown as typeof fetch,
        })
        expect(result.ok).toBe(false)
        expect(result.detail).toContain('Failed to fetch')
    })

    it('gives up after the timeout', async () => {
        const result = await probeFromBrowser('http://x', {
            timeoutMs: 10,
            fetchImpl: ((_url: unknown, init?: { signal?: AbortSignal }) =>
                new Promise((_resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => {
                        reject(new Error('aborted'))
                    })
                })) as unknown as typeof fetch,
        })
        expect(result.ok).toBe(false)
        expect(result.detail).toContain('no answer within')
    })
})
