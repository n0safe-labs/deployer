import { Effect, Logger } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SourceCircuit } from '@deployer/service-client'

import {
    DEFAULT_SOURCE_TIMEOUT_MS,
    SLOW_SOURCE_THRESHOLD_MS,
    SourceTimeout,
    optional,
    type Section,
} from './screen-read.service'

/** A timeout-shaped failure from the service transport, matched by `_tag`. */
class FakeServiceTimeout extends Error {
    public readonly _tag = 'ServiceTimeout'
}

/** An unreachable-shaped failure from the service transport, matched by `_tag`. */
class FakeServiceUnreachable extends Error {
    public readonly _tag = 'ServiceUnreachable'
}

function warningLogger(warnings: string[]): Logger.Logger<unknown, undefined> {
    return Logger.make<unknown, undefined>(({ logLevel, message }) => {
        if (logLevel !== 'Warn') return
        const parts = Array.isArray(message) ? message : [message]
        warnings.push(parts.map(String).join(' '))
    })
}

describe('optional', () => {
    it('defaults the read budget to two seconds', () => {
        expect(DEFAULT_SOURCE_TIMEOUT_MS).toBe(2_000)
    })

    it('records the latency of a successful read', async () => {
        const sections: Section[] = []
        const circuit = new SourceCircuit()

        const value = await Effect.runPromise(
            optional(sections, 'projects', Effect.succeed(42), { circuit })
        )

        expect(value).toBe(42)
        expect(sections).toHaveLength(1)
        expect(sections[0]).toMatchObject({ name: 'projects', ok: true })
        expect(typeof sections[0]?.latencyMs).toBe('number')
        expect(sections[0]?.latencyMs).toBeGreaterThanOrEqual(0)
    })

    it('keeps the successful sources of a partial read', async () => {
        const sections: Section[] = []
        const circuit = new SourceCircuit()

        const [projects, runtime] = await Effect.runPromise(
            Effect.all([
                optional(sections, 'projects', Effect.succeed('ok'), {
                    circuit,
                }),
                optional(sections, 'runtime', Effect.fail(new Error('down')), {
                    circuit,
                }),
            ])
        )

        expect(projects).toBe('ok')
        expect(runtime).toBeNull()
        expect(
            sections.find((section) => section.name === 'projects')
        ).toMatchObject({ ok: true })
        expect(
            sections.find((section) => section.name === 'runtime')
        ).toMatchObject({
            name: 'runtime',
            ok: false,
            reason: 'down',
        })
    })

    it('returns null with timedOut when a hung effect exceeds a short budget', async () => {
        const sections: Section[] = []
        const warnings: string[] = []
        const circuit = new SourceCircuit()

        const value = await Effect.runPromise(
            optional(sections, 'runtime', Effect.never, {
                timeoutMs: 10,
                circuit,
            }).pipe(Effect.provide(Logger.layer([warningLogger(warnings)])))
        )

        expect(value).toBeNull()
        expect(sections[0]).toMatchObject({
            name: 'runtime',
            ok: false,
            reason: 'timed out after 10ms',
            latencyMs: expect.any(Number),
            budgetMs: 10,
            timedOut: true,
        })
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain(
            'Source "runtime" not read: timed out after 10ms'
        )
        expect(warnings[0]).toContain('latencyMs=')
        expect(warnings[0]).toContain('budgetMs=10')
    })

    it('logs one warning for a slow successful source and keeps its value', async () => {
        const sections: Section[] = []
        const warnings: string[] = []
        let now = 1_000
        const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)

        try {
            const value = await Effect.runPromise(
                optional(
                    sections,
                    'projects',
                    Effect.sync(() => {
                        now = 1_000 + SLOW_SOURCE_THRESHOLD_MS + 500
                        return 42
                    }),
                    {
                        timeoutMs: 2_000,
                        circuit: new SourceCircuit({ now: () => 0 }),
                    }
                ).pipe(Effect.provide(Logger.layer([warningLogger(warnings)])))
            )

            expect(value).toBe(42)
            expect(sections[0]).toMatchObject({
                name: 'projects',
                ok: true,
                latencyMs: SLOW_SOURCE_THRESHOLD_MS + 500,
            })
            expect(warnings).toHaveLength(1)
            expect(warnings[0]).toContain(
                `Source "projects" slow: answered in ${String(SLOW_SOURCE_THRESHOLD_MS + 500)}ms`
            )
            expect(warnings[0]).toContain('budgetMs=2000')
        } finally {
            clock.mockRestore()
        }
    })

    it('opens the breaker after three timeouts and fast-fails the next read', async () => {
        const sections: Section[] = []
        const circuit = new SourceCircuit()
        let ran = false

        for (let i = 0; i < 3; i += 1) {
            await Effect.runPromise(
                optional(sections, 'runtime', Effect.never, {
                    timeoutMs: 5,
                    circuit,
                })
            )
        }

        const value = await Effect.runPromise(
            optional(
                sections,
                'runtime',
                Effect.sync(() => {
                    ran = true
                    return 'ran'
                }),
                { circuit }
            )
        )

        expect(value).toBeNull()
        expect(ran).toBe(false)
        expect(sections[3]).toMatchObject({
            name: 'runtime',
            ok: false,
            reason: 'circuit open; retrying in 15s',
            latencyMs: 0,
        })
    })

    it('half-opens after the cooldown and closes on success', async () => {
        let now = 0
        const circuit = new SourceCircuit({ now: () => now })
        for (let i = 0; i < 3; i += 1) circuit.recordFailure('runtime')
        expect(circuit.allow('runtime').allowed).toBe(false)

        now += 15_000
        const sections: Section[] = []

        const value = await Effect.runPromise(
            optional(sections, 'runtime', Effect.succeed('alive'), { circuit })
        )

        expect(value).toBe('alive')
        expect(circuit.allow('runtime')).toEqual({ allowed: true })
    })

    it('does not open the breaker for validation, not-found or forbidden failures', async () => {
        const sections: Section[] = []
        const circuit = new SourceCircuit()

        for (const reason of ['validation failed', 'not found', 'forbidden']) {
            const value = await Effect.runPromise(
                optional(sections, 'projects', Effect.fail(new Error(reason)), {
                    circuit,
                })
            )
            expect(value).toBeNull()
        }

        expect(circuit.allow('projects')).toEqual({ allowed: true })
        expect(sections).toHaveLength(3)
        expect(
            sections.every((section) => typeof section.latencyMs === 'number')
        ).toBe(true)
    })

    it('opens the breaker for tagged timeout and unreachable failures', async () => {
        const circuit = new SourceCircuit()
        const errors = [
            new FakeServiceTimeout('slow'),
            new FakeServiceUnreachable('refused'),
            new FakeServiceTimeout('slow again'),
        ]

        for (const error of errors) {
            await Effect.runPromise(
                optional([], 'runtime', Effect.fail(error), { circuit })
            )
        }

        expect(circuit.allow('runtime').allowed).toBe(false)
    })

    it('names the source and keeps its timeout details on SourceTimeout', () => {
        const error = new SourceTimeout({ source: 'runtime', timeoutMs: 2_000 })

        expect(error).toBeInstanceOf(Error)
        expect(error.source).toBe('runtime')
        expect(error.timeoutMs).toBe(2_000)
    })
})
