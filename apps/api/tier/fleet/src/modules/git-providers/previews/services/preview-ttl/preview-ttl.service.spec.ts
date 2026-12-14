import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PullRequestPreviewRow } from '@deployer/schema/global/platform/preview-environment'

import { PullRequestPreviewsStore } from '../../repositories/pull-request-previews.repository'

import { PreviewLifecycleService } from '../preview-lifecycle/preview-lifecycle.service'
import { PreviewTtlService } from './preview-ttl.service'

function makeRow(
    overrides: Partial<PullRequestPreviewRow> = {}
): PullRequestPreviewRow {
    const now = new Date('2026-01-01T00:00:00Z')
    return {
        id: 'preview-1',
        connectionId: 'connection-1',
        provider: 'github',
        repositoryExternalId: '42',
        repositoryFullName: 'acme/app',
        repositoryUrl: 'https://github.com/acme/app.git',
        pullRequestNumber: 7,
        headSha: 'head-sha',
        headBranch: 'feat/x',
        baseBranch: 'main',
        baseSha: 'base-sha',
        serviceId: 'service-1',
        projectId: 'project-1',
        environmentName: 'preview',
        status: 'ready',
        statusDetail: null,
        previewName: 'pr-7-service1',
        previewDomain: 'pr-7-service1.example.com',
        previewUrl: 'https://pr-7-service1.example.com',
        deploymentId: 'deployment-1',
        legacyPreviewId: null,
        ttlAt: new Date(now.getTime() - 60_000),
        closedAt: null,
        deliveryId: 'delivery-1',
        lastDeliveryId: 'delivery-1',
        metadata: null,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

let expired: PullRequestPreviewRow[] = []
let destroyPreview = vi.fn()

const store = {
    findExpired: vi.fn((): Effect.Effect<PullRequestPreviewRow[], unknown> =>
        Effect.succeed(expired)
    ),
}

const lifecycle = {
    destroyPreview: (...args: unknown[]) => destroyPreview(...args),
}

function run<A>(effect: Effect.Effect<A, unknown, any>): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(PullRequestPreviewsStore, store as never),
            Effect.provideService(PreviewLifecycleService, lifecycle as never)
        ) as Effect.Effect<A>
    )
}

beforeEach(() => {
    expired = []
    destroyPreview = vi.fn(() =>
        Effect.succeed({
            id: 'preview-1',
            destroyed: true,
            alreadyGone: false,
            resourceRemoved: true,
            status: 'destroyed',
        })
    )
    vi.clearAllMocks()
})

describe('PreviewTtlService.sweepExpired', () => {
    it('destroys every expired row through the lifecycle remove path', async () => {
        expired = [
            makeRow({ id: 'preview-1' }),
            makeRow({ id: 'preview-2', previewName: 'pr-7-service2' }),
        ]

        const result = await run(new PreviewTtlService.live().sweepExpired(25))

        expect(result).toEqual({
            expired: 2,
            destroyed: 2,
            alreadyGone: 0,
            failed: 0,
        })
        expect(destroyPreview).toHaveBeenCalledTimes(2)
        expect(destroyPreview).toHaveBeenCalledWith('preview-1', 'ttl_expired')
        expect(destroyPreview).toHaveBeenCalledWith('preview-2', 'ttl_expired')
        expect(store.findExpired).toHaveBeenCalledWith(expect.any(Date), 25)
    })

    it('asks only for expired rows, so an active preview is never touched', async () => {
        expired = []

        const result = await run(new PreviewTtlService.live().sweepExpired(25))

        expect(result.expired).toBe(0)
        expect(destroyPreview).not.toHaveBeenCalled()
    })

    it('counts an already-gone row and keeps sweeping', async () => {
        expired = [makeRow({ id: 'preview-1' }), makeRow({ id: 'preview-2' })]
        destroyPreview = vi
            .fn()
            .mockReturnValueOnce(
                Effect.succeed({
                    id: 'preview-1',
                    destroyed: false,
                    alreadyGone: true,
                    resourceRemoved: false,
                    status: 'destroyed',
                })
            )
            .mockReturnValueOnce(
                Effect.succeed({
                    id: 'preview-2',
                    destroyed: true,
                    alreadyGone: false,
                    resourceRemoved: true,
                    status: 'destroyed',
                })
            )

        const result = await run(new PreviewTtlService.live().sweepExpired(25))

        expect(result).toEqual({
            expired: 2,
            destroyed: 1,
            alreadyGone: 1,
            failed: 0,
        })
    })

    it('counts a failing row and still sweeps the rest', async () => {
        expired = [makeRow({ id: 'preview-1' }), makeRow({ id: 'preview-2' })]
        destroyPreview = vi
            .fn()
            .mockReturnValueOnce(Effect.fail(new Error('boom')))
            .mockReturnValueOnce(
                Effect.succeed({
                    id: 'preview-2',
                    destroyed: true,
                    alreadyGone: false,
                    resourceRemoved: true,
                    status: 'destroyed',
                })
            )

        const result = await run(new PreviewTtlService.live().sweepExpired(25))

        expect(result).toEqual({
            expired: 2,
            destroyed: 1,
            alreadyGone: 0,
            failed: 1,
        })
        expect(destroyPreview).toHaveBeenCalledTimes(2)
    })

    it('never fails the scheduler when finding rows fails', async () => {
        store.findExpired.mockImplementationOnce(() =>
            Effect.fail(new Error('database down'))
        )

        const result = await run(new PreviewTtlService.live().sweepExpired(25))

        expect(result).toEqual({
            expired: 0,
            destroyed: 0,
            alreadyGone: 0,
            failed: 0,
        })
    })
})
