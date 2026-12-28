import { Logger } from '@nestjs/common'
import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { NodeConfigBackfillBootstrap } from './node-config-backfill.bootstrap'
import type { NodeConfigBackfillOutcome } from './node-config-backfill.service'

afterEach(() => {
    vi.restoreAllMocks()
})

function capture() {
    const log = vi
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined)
    const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined)
    return { log, warn }
}

function bootstrapFor(effect: Effect.Effect<NodeConfigBackfillOutcome>) {
    return new NodeConfigBackfillBootstrap({ run: () => effect })
}

describe('NodeConfigBackfillBootstrap', () => {
    it('runs the backfill on boot and logs applied field names only', async () => {
        const { log, warn } = capture()
        const run = vi.fn((): Effect.Effect<NodeConfigBackfillOutcome> =>
            Effect.succeed({
                status: 'applied',
                fields: ['platformSecret'],
            } as const)
        )

        await new NodeConfigBackfillBootstrap({ run }).onApplicationBootstrap()

        expect(run).toHaveBeenCalledTimes(1)
        expect(log).toHaveBeenCalledWith(
            'Node config backfilled to agent (fields: platformSecret)'
        )
        expect(warn).not.toHaveBeenCalled()
    })

    it('logs a noop outcome at info', async () => {
        const { log, warn } = capture()

        await bootstrapFor(
            Effect.succeed({ status: 'noop', fields: [] } as const)
        ).onApplicationBootstrap()

        expect(log).toHaveBeenCalledWith(
            'Node config backfill noop (fields: none)'
        )
        expect(warn).not.toHaveBeenCalled()
    })

    it.each([
        ['local-unreadable', 'warn'],
        ['agent-unavailable', 'warn'],
        ['no-local-config', 'log'],
    ] as const)('logs skipped reason %s at the expected level', async (reason, method) => {
        const { log, warn } = capture()

        await bootstrapFor(
            Effect.succeed({
                status: 'skipped',
                reason,
                fields: [],
            } as const)
        ).onApplicationBootstrap()

        const message = `Node config backfill skipped (reason: ${reason})`
        if (method === 'warn') {
            expect(warn).toHaveBeenCalledWith(message)
            expect(log).not.toHaveBeenCalled()
        } else {
            expect(log).toHaveBeenCalledWith(message)
            expect(warn).not.toHaveBeenCalled()
        }
    })

    it('logs write-failed fields at warn', async () => {
        const { log, warn } = capture()

        await bootstrapFor(
            Effect.succeed({
                status: 'write-failed',
                fields: ['platformSecret', 'databaseUrl'],
            } as const)
        ).onApplicationBootstrap()

        expect(warn).toHaveBeenCalledWith(
            'Node config backfill write failed (fields: platformSecret, databaseUrl)'
        )
        expect(log).not.toHaveBeenCalled()
    })

    it('continues boot when the backfill throws and logs bounded, redacted error context', async () => {
        const { log, warn } = capture()
        const run = vi.fn((): Effect.Effect<NodeConfigBackfillOutcome> =>
            Effect.die(
                new Error(
                    'secret DSN here postgresql://deployer:supersecret@postgres:5432/deployer'
                )
            )
        )

        await expect(
            new NodeConfigBackfillBootstrap({ run }).onApplicationBootstrap()
        ).resolves.toBeUndefined()

        expect(log).not.toHaveBeenCalled()
        expect(warn).toHaveBeenCalledTimes(1)
        const message = String(warn.mock.calls[0]?.[0])
        expect(message).toContain('Node config backfill failed; continuing boot')
        expect(message).toContain('errorName: Error')
        expect(message).toContain('postgresql://***')
        expect(message).not.toContain('secret DSN')
        expect(message).not.toContain('supersecret')
        expect(message).not.toContain('postgresql://deployer')
    })
})
