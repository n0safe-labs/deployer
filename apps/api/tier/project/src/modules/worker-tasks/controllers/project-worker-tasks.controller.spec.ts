import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import { DomainVerificationService } from '@deployer/shared/core/modules/domain/services/domain-verification/domain-verification.service'

import { ProjectWorkerTasksController } from './project-worker-tasks.controller'

// The signed-actor check is the shared middleware's concern; here it lets the
// call through so the rest of the chain (validation, access declaration, the
// Effect handler) runs for real.
vi.mock('@deployer/shared/core/modules/auth/orpc/middlewares', async () => {
    const { os } = await import('@orpc/server')
    const passThrough = () => os.$context().middleware(({ next }) => next())
    return { requireSystemActor: passThrough }
})

describe('ProjectWorkerTasksController', () => {
    let controller: ProjectWorkerTasksController
    let verification: { autoVerifyPendingDomains: ReturnType<typeof vi.fn> }
    let context: { 'effect/context': Context.Context<DomainVerificationService> }

    beforeEach(() => {
        verification = {
            autoVerifyPendingDomains: vi.fn(() => Effect.void),
        }
        context = effectContext(
            Context.empty().pipe(
                Context.add(
                    DomainVerificationService,
                    verification as never
                )
            )
        )
        controller = new ProjectWorkerTasksController()
    })

    function call<TOutput>(input: unknown) {
        return callProcedure<TOutput>(
            controller.run(),
            input,
            context
        )
    }

    it('runs domain verification for the reconciliation task', async () => {
        const result = await call<{ result: null }>({
            task: 'domain-verification-run',
        })

        expect(result).toEqual({ result: null })
        expect(verification.autoVerifyPendingDomains).toHaveBeenCalledTimes(1)
    })

    it('rejects an unknown task before reaching the service', async () => {
        await expect(
            call({ task: 'not-a-task' })
        ).rejects.toThrow()
        expect(verification.autoVerifyPendingDomains).not.toHaveBeenCalled()
    })
})
