import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { PlatformReadsRepository } from '../repositories/platform-reads.repository'

import { PlatformReadsInternalController } from './platform-reads-internal.controller'

// The signed-actor check is the shared middleware's concern; here it lets the
// call through so validation, the access declaration and the Effect handler run.
vi.mock('@deployer/shared/core/modules/auth/orpc/middlewares', async () => {
    const { os } = await import('@orpc/server')
    const passThrough = () => os.$context().middleware(({ next }) => next())
    return { requireSystemActor: passThrough }
})

const SERVICE_ID = '3f1c1c2e-6d4a-4b1e-9a2e-1c2d3e4f5a6b'
const ROOT_ID = '7d2e3f40-5a6b-4c7d-8e9f-0a1b2c3d4e5f'

describe('PlatformReadsInternalController', () => {
    let controller: PlatformReadsInternalController
    let repository: {
        inventoryCounts: ReturnType<typeof vi.fn>
        serviceLabels: ReturnType<typeof vi.fn>
        readStatusPage: ReturnType<typeof vi.fn>
        slugTaken: ReturnType<typeof vi.fn>
    }
    let context: { 'effect/context': Context.Context<PlatformReadsRepository> }

    beforeEach(() => {
        repository = {
            inventoryCounts: vi.fn(() =>
                Effect.succeed({ services: 2, projects: 1, groups: 3 })
            ),
            serviceLabels: vi.fn(() =>
                Effect.succeed({
                    services: [{ id: SERVICE_ID, name: 'api' }],
                })
            ),
            readStatusPage: vi.fn(() => Effect.succeed(null)),
            slugTaken: vi.fn(() => Effect.succeed(true)),
        }
        context = effectContext(
            Context.empty().pipe(
                Context.add(PlatformReadsRepository, repository as never)
            )
        )
        controller = new PlatformReadsInternalController()
    })

    function call<TOutput>(procedure: unknown, input: unknown) {
        return callProcedure<TOutput>(procedure, input, context)
    }

    it('returns platform inventory counts', async () => {
        const result = await call<{
            services: number
            projects: number
            groups: number
        }>(controller.platformInventoryCounts(), {})

        expect(result).toEqual({ services: 2, projects: 1, groups: 3 })
        expect(repository.inventoryCounts).toHaveBeenCalledTimes(1)
    })

    it('forwards service label filters to the repository', async () => {
        const result = await call<{
            services: { id: string; name: string }[]
        }>(controller.serviceLabels(), { ids: [SERVICE_ID], limit: 10 })

        expect(result).toEqual({
            services: [{ id: SERVICE_ID, name: 'api' }],
        })
        expect(repository.serviceLabels).toHaveBeenCalledWith({
            ids: [SERVICE_ID],
            limit: 10,
        })
    })

    it('wraps a resolved status page in page', async () => {
        const result = await call<{ page: null }>(
            controller.statusPageResolve(),
            { slug: 'status' }
        )

        expect(result).toEqual({ page: null })
        expect(repository.readStatusPage).toHaveBeenCalledWith('status')
    })

    it('reports whether a status page slug is taken', async () => {
        const result = await call<{ taken: boolean }>(
            controller.statusPageSlugTaken(),
            { slug: 'status', excludeRootId: ROOT_ID }
        )

        expect(result).toEqual({ taken: true })
        expect(repository.slugTaken).toHaveBeenCalledWith('status', ROOT_ID)
    })
})
