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
})
