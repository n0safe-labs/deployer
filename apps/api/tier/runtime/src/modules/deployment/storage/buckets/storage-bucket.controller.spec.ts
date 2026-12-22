import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import type { StorageBucketView } from '@deployer/runtime-contracts/modules/storage-buckets'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { RuntimeForbidden } from '../../../../core/runtime.errors'

import { StorageBucketController } from './storage-bucket.controller'
import { StorageBucketService } from './storage-bucket.service'

const BUCKET_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'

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

const controller = new StorageBucketController()

function bucketView(
    overrides: Partial<StorageBucketView> = {}
): StorageBucketView {
    return {
        id: BUCKET_ID,
        projectId: PROJECT_ID,
        name: 'tenant-bucket',
        backend: 'minio',
        endpoint: 'https://objects.example.com',
        region: 'us-east-1',
        bucketName: 'tenant-bucket',
        prefix: 'app',
        forcePathStyle: true,
        accessKeyId: 'ACCESSKEY',
        hasSecret: true,
        status: 'ready',
        cors: null,
        lifecycle: null,
        retentionDays: null,
        sizeBytes: 0,
        objectCount: 0,
        lastMeasuredAt: null,
        lastError: null,
        delivery: 'object-store',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    }
}

function context(options: {
    readonly role?: string
    readonly bucket: StorageBucketView
    readonly service?: Record<string, unknown>
    readonly assertProjectAccess?: (
        projectId: string,
        userId: string,
        roles: readonly string[]
    ) => Effect.Effect<unknown, unknown>
}) {
    const service = {
        findById: vi.fn(() => Effect.succeed(options.bucket)),
        objectsList: vi.fn(() =>
            Effect.succeed({
                bucketId: BUCKET_ID,
                prefix: null,
                delimiter: null,
                objects: [],
                commonPrefixes: [],
                nextContinuationToken: null,
                isTruncated: false,
            })
        ),
        objectsDelete: vi.fn(() =>
            Effect.succeed({ success: true, key: 'a.txt' })
        ),
        measureRuns: vi.fn(() => Effect.succeed({ data: [], lease: null })),
        measureAll: vi.fn(() =>
            Effect.succeed({
                runId: '44444444-4444-4444-8444-444444444444',
                status: 'succeeded',
                measured: 0,
                failed: [],
                truncated: false,
            })
        ),
        ...options.service,
    }
    const access = {
        assertProjectAccess: vi.fn(
            (projectId: string, userId: string, roles: readonly string[]) =>
                options.assertProjectAccess?.(projectId, userId, roles) ??
                Effect.succeed({ id: projectId })
        ),
    }
    return {
        service,
        access,
        run: <T>(implementation: unknown, input: unknown) =>
            callProcedure<T>(implementation, input, {
                auth: {
                    isLoggedIn: true,
                    session: { id: 's1' },
                    user: {
                        id: 'user-1',
                        role: options.role ?? 'user',
                    },
                },
                request: { headers: {} },
                ...effectContext(
                    Context.empty().pipe(
                        Context.add(AccessPolicy, policy as never),
                        Context.add(
                            CurrentActor,
                            Actor.user('user-1', options.role ?? 'user', 's1')
                        ),
                        Context.add(StorageBucketService, service as never),
                        Context.add(ProjectAccessService, access as never)
                    )
                ),
            }),
    }
}

describe('runtime StorageBucketController object browser', () => {
    it('rejects a cross-project object list before the S3 service is called', async () => {
        const denied = new RuntimeForbidden({
            reason: 'not a member of this project',
        })
        const ctx = context({
            bucket: bucketView({
                projectId: '33333333-3333-4333-8333-333333333333',
            }),
            assertProjectAccess: () => Effect.fail(denied),
        })
        await expect(
            ctx.run(controller.objectsList(), {
                params: { bucketId: BUCKET_ID },
                query: { limit: 100 },
            })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(ctx.access.assertProjectAccess).toHaveBeenCalledWith(
            '33333333-3333-4333-8333-333333333333',
            'user-1',
            ['owner', 'maintainer', 'deployer', 'member']
        )
        expect(ctx.service.objectsList).not.toHaveBeenCalled()
    })

    it('allows a project member to list objects and forwards the query', async () => {
        const ctx = context({ bucket: bucketView() })
        const result = await ctx.run<{ bucketId: string }>(
            controller.objectsList(),
            {
                params: { bucketId: BUCKET_ID },
                query: {
                    prefix: 'reports',
                    delimiter: '/',
                    continuationToken: 'tok',
                    limit: 25,
                },
            }
        )
        expect(result.bucketId).toBe(BUCKET_ID)
        expect(ctx.service.objectsList).toHaveBeenCalledWith(BUCKET_ID, {
            prefix: 'reports',
            delimiter: '/',
            continuationToken: 'tok',
            limit: 25,
        })
    })

    it('requires manage roles for object delete and operator role for platform buckets', async () => {
        const member = context({ bucket: bucketView() })
        await member.run(controller.objectsDelete(), {
            params: { bucketId: BUCKET_ID },
            body: { key: 'a.txt', confirm: true },
        })
        expect(member.access.assertProjectAccess).toHaveBeenCalledWith(
            PROJECT_ID,
            'user-1',
            ['owner', 'maintainer']
        )
        expect(member.service.objectsDelete).toHaveBeenCalledWith(BUCKET_ID, {
            key: 'a.txt',
            confirm: true,
        })

        const platformBucket = bucketView({ projectId: null })
        const nonOperator = context({
            role: 'user',
            bucket: platformBucket,
        })
        await expect(
            nonOperator.run(controller.objectsDelete(), {
                params: { bucketId: BUCKET_ID },
                body: { key: 'a.txt', confirm: true },
            })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(nonOperator.service.objectsDelete).not.toHaveBeenCalled()

        const operator = context({
            role: 'operator',
            bucket: platformBucket,
        })
        await expect(
            operator.run(controller.objectsDelete(), {
                params: { bucketId: BUCKET_ID },
                body: { key: 'a.txt', confirm: true },
            })
        ).resolves.toEqual({ success: true, key: 'a.txt' })
    })

    it('keeps measure-all and its run ledger operator-only', async () => {
        const member = context({ bucket: bucketView() })
        await expect(
            member.run(controller.measureAll(), {})
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            member.run(controller.measureRuns(), { query: { limit: 20 } })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(member.service.measureAll).not.toHaveBeenCalled()
        expect(member.service.measureRuns).not.toHaveBeenCalled()

        const operator = context({
            role: 'operator',
            bucket: bucketView({ projectId: null }),
        })
        const result = await operator.run<{ runId: string }>(
            controller.measureAll(),
            { trigger: 'manual' }
        )
        expect(result.runId).toBe('44444444-4444-4444-8444-444444444444')
        expect(operator.service.measureAll).toHaveBeenCalledWith(
            { trigger: 'manual' },
            'user-1'
        )
    })
})
