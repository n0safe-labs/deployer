import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { ComposeStackController } from './compose-stack.controller'
import {
    ComposeRuntimeUnavailable,
    ComposeStackGitSyncUnsupported,
    ComposeStackOwnershipConflict,
    ComposeStackPartialFailure,
} from './compose-stack.errors'
import { ComposeStackService } from './compose-stack.service'

const STACK_ID = '22222222-2222-4222-8222-222222222222'
const OPERATION_ID = '33333333-3333-4333-8333-333333333333'

const auth = vi.hoisted(() => ({ requireAuth: vi.fn() }))

vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@deployer/shared/core/modules/auth/orpc/middlewares/middlewares')
            >()
        const { os } = await import('@orpc/server')
        auth.requireAuth.mockImplementation(() =>
            os.$context().middleware(({ next }) => next())
        )
        return { ...actual, requireAuth: auth.requireAuth }
    }
)

const policy = {
    store: {
        capabilities: () => Promise.resolve({ permissions: [], sources: [] }),
    },
    mode: 'off',
} as const

const controller = new ComposeStackController()

function call<T>(
    implementation: unknown,
    input: unknown,
    service: Record<string, unknown>,
    headers: Record<string, string> = {}
) {
    return callProcedure<T>(implementation, input, {
        auth: {
            isLoggedIn: true,
            session: { id: 's1' },
            user: { id: 'owner-1', role: 'user' },
        },
        request: { headers },
        ...effectContext(
            Context.empty().pipe(
                Context.add(AccessPolicy, policy as never),
                Context.add(CurrentActor, Actor.user('owner-1', 'user', 's1')),
                Context.add(ComposeStackService, service as never)
            )
        ),
    })
}

describe('runtime ComposeStackController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('passes the Idempotency-Key header input to the service and maps unavailable to typed ORPC error', async () => {
        const unavailable = new ComposeRuntimeUnavailable({
            code: 'compose_runtime_unavailable',
            dependency: 'docker engine',
            manualPath: 'start docker manually',
            reason: 'socket refused',
        })
        const up = vi.fn(() => Effect.fail(unavailable))
        await expect(
            call(
                controller.up(),
                {
                    params: { stackId: STACK_ID },
                    body: { expectedRowVersion: 2 },
                    headers: { 'idempotency-key': 'retry-1' },
                },
                { up }
            )
        ).rejects.toMatchObject({
            code: 'COMPOSE_RUNTIME_UNAVAILABLE',
            data: {
                code: 'compose_runtime_unavailable',
                dependency: 'docker engine',
                manualPath: 'start docker manually',
                message: 'socket refused',
            },
        })
        expect(up).toHaveBeenCalledWith(
            STACK_ID,
            { expectedRowVersion: 2 },
            'retry-1'
        )
    })

    it('falls back to the request header when the validated headers input is absent', async () => {
        const conflict = new ComposeStackOwnershipConflict({
            code: 'compose_stack_ownership_conflict',
            resource: 'container web',
            owner: 'deployment other',
            reason: 'owned elsewhere',
        })
        const down = vi.fn(() => Effect.fail(conflict))
        await expect(
            call(
                controller.down(),
                { params: { stackId: STACK_ID }, body: {} },
                { down },
                { 'idempotency-key': 'ctx-key' }
            )
        ).rejects.toMatchObject({
            code: 'COMPOSE_STACK_OWNERSHIP_CONFLICT',
            data: {
                code: 'compose_stack_ownership_conflict',
                resource: 'container web',
                owner: 'deployment other',
            },
        })
        expect(down).toHaveBeenCalledWith(STACK_ID, {}, 'ctx-key')
    })

    it('maps partial failure and git sync refusals with their persisted details', async () => {
        const partial = new ComposeStackPartialFailure({
            code: 'compose_stack_partial_failure',
            stackId: STACK_ID,
            operationId: OPERATION_ID,
            succeeded: ['web'],
            failed: [{ service: 'worker', error: 'exit 1' }],
            reason: 'worker failed',
        })
        await expect(
            call(
                controller.redeploy(),
                {
                    params: { stackId: STACK_ID },
                    body: {},
                    headers: {},
                },
                { redeploy: vi.fn(() => Effect.fail(partial)) }
            )
        ).rejects.toMatchObject({
            code: 'COMPOSE_STACK_PARTIAL_FAILURE',
            data: {
                code: 'compose_stack_partial_failure',
                stackId: STACK_ID,
                operationId: OPERATION_ID,
                succeeded: ['web'],
                failed: [{ service: 'worker', error: 'exit 1' }],
                reason: 'worker failed',
            },
        })

        const gitRefusal = new ComposeStackGitSyncUnsupported({
            code: 'compose_stack_git_sync_unsupported',
            provider: 'gitlab',
            manualPath: 'paste manually',
            reason: 'unsupported',
        })
        await expect(
            call(
                controller.gitSync(),
                { params: { stackId: STACK_ID }, body: {}, headers: {} },
                { gitSync: vi.fn(() => Effect.fail(gitRefusal)) }
            )
        ).rejects.toMatchObject({
            code: 'COMPOSE_STACK_GIT_SYNC_UNSUPPORTED',
            data: {
                code: 'compose_stack_git_sync_unsupported',
                provider: 'gitlab',
                manualPath: 'paste manually',
            },
        })
    })
})
