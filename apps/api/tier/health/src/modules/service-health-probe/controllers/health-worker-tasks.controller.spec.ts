import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import { SERVICE_HEALTH_SWEEP_LEASE } from '../service-health.model'
import { ServiceHealthService } from '../services/service-health/service-health.service'

import { HealthWorkerTasksController } from './health-worker-tasks.controller'

// The signed-actor check is the shared middleware's concern; here it lets the
// call through so the rest of the chain (validation, access declaration, the
// Effect handler) runs for real.
vi.mock('@deployer/shared/core/modules/auth/orpc/middlewares', async () => {
    const { os } = await import('@orpc/server')
    const passThrough = () => os.$context().middleware(({ next }) => next())
    return { requireSystemActor: passThrough }
})

describe('HealthWorkerTasksController', () => {
    let controller: HealthWorkerTasksController
    let leader: { tryAcquire: ReturnType<typeof vi.fn> }
    let service: { runOnce: ReturnType<typeof vi.fn> }
    let context: {
        'effect/context': Context.Context<
            ControlPlaneLeaderService | ServiceHealthService
        >
    }

    beforeEach(() => {
        leader = { tryAcquire: vi.fn(() => Effect.succeed(true)) }
        service = { runOnce: vi.fn(() => Effect.void) }
        context = effectContext(
            Context.empty().pipe(
                Context.add(ControlPlaneLeaderService, leader as never),
                Context.add(ServiceHealthService, service as never)
            )
        )
        controller = new HealthWorkerTasksController()
    })

    function call<TOutput>(implementation: unknown, input: unknown) {
        return callProcedure<TOutput>(implementation, input, context)
    }

    it('sweeps after acquiring the leader lease', async () => {
        const result = await call(controller.run(), {
            task: 'service-health-sweep',
        })

        expect(result).toEqual({ result: null })
        expect(leader.tryAcquire).toHaveBeenCalledWith(
            SERVICE_HEALTH_SWEEP_LEASE
        )
        expect(service.runOnce).toHaveBeenCalledTimes(1)
    })

    it('stays quiet on a follower whose peer holds the lease', async () => {
        leader.tryAcquire.mockReturnValue(Effect.succeed(false))

        const result = await call(controller.run(), {
            task: 'service-health-sweep',
        })

        expect(result).toEqual({ result: null })
        expect(leader.tryAcquire).toHaveBeenCalledWith(
            SERVICE_HEALTH_SWEEP_LEASE
        )
        expect(service.runOnce).not.toHaveBeenCalled()
    })

    it('treats a failed lease attempt as a normal skip', async () => {
        leader.tryAcquire.mockReturnValue(Effect.fail(new Error('lease down')))

        const result = await call(controller.run(), {
            task: 'service-health-sweep',
        })

        expect(result).toEqual({ result: null })
        expect(service.runOnce).not.toHaveBeenCalled()
    })
})
