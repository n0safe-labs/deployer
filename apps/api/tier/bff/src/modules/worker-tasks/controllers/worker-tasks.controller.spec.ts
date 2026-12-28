import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { AlertEvaluationService } from '../../alerts/services/alert-evaluation.service'
import { PlatformBackupScheduler } from '../../backups/services/platform-backup-scheduler/platform-backup-scheduler.service'
import { MetricSamplerService } from '../../platform-metrics/services/metric-sampler/metric-sampler.service'
import { PlatformAuditRetentionEnforcement } from '../../platform-audit/services/platform-audit-retention-enforcement.service'

import { WorkerTasksController } from './worker-tasks.controller'

// The signed-actor check is the shared middleware's concern; here it lets the
// call through so the rest of the chain (validation, access declaration, the
// Effect handler) runs for real.
vi.mock('@deployer/shared/core/modules/auth/orpc/middlewares', async () => {
    const { os } = await import('@orpc/server')
    const passThrough = () => os.$context().middleware(({ next }) => next())
    return { requireSystemActor: passThrough }
})

const matches = [{ ruleId: 'rule-1' }]

describe('WorkerTasksController', () => {
    let controller: WorkerTasksController
    let scheduler: { tick: ReturnType<typeof vi.fn> }
    let enforcement: { enforceOnce: ReturnType<typeof vi.fn> }
    let sampler: { sampleOnce: ReturnType<typeof vi.fn> }
    let alerts: { evaluateOnce: ReturnType<typeof vi.fn> }
    let context: {
        'effect/context': Context.Context<
            | PlatformBackupScheduler
            | PlatformAuditRetentionEnforcement
            | MetricSamplerService
            | AlertEvaluationService
        >
    }

    beforeEach(() => {
        scheduler = { tick: vi.fn(() => Effect.succeed(true)) }
        enforcement = { enforceOnce: vi.fn(() => Effect.succeed(undefined)) }
        sampler = { sampleOnce: vi.fn(() => Effect.succeed(undefined)) }
        alerts = { evaluateOnce: vi.fn(() => Effect.succeed(matches)) }
        context = effectContext(
            Context.empty().pipe(
                Context.add(PlatformBackupScheduler, scheduler as never),
                Context.add(
                    PlatformAuditRetentionEnforcement,
                    enforcement as never
                ),
                Context.add(MetricSamplerService, sampler as never),
                Context.add(AlertEvaluationService, alerts as never)
            )
        )
        controller = new WorkerTasksController()
    })

    function call<TOutput>(implementation: unknown, input: unknown) {
        return callProcedure<TOutput>(implementation, input, context)
    }

    it('runs the backup tick', async () => {
        const result = await call(controller.run(), { task: 'backups-tick' })

        expect(result).toEqual({ result: true })
        expect(scheduler.tick).toHaveBeenCalledTimes(1)
    })

    it('runs audit retention enforcement', async () => {
        const result = await call(controller.run(), {
            task: 'platform-audit-retention-run',
        })

        expect(result).toEqual({ result: null })
        expect(enforcement.enforceOnce).toHaveBeenCalledTimes(1)
    })

    it('samples metrics', async () => {
        const result = await call(controller.run(), { task: 'metrics-sample' })

        expect(result).toEqual({ result: null })
        expect(sampler.sampleOnce).toHaveBeenCalledTimes(1)
    })

    it('evaluates alerts', async () => {
        const result = await call(controller.run(), {
            task: 'alerts-evaluate',
        })

        expect(result).toEqual({ result: matches })
        expect(alerts.evaluateOnce).toHaveBeenCalledTimes(1)
    })
})
