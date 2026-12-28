import { describe, expect, it } from 'vitest'

import { GateTimeoutError, waitForGate } from './client'

const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })

describe('waitForGate', () => {
    it('returns as soon as the gate allows the service', async () => {
        const calls: string[] = []
        const decision = await waitForGate({
            baseUrl: 'http://orchestrator:3100',
            service: 'bff',
            fetchImpl: (input) => {
                calls.push(
                    input instanceof URL
                        ? input.href
                        : typeof input === 'string'
                          ? input
                          : input.url
                )
                return Promise.resolve(
                    json({ allowed: true, phase: 'running' })
                )
            },
        })

        expect(decision.phase).toBe('running')
        expect(calls[0]).toContain('/orchestrator/gate?service=bff')
    })

    it('keeps waiting while a later phase is not released', async () => {
        let attempt = 0
        const decision = await waitForGate({
            baseUrl: 'http://orchestrator:3100',
            service: 'bff',
            intervalMs: 1,
            timeoutMs: 500,
            fetchImpl: () => {
                attempt += 1
                return Promise.resolve(
                    attempt < 3
                        ? json({
                              allowed: false,
                              phase: 'ready',
                              reason: 'bff starts later',
                          })
                        : json({ allowed: true, phase: 'running' })
                )
            },
        })

        expect(decision.allowed).toBe(true)
        expect(attempt).toBe(3)
    })

    it('fails with the last reason instead of hanging', async () => {
        await expect(
            waitForGate({
                baseUrl: 'http://orchestrator:3100',
                service: 'bff',
                intervalMs: 1,
                timeoutMs: 10,
                fetchImpl: () =>
                    Promise.resolve(
                        json({
                            allowed: false,
                            phase: 'ready',
                            reason: 'waiting for services',
                        })
                    ),
            })
        ).rejects.toBeInstanceOf(GateTimeoutError)
    })

    it('stops immediately when the node is already configured', async () => {
        let attempt = 0
        const error = await waitForGate({
            baseUrl: 'http://orchestrator:3100',
            service: 'setup',
            intervalMs: 1,
            timeoutMs: 60_000,
            fetchImpl: () => {
                attempt += 1
                return Promise.resolve(
                    json({
                        allowed: false,
                        phase: 'ready',
                        code: 'already-configured',
                        reason: 'The platform is already configured',
                    })
                )
            },
        }).catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(GateTimeoutError)
        expect((error as GateTimeoutError).alreadyConfigured).toBe(true)
        expect(attempt).toBe(1)
    })

    it('backs off exponentially with a cap and preserves timeout semantics', async () => {
        let now = 0
        const delays: number[] = []
        const logs: {
            level: string
            message: string
            fields: Record<string, unknown>
        }[] = []
        const error = await waitForGate({
            baseUrl: 'http://orchestrator:3100',
            service: 'bff',
            intervalMs: 500,
            timeoutMs: 20_000,
            now: () => now,
            random: () => 0.5,
            sleepImpl: (ms) => {
                delays.push(ms)
                now += ms
                return Promise.resolve()
            },
            log: (level, message, fields) => {
                logs.push({ level, message, fields })
            },
            fetchImpl: () =>
                Promise.resolve(
                    json({
                        allowed: false,
                        phase: 'ready',
                        reason: 'waiting for services',
                    })
                ),
        }).catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(GateTimeoutError)
        expect(delays).toEqual([500, 1000, 2000, 4000, 5000, 5000])
        expect(logs.filter((entry) => entry.message === 'gate wait denied')).toHaveLength(1)
        expect(logs[0]?.message).toBe('gate wait started')
        const denial = logs.find(
            (entry) => entry.message === 'gate wait denied'
        )
        expect(denial?.fields).toMatchObject({
            service: 'bff',
            attempt: 1,
            reason: 'waiting for services',
            nextRetryMs: 500,
        })
        const timeout = logs.find(
            (entry) => entry.message === 'gate wait timed out'
        )
        expect(timeout).toMatchObject({
            level: 'warn',
            fields: {
                service: 'bff',
                attempts: 7,
                waitedMs: 17_500,
                phase: 'ready',
                reason: 'waiting for services',
            },
        })
    })

    it('warns once when the wait defers indefinitely', async () => {
        let now = 0
        let attempt = 0
        const logs: {
            level: string
            message: string
            fields: Record<string, unknown>
        }[] = []
        const decision = await waitForGate({
            baseUrl: 'http://orchestrator:3100',
            service: 'bff',
            intervalMs: 500,
            timeoutMs: 5_000,
            now: () => now,
            random: () => 0.5,
            sleepImpl: (ms) => {
                now += ms
                return Promise.resolve()
            },
            log: (level, message, fields) => {
                logs.push({ level, message, fields })
            },
            fetchImpl: () => {
                attempt += 1
                if (attempt <= 3) {
                    return Promise.resolve(
                        json({
                            allowed: false,
                            phase: 'collecting',
                            code: 'not-yet',
                            reason: 'operator has not submitted setup',
                        })
                    )
                }
                if (attempt === 4) {
                    return Promise.resolve(
                        json({
                            allowed: false,
                            phase: 'inactive',
                            code: 'unconfigured',
                            reason: 'The node is not configured',
                        })
                    )
                }
                return Promise.resolve(
                    json({ allowed: true, phase: 'running' })
                )
            },
        })

        expect(decision.allowed).toBe(true)
        const deferrals = logs.filter(
            (entry) => entry.message === 'gate wait deferring indefinitely'
        )
        expect(deferrals).toHaveLength(1)
        expect(deferrals[0]).toMatchObject({
            level: 'warn',
            fields: {
                service: 'bff',
                attempts: 1,
                phase: 'collecting',
                code: 'not-yet',
                reason: 'operator has not submitted setup',
            },
        })
    })

    it('logs probe failures at WARN on transition while rate-limiting repeats', async () => {
        let now = 0
        const logs: {
            level: string
            message: string
            fields: Record<string, unknown>
        }[] = []
        const error = await waitForGate({
            baseUrl: 'http://orchestrator:3100',
            service: 'bff',
            intervalMs: 500,
            timeoutMs: 35_000,
            now: () => now,
            random: () => 0.5,
            sleepImpl: (ms) => {
                now += ms
                return Promise.resolve()
            },
            log: (level, message, fields) => {
                logs.push({ level, message, fields })
            },
            fetchImpl: () => Promise.reject(new Error('ECONNREFUSED')),
        }).catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(GateTimeoutError)
        const denials = logs.filter(
            (entry) => entry.message === 'gate wait denied'
        )
        expect(denials).toHaveLength(1)
        expect(denials[0]).toMatchObject({
            level: 'warn',
            fields: {
                service: 'bff',
                attempt: 1,
                reason: 'ECONNREFUSED',
                nextRetryMs: 500,
            },
        })
        expect(
            logs.some(
                (entry) =>
                    entry.message === 'gate wait still waiting' &&
                    entry.level === 'info'
            )
        ).toBe(true)
        expect(
            logs.find((entry) => entry.message === 'gate wait timed out')
        ).toMatchObject({ level: 'warn' })
    })

    it('logs denial transitions and release at INFO, and rate-limits identical waits', async () => {
        let now = 0
        let attempt = 0
        const delays: number[] = []
        const logs: {
            level: string
            message: string
            fields: Record<string, unknown>
        }[] = []
        const decision = await waitForGate({
            baseUrl: 'http://orchestrator:3100',
            service: 'bff',
            intervalMs: 500,
            timeoutMs: 60_000,
            now: () => now,
            random: () => 0.5,
            sleepImpl: (ms) => {
                delays.push(ms)
                now += ms
                return Promise.resolve()
            },
            log: (level, message, fields) => {
                logs.push({ level, message, fields })
            },
            fetchImpl: () => {
                attempt += 1
                if (attempt <= 2) {
                    return Promise.resolve(
                        json({
                            allowed: false,
                            phase: 'collecting',
                            code: 'not-yet',
                            reason: 'operator has not submitted setup',
                        })
                    )
                }
                if (attempt <= 4) {
                    return Promise.resolve(
                        json({
                            allowed: false,
                            phase: 'collecting',
                            code: 'not-yet',
                            reason: 'provisioning',
                        })
                    )
                }
                return Promise.resolve(
                    json({ allowed: true, phase: 'running' })
                )
            },
        })

        expect(decision.allowed).toBe(true)
        expect(delays.slice(0, 3)).toEqual([500, 1000, 2000])
        const denied = logs.filter(
            (entry) => entry.message === 'gate wait denied'
        )
        expect(denied).toHaveLength(2)
        expect(denied.every((entry) => entry.level === 'info')).toBe(true)
        expect(denied.map((entry) => entry.fields.reason)).toEqual([
            'operator has not submitted setup',
            'provisioning',
        ])
        const release = logs.find(
            (entry) => entry.message === 'gate released'
        )
        expect(release).toMatchObject({
            level: 'info',
            fields: {
                service: 'bff',
                phase: 'running',
                attempts: 5,
                waitedMs: 7500,
            },
        })
    })

    it('logs a rate-limited periodic wait while an identical denial persists', async () => {
        let now = 0
        const logs: { message: string }[] = []
        await expect(
            waitForGate({
                baseUrl: 'http://orchestrator:3100',
                service: 'bff',
                intervalMs: 500,
                timeoutMs: 40_000,
                now: () => now,
                random: () => 0.5,
                sleepImpl: (ms) => {
                    now += ms
                    return Promise.resolve()
                },
                log: (_level, message) => {
                    logs.push({ message })
                },
                fetchImpl: () =>
                    Promise.resolve(
                        json({
                            allowed: false,
                            phase: 'ready',
                            reason: 'waiting for services',
                        })
                    ),
            })
        ).rejects.toBeInstanceOf(GateTimeoutError)

        expect(
            logs.filter((entry) => entry.message === 'gate wait denied')
        ).toHaveLength(1)
        expect(
            logs.filter((entry) => entry.message === 'gate wait still waiting')
                .length
        ).toBeGreaterThanOrEqual(1)
    })
})
