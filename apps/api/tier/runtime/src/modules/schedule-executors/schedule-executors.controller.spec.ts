import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { dependencyMissing } from './schedule-executor.errors'
import { ScheduleExecutorService } from './schedule-executor.service'
import { ScheduleExecutorsController } from './schedule-executors.controller'

const SCHEDULE_ID = '11111111-1111-4111-8111-111111111111'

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

const controller = new ScheduleExecutorsController()

function call<T>(
    implementation: unknown,
    input: unknown,
    service: Record<string, unknown>
) {
    return callProcedure<T>(implementation, input, {
        auth: {
            isLoggedIn: true,
            session: { id: 's1' },
            user: { id: 'owner-1', role: 'user' },
        },
        request: { headers: {} },
        ...effectContext(
            Context.empty().pipe(
                Context.add(AccessPolicy, policy as never),
                Context.add(CurrentActor, Actor.user('owner-1', 'user', 's1')),
                Context.add(ScheduleExecutorService, service as never)
            )
        ),
    })
}

describe('runtime ScheduleExecutorsController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('maps typed dependency refusal to declared ORPC error with dependency/manual path', async () => {
        const missing = dependencyMissing({
            dependency: 'NOMAD_TOKEN',
            manualPath: 'Set NOMAD_TOKEN and retry.',
            reason: 'NOMAD_TOKEN is missing',
        })
        const configure = vi.fn(() => Effect.fail(missing))
        await expect(
            call(
                controller.configure(),
                {
                    params: { scheduleId: SCHEDULE_ID },
                    body: {
                        provider: 'nomad',
                        namespace: 'batch',
                        datacenter: 'dc1',
                        idempotencyKey: 'key-1',
                    },
                },
                { configure }
            )
        ).rejects.toMatchObject({
            code: 'SCHEDULE_EXECUTOR_DEPENDENCY_MISSING',
            data: {
                code: 'dependency_missing',
                dependency: 'NOMAD_TOKEN',
                manualPath: 'Set NOMAD_TOKEN and retry.',
                reason: 'NOMAD_TOKEN is missing',
            },
        })
        expect(configure).toHaveBeenCalledWith(
            expect.objectContaining({
                scheduleId: SCHEDULE_ID,
                requesterId: 'owner-1',
            })
        )
    })

    it('forwards status query and mutation body to the service with caller identity', async () => {
        const status = vi.fn(() =>
            Effect.succeed({
                scheduleId: SCHEDULE_ID,
                mappings: [],
                operations: [],
                generatedAt: '2026-12-16T00:00:00.000Z',
            })
        )
        const operation = {
            id: '33333333-3333-4333-8333-333333333333',
            scheduleId: SCHEDULE_ID,
            organizationId: 'org-1',
            projectId: '44444444-4444-4444-8444-444444444444',
            serviceId: '55555555-5555-4555-8555-555555555555',
            provider: 'kubernetes',
            operation: 'suspend',
            idempotencyKey: 'suspend-1',
            requestHash: 'a'.repeat(64),
            status: 'succeeded',
            externalUid: null,
            externalName: 'nightly',
            error: null,
            refusalCode: null,
            dependency: null,
            manualPath: null,
            detail: null,
            actorId: 'owner-1',
            startedAt: '2026-12-16T00:00:00.000Z',
            finishedAt: '2026-12-16T00:00:01.000Z',
            createdAt: '2026-12-16T00:00:00.000Z',
            updatedAt: '2026-12-16T00:00:01.000Z',
        }
        const suspend = vi.fn(() =>
            Effect.succeed({
                mapping: null,
                operation,
            })
        )
        await call(
            controller.status(),
            {
                params: { scheduleId: SCHEDULE_ID },
                query: { provider: 'kubernetes', limit: 10 },
            },
            { status }
        )
        expect(status).toHaveBeenCalledWith({
            scheduleId: SCHEDULE_ID,
            requesterId: 'owner-1',
            provider: 'kubernetes',
            limit: 10,
        })

        const body = {
            provider: 'kubernetes',
            expectedRowVersion: 2,
            idempotencyKey: 'suspend-1',
        }
        await call(
            controller.suspend(),
            { params: { scheduleId: SCHEDULE_ID }, body },
            { suspend }
        )
        expect(suspend).toHaveBeenCalledWith({
            scheduleId: SCHEDULE_ID,
            requesterId: 'owner-1',
            body,
        })
    })
})
