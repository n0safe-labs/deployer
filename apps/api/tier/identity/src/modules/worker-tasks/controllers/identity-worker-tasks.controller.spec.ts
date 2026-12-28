import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    NotificationDigest,
    NotificationEscalation,
} from '@deployer/shared/core/modules/notifications/index'

import { ReportScheduler } from '@identity/modules/analytics/services/report-scheduler.service'
import { AuthAuditRetentionScheduler } from '@identity/modules/audit/audit-retention-scheduler.service'
import { EmailOutboxService } from '@identity/modules/role/invitations/email/email-outbox.service'

import { IdentityWorkerTasksController } from './identity-worker-tasks.controller'

// The signed-actor check is the shared middleware's concern; here it lets the
// call through so the rest of the chain (validation, access declaration, the
// Effect handler) runs for real.
vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async () => {
        const { os } = await import('@orpc/server')
        const passThrough = () => os.$context().middleware(({ next }) => next())
        return { requireSystemActor: passThrough }
    }
)

const flushed = { sent: 2, failed: 1 }
const reportTick = { delivered: 1, failed: 0, skipped: 2 }

describe('IdentityWorkerTasksController', () => {
    let controller: IdentityWorkerTasksController
    let outbox: { flush: ReturnType<typeof vi.fn> }
    let digest: { flushDue: ReturnType<typeof vi.fn> }
    let escalation: { reconcile: ReturnType<typeof vi.fn> }
    let reports: { runDue: ReturnType<typeof vi.fn> }
    let retention: { enforceOnce: ReturnType<typeof vi.fn> }
    let context: {
        'effect/context': Context.Context<
            | EmailOutboxService
            | NotificationDigest
            | NotificationEscalation
            | ReportScheduler
            | AuthAuditRetentionScheduler
        >
    }

    beforeEach(() => {
        outbox = { flush: vi.fn(() => Effect.succeed(flushed)) }
        digest = { flushDue: vi.fn(() => Effect.succeed(undefined)) }
        escalation = { reconcile: vi.fn(() => Effect.succeed(undefined)) }
        reports = { runDue: vi.fn(() => Effect.succeed(reportTick)) }
        retention = { enforceOnce: vi.fn(() => Effect.succeed(undefined)) }
        context = effectContext(
            Context.empty().pipe(
                Context.add(EmailOutboxService, outbox as never),
                Context.add(NotificationDigest, digest as never),
                Context.add(NotificationEscalation, escalation as never),
                Context.add(ReportScheduler, reports as never),
                Context.add(AuthAuditRetentionScheduler, retention as never)
            )
        )
        controller = new IdentityWorkerTasksController()
    })

    function call<TOutput>(implementation: unknown, input: unknown) {
        return callProcedure<TOutput>(implementation, input, context)
    }

    it('flushes the email outbox with a batch of 50', async () => {
        const result = await call(controller.run(), {
            task: 'email-outbox-flush',
        })

        expect(result).toEqual({ result: flushed })
        expect(outbox.flush).toHaveBeenCalledWith(50)
        expect(outbox.flush).toHaveBeenCalledTimes(1)
    })

    it('flushes due notification digests', async () => {
        const result = await call(controller.run(), {
            task: 'notifications-digest',
        })

        expect(result).toEqual({ result: null })
        expect(digest.flushDue).toHaveBeenCalledTimes(1)
    })

    it('reconciles notification escalations', async () => {
        const result = await call(controller.run(), {
            task: 'notifications-escalation',
        })

        expect(result).toEqual({ result: null })
        expect(escalation.reconcile).toHaveBeenCalledTimes(1)
    })

    it('runs due analytics reports', async () => {
        const result = await call(controller.run(), {
            task: 'analytics-reports-run',
        })

        expect(result).toEqual({ result: reportTick })
        expect(reports.runDue).toHaveBeenCalledTimes(1)
    })

    it('enforces auth-audit retention once', async () => {
        const result = await call(controller.run(), {
            task: 'auth-audit-retention-run',
        })

        expect(result).toEqual({ result: null })
        expect(retention.enforceOnce).toHaveBeenCalledTimes(1)
    })
})
