import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { EdgeClientsPort } from '../edge.clients.port'

import { EdgeService } from './edge.service'

/**
 * Forwarding only: the BFF must not reshape a runtime response, and a typed
 * refusal must arrive at the screen exactly as the runtime wrote it.
 */
function makeService(runtime: Record<string, ReturnType<typeof vi.fn>>) {
    return {
        service: new EdgeService.live(),
        runtime,
        run: <A, E>(effect: Effect.Effect<A, E, EdgeClientsPort>) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(EdgeClientsPort, {
                        bindEffect: () => runtime,
                    } as never)
                )
            ),
    }
}

const REFUSAL = {
    action: 'deploy' as const,
    outcome: 'refused' as const,
    reasonCode: 'not_configured' as const,
    detail: { missing: ['EDGE_FUNCTIONS_ENDPOINT'] },
    version: 2,
    deployedVersion: 1,
    deploymentId: '11111111-1111-4111-8111-111111111111',
}

describe('EdgeService forwarding', () => {
    it('forwards the list filter as the runtime query', async () => {
        const list = vi.fn(() => Effect.succeed({ data: [], generatedAt: 'x' }))
        const { service, run } = makeService({ list })
        const result = await run(
            service.list({ projectId: 'project-1', limit: 25 })
        )
        expect(list).toHaveBeenCalledWith({
            query: { projectId: 'project-1', limit: 25 },
        })
        expect(result).toEqual({ data: [], generatedAt: 'x' })
    })

    it('passes a typed deploy refusal through unchanged', async () => {
        const deploy = vi.fn(() => Effect.succeed(REFUSAL))
        const { service, run } = makeService({ deploy })
        const result = await run(service.deploy('function-1'))
        expect(deploy).toHaveBeenCalledWith({
            params: { id: 'function-1' },
        })
        expect(result).toEqual(REFUSAL)
    })

    it('forwards the rollback target as a version number', async () => {
        const rollback = vi.fn(() => Effect.succeed(REFUSAL))
        const { service, run } = makeService({ rollback })
        await run(service.rollback('function-1', 4))
        expect(rollback).toHaveBeenCalledWith({
            params: { id: 'function-1' },
            body: { version: 4 },
        })
    })

    it('forwards an update body without adding fields', async () => {
        const update = vi.fn(() => Effect.succeed({ id: 'function-1' }))
        const { service, run } = makeService({ update })
        await run(
            service.update('function-1', {
                source: 'export default {}',
                expectedRowVersion: 3,
            })
        )
        expect(update).toHaveBeenCalledWith({
            params: { id: 'function-1' },
            body: { source: 'export default {}', expectedRowVersion: 3 },
        })
    })
})
