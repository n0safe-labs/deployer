import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { ServiceStore } from '../repositories/service.repository'

import { ServiceInternalController } from './service-internal.controller'

// The signed-actor check is the shared middleware's concern; here it lets the
// call through so the rest of the chain (validation, access declaration, the
// Effect handler) runs for real.
vi.mock('@deployer/shared/core/modules/auth/orpc/middlewares', async () => {
    const { os } = await import('@orpc/server')
    const passThrough = () => os.$context().middleware(({ next }) => next())
    return { requireSystemActor: passThrough }
})

const SERVICE_ID = '3f1c1c2e-6d4a-4b1e-9a2e-1c2d3e4f5a6b'

describe('ServiceInternalController', () => {
    let controller: ServiceInternalController
    let store: { mergeMetadata: ReturnType<typeof vi.fn> }
    let context: { 'effect/context': Context.Context<ServiceStore> }

    beforeEach(() => {
        store = {
            mergeMetadata: vi.fn(() => Effect.succeed(true)),
        }
        context = effectContext(
            Context.empty().pipe(Context.add(ServiceStore, store as never))
        )
        controller = new ServiceInternalController()
    })

    function call<TOutput>(input: unknown) {
        return callProcedure<TOutput>(
            controller.mergeServiceMetadata(),
            input,
            context
        )
    }

    it('forwards the service id and patch to the store and reports updated', async () => {
        const patch = { imageTag: 'latest', checkedAt: '2026-12-16' }

        const result = await call<{ updated: boolean }>({
            serviceId: SERVICE_ID,
            patch,
        })

        expect(result).toEqual({ updated: true })
        expect(store.mergeMetadata).toHaveBeenCalledWith(SERVICE_ID, patch)
    })

    it('reports false when the service row does not exist', async () => {
        store.mergeMetadata = vi.fn(() => Effect.succeed(false))

        const result = await call<{ updated: boolean }>({
            serviceId: SERVICE_ID,
            patch: {},
        })

        expect(result).toEqual({ updated: false })
    })
})
