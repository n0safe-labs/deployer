import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { CdnClientsPort } from '../cdn.clients.port'

import { CdnService } from './cdn.service'

/**
 * Forwarding only: the purge result (including a refusal) is the runtime's own
 * shape, so the BFF has nothing to soften or reinterpret.
 */
function makeService(runtime: Record<string, ReturnType<typeof vi.fn>>) {
    return {
        service: new CdnService.live(),
        run: <A, E>(effect: Effect.Effect<A, E, CdnClientsPort>) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(CdnClientsPort, {
                        bindEffect: () => runtime,
                    } as never)
                )
            ),
    }
}

describe('CdnService forwarding', () => {
    it('forwards the purge kind and targets exactly', async () => {
        const purge = vi.fn(() =>
            Effect.succeed({ outcome: 'refused', purgeId: 'purge-1' })
        )
        const { service, run } = makeService({ purge })
        const result = await run(
            service.purge('config-1', {
                kind: 'path',
                targets: ['/assets/*'],
            })
        )
        expect(purge).toHaveBeenCalledWith({
            params: { id: 'config-1' },
            body: { kind: 'path', targets: ['/assets/*'] },
        })
        expect(result).toEqual({ outcome: 'refused', purgeId: 'purge-1' })
    })

    it('forwards a create body unchanged', async () => {
        const create = vi.fn(() => Effect.succeed({ id: 'config-1' }))
        const { service, run } = makeService({ create })
        await run(
            service.create({
                host: 'www.example.com',
                provider: 'none',
                defaultTtlSeconds: 60,
                cacheRules: [],
                enabled: true,
            })
        )
        expect(create).toHaveBeenCalledWith({
            host: 'www.example.com',
            provider: 'none',
            defaultTtlSeconds: 60,
            cacheRules: [],
            enabled: true,
        })
    })

    it('forwards status with an empty input', async () => {
        const status = vi.fn(() =>
            Effect.succeed({ providerConfigured: false })
        )
        const { service, run } = makeService({ status })
        await run(service.status())
        expect(status).toHaveBeenCalledWith({})
    })
})
