import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { StacksService } from '../services/stacks.service'

import { StacksController } from './stacks.controller'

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

const STACK_ID = '22222222-2222-4222-8222-222222222222'

const STACK = {
    id: STACK_ID,
    projectId: '11111111-1111-4111-8111-111111111111',
    environment: 'production',
    name: 'shop',
    origin: 'managed' as const,
    composePath: 'compose.yaml',
    composeContent: 'services: {}',
    composeHash: 'a'.repeat(64),
    deployedHash: null,
    profiles: [],
    envRefs: [],
    sourceKind: 'paste' as const,
    sourceProvider: null,
    sourceConnectionId: null,
    sourceRepository: null,
    sourceBranch: null,
    sourcePath: null,
    sourceCommit: null,
    status: 'running' as const,
    lastOperationId: null,
    lastError: null,
    rowVersion: 2,
    createdBy: 'u1',
    updatedBy: 'u1',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
}

const OPERATION = {
    id: '33333333-3333-4333-8333-333333333333',
    stackId: STACK_ID,
    action: 'up' as const,
    status: 'succeeded' as const,
    idempotencyKey: 'retry-1',
    actorId: 'u1',
    actorLabel: 'u1',
    serviceResults: {},
    errorCode: null,
    errorMessage: null,
    logExcerpt: null,
    startedAt: '2026-12-16T00:00:00.000Z',
    finishedAt: '2026-12-16T00:00:01.000Z',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:01.000Z',
}

const policy = {
    store: {
        capabilities: () => Promise.resolve({ permissions: [], sources: [] }),
    },
    mode: 'off',
} as const

const controller = new StacksController()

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
            user: { id: 'u1', role: 'user' },
        },
        request: { headers },
        ...effectContext(
            Context.empty().pipe(
                Context.add(AccessPolicy, policy as never),
                Context.add(CurrentActor, Actor.user('u1', 'user', 's1')),
                Context.add(StacksService, service as never)
            )
        ),
    })
}

describe('BFF StacksController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('forwards exact input and Idempotency-Key header through the service', async () => {
        const up = vi.fn(() =>
            Effect.succeed({ stack: STACK, operation: OPERATION })
        )
        const service = { up }
        const result = await call(
            controller.up(),
            {
                params: { stackId: STACK_ID },
                body: { expectedRowVersion: 2 },
                headers: { 'idempotency-key': 'retry-1' },
            },
            service,
            { 'idempotency-key': 'retry-1' }
        )
        expect(result).toEqual({ stack: STACK, operation: OPERATION })
        expect(up).toHaveBeenCalledWith({
            params: { stackId: STACK_ID },
            body: { expectedRowVersion: 2 },
            headers: { 'idempotency-key': 'retry-1' },
        })
    })

    it('propagates typed runtime errors untouched', async () => {
        const refusal = Object.assign(
            new Error('compose runtime unavailable'),
            {
                code: 'COMPOSE_RUNTIME_UNAVAILABLE',
                status: 424,
                data: {
                    code: 'compose_runtime_unavailable',
                    message: 'compose runtime unavailable',
                    dependency: 'docker engine',
                    manualPath: 'run compose manually',
                },
            }
        )
        const service = {
            status: vi.fn(() => Effect.fail(refusal)),
        }
        await expect(
            call(
                controller.status(),
                { params: { stackId: STACK_ID } },
                service
            )
        ).rejects.toBe(refusal)
    })

    it('forwards list query and reads without reshaping', async () => {
        const page = { items: [], total: 0, limit: 50, offset: 0 }
        const service = {
            list: vi.fn(() => Effect.succeed(page)),
        }
        await expect(
            call(
                controller.list(),
                {
                    query: {
                        projectId: '11111111-1111-4111-8111-111111111111',
                        limit: 50,
                        offset: 0,
                    },
                },
                service
            )
        ).resolves.toEqual(page)
        expect(service.list).toHaveBeenCalledWith({
            query: {
                projectId: '11111111-1111-4111-8111-111111111111',
                limit: 50,
                offset: 0,
            },
        })
    })
})
