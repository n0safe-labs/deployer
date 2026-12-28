import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { HealthInternalService } from '../services/health-internal.service'

import { HealthInternalController } from './health-internal.controller'

// The signed-actor check is the shared middleware's concern; here it lets the
// call through so the rest of the chain (validation, access declaration, the
// Effect handler) runs for real.
vi.mock('@deployer/shared/core/modules/auth/orpc/middlewares', async () => {
    const { os } = await import('@orpc/server')
    const passThrough = () => os.$context().middleware(({ next }) => next())
    return { requireSystemActor: passThrough }
})

const CHECKED_AT = new Date('2026-12-14T10:00:00.000Z')

const historyOutput = {
    history: [
        {
            checkedAt: CHECKED_AT,
            status: 'healthy',
            message: 'ok',
            details: null,
            responseTime: 5,
            environmentId: null,
        },
    ],
    day: [{ status: 'healthy', count: 1 }],
    week: [],
    month: [],
    latest: {
        checkedAt: CHECKED_AT,
        status: 'healthy',
        message: 'ok',
        details: null,
        responseTime: 5,
        environmentId: null,
    },
    config: null,
    lastFailureAt: null,
    lastRecoveryAt: null,
    environments: [],
    environmentLatest: [],
} as const

const latestOutput = {
    rows: [
        { serviceId: 'svc-1', status: 'unhealthy', checkedAt: CHECKED_AT },
    ],
} as const

const analyticsOutput = {
    latest: [
        {
            serviceId: 'svc-1',
            status: 'unknown',
            message: 'no answer',
            checkedAt: CHECKED_AT,
            responseTime: null,
        },
    ],
    stats: [{ serviceId: 'svc-1', status: 'unknown', count: 2 }],
} as const

const sloOutput = {
    rows: [
        {
            serviceId: 'svc-1',
            projectId: 'project-1',
            serviceName: 'api',
            windows: {
                oneHour: { samples: 1, good: 1, latencyGood: 1, p95Ms: 5 },
                sixHours: { samples: 1, good: 1, latencyGood: 1, p95Ms: 5 },
                day: { samples: 1, good: 1, latencyGood: 1, p95Ms: 5 },
                month: { samples: 1, good: 1, latencyGood: 1, p95Ms: 5 },
            },
        },
    ],
} as const

describe('HealthInternalController', () => {
    let controller: HealthInternalController
    let probeStore: {
        history: ReturnType<typeof vi.fn>
        latest: ReturnType<typeof vi.fn>
        analytics: ReturnType<typeof vi.fn>
        slo: ReturnType<typeof vi.fn>
    }
    let context: { 'effect/context': Context.Context<HealthInternalService> }

    beforeEach(() => {
        probeStore = {
            history: vi.fn(() => Effect.succeed(historyOutput)),
            latest: vi.fn(() => Effect.succeed(latestOutput)),
            analytics: vi.fn(() => Effect.succeed(analyticsOutput)),
            slo: vi.fn(() => Effect.succeed(sloOutput)),
        }
        context = effectContext(
            Context.empty().pipe(
                Context.add(HealthInternalService, probeStore as never)
            )
        )
        controller = new HealthInternalController()
    })

    function call<TOutput>(implementation: unknown, input: unknown) {
        return callProcedure<TOutput>(implementation, input, context)
    }

    it('forwards the history read for one service', async () => {
        const result = await call(controller.history(), { serviceId: 'svc-1' })

        expect(result).toEqual(historyOutput)
        expect(probeStore.history).toHaveBeenCalledWith('svc-1')
    })

    it('forwards the newest probe per requested service', async () => {
        const result = await call(controller.latest(), {
            serviceIds: ['svc-1'],
        })

        expect(result).toEqual(latestOutput)
        expect(probeStore.latest).toHaveBeenCalledWith(['svc-1'])
    })

    it('forwards the analytics window as a Date', async () => {
        const result = await call(controller.analytics(), {
            serviceIds: ['svc-1'],
            since: '2026-12-01T00:00:00.000Z',
        })

        expect(result).toEqual(analyticsOutput)
        expect(probeStore.analytics).toHaveBeenCalledWith(
            ['svc-1'],
            new Date('2026-12-01T00:00:00.000Z')
        )
    })

    it('forwards the SLO clock as a Date', async () => {
        const result = await call(controller.slo(), {
            now: '2026-12-14T10:00:00.000Z',
        })

        expect(result).toEqual(sloOutput)
        expect(probeStore.slo).toHaveBeenCalledWith(
            new Date('2026-12-14T10:00:00.000Z')
        )
    })
})
