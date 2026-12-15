import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { LogDrainsClientsPort } from '../log-drains.clients.port'
import { LogDrainsService } from './log-drains.service'

function setup() {
    const runtime = {
        flush: vi.fn(() =>
            Effect.succeed({
                batches: 2,
                queue: { depth: 0, capacity: 5_000, dropped: 0 },
                at: '2026-01-01T00:00:00.000Z',
            })
        ),
        deliveries: vi.fn(() =>
            Effect.succeed({
                deliveries: [],
                nextCursor: null,
                generatedAt: '2026-01-01T00:00:00.000Z',
            })
        ),
    }
    const service = new LogDrainsService.live()
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(LogDrainsClientsPort, {
                    effectFor: () => runtime,
                } as never)
            ) as Effect.Effect<A, E, never>
        )
    return { service, runtime, run }
}

describe('LogDrainsService', () => {
    it('forwards flush to the runtime flush procedure', async () => {
        const { service, runtime, run } = setup()
        const result = await run(service.flush())
        expect(runtime.flush).toHaveBeenCalledWith({})
        expect(result).toMatchObject({ batches: 2, queue: { depth: 0 } })
    })

    it('forwards delivery ledger filters, limit and cursor', async () => {
        const { service, runtime, run } = setup()
        const query = {
            drainId: '11111111-1111-4111-8111-111111111111',
            status: 'dead-letter' as const,
            limit: 25,
            cursor: '1700000000000.11111111-1111-4111-8111-111111111111',
        }
        await run(service.deliveries(query))
        expect(runtime.deliveries).toHaveBeenCalledWith({ query })
    })
})
