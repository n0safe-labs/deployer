import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import type { PullRequestPreviewRow } from '@deployer/schema/global/platform/preview-environment'

import type { GitHubShape } from '@/core/ports/github.port'

import {
    mapDeploymentStatus,
    registerPreviewStatusConsumer,
} from './preview-status.consumer'

import type { PreviewStatusServiceShape } from './preview-status.service'

function makePreview(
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
        status: 'provisioning',
        statusDetail: null,
        previewName: 'pr-7-service1',
        previewDomain: null,
        previewUrl: null,
        deploymentId: 'deployment-1',
        legacyPreviewId: null,
        ttlAt: null,
        closedAt: null,
        deliveryId: 'delivery-1',
        lastDeliveryId: 'delivery-1',
        metadata: null,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

function envelope(
    eventType: string,
    payload: unknown,
    eventId = '11111111-1111-4111-8111-111111111111'
): CoreDomainEventEnvelope {
    return {
        eventId,
        aggregateType: 'deployment',
        aggregateId: 'deployment-1',
        eventType,
        version: '1',
        occurredAt: '2026-01-01T00:00:00.000Z',
        payload,
    }
}

let preview: PullRequestPreviewRow | null = null
let handler:
    ((event: CoreDomainEventEnvelope) => Effect.Effect<void, unknown>) | null =
    null
let markProvisioning = vi.fn()
let transition = vi.fn()

const previewStore = {
    findByDeploymentId: vi.fn(() =>
        Effect.succeed(preview === null ? null : preview)
    ),
    markProvisioning: (...args: unknown[]) => markProvisioning(...args),
}

const consumers = {
    register: vi.fn(
        (consumer: {
            name: string
            handle: (
                event: CoreDomainEventEnvelope
            ) => Effect.Effect<void, unknown>
        }) => {
            handler = consumer.handle
            return Effect.succeed(void 0)
        }
    ),
    names: [],
    has: vi.fn(() => true),
    handleOne: vi.fn(),
    publish: vi.fn(),
}

beforeEach(() => {
    preview = makePreview()
    handler = null
    markProvisioning = vi.fn(() => Effect.succeed(preview))
    transition = vi.fn(() => Effect.succeed({ check: null, refused: false }))
})

async function register() {
    await Effect.runPromise(
        registerPreviewStatusConsumer(
            consumers as never,
            {
                transition,
                remove: vi.fn(),
            } as unknown as PreviewStatusServiceShape,
            previewStore as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as GitHubShape,
            {} as never
        )
    )
}

describe('registerPreviewStatusConsumer', () => {
    it('maps deployment success to a ready preview and a success check', async () => {
        await register()
        await Effect.runPromise(
            handler!(
                envelope('deployment.status.updated', {
                    deploymentId: 'deployment-1',
                    status: 'success',
                })
            )
        )

        expect(markProvisioning).toHaveBeenCalledWith('preview-1', {
            status: 'ready',
            detail: null,
        })
        expect(transition).toHaveBeenCalledWith(
            preview,
            'success',
            expect.objectContaining({
                description: 'Preview ready',
                commitSha: 'head-sha',
                deliveryId: '11111111-1111-4111-8111-111111111111',
            })
        )
    })

    it('maps failed to a failed preview and a failure check', async () => {
        await register()
        await Effect.runPromise(
            handler!(
                envelope('deployment.status.updated', {
                    deploymentId: 'deployment-1',
                    status: 'failed',
                })
            )
        )

        expect(markProvisioning).toHaveBeenCalledWith('preview-1', {
            status: 'failed',
            detail: 'deployment_failed',
        })
        expect(transition).toHaveBeenCalledWith(
            preview,
            'failure',
            expect.objectContaining({ description: 'Preview failed' })
        )
    })

    it('maps cancelled to a failed preview and an error check', async () => {
        await register()
        await Effect.runPromise(
            handler!(
                envelope('deployment.status.updated', {
                    deploymentId: 'deployment-1',
                    status: 'cancelled',
                })
            )
        )

        expect(markProvisioning).toHaveBeenCalledWith('preview-1', {
            status: 'failed',
            detail: 'deployment_cancelled',
        })
        expect(transition).toHaveBeenCalledWith(
            preview,
            'error',
            expect.objectContaining({ description: 'Preview cancelled' })
        )
    })

    it('is idempotent when the preview already has that state', async () => {
        preview = makePreview({ status: 'ready' })
        await register()
        await Effect.runPromise(
            handler!(
                envelope('deployment.status.updated', {
                    deploymentId: 'deployment-1',
                    status: 'success',
                })
            )
        )

        expect(markProvisioning).not.toHaveBeenCalled()
        expect(transition).not.toHaveBeenCalled()
    })

    it('ignores other event types and malformed payloads', async () => {
        await register()
        await Effect.runPromise(
            handler!(envelope('service.deleted', { serviceId: 'service-1' }))
        )
        await Effect.runPromise(
            handler!(envelope('deployment.status.updated', {}))
        )

        expect(markProvisioning).not.toHaveBeenCalled()
        expect(transition).not.toHaveBeenCalled()
    })

    it('ignores a deployment that backs no preview', async () => {
        preview = null
        await register()
        await Effect.runPromise(
            handler!(
                envelope('deployment.status.updated', {
                    deploymentId: 'deployment-1',
                    status: 'success',
                })
            )
        )

        expect(markProvisioning).not.toHaveBeenCalled()
        expect(transition).not.toHaveBeenCalled()
    })
})

describe('mapDeploymentStatus', () => {
    it('shares "still going" across deploying, running and queued', () => {
        for (const status of ['deploying', 'running', 'queued']) {
            expect(mapDeploymentStatus(status)).toMatchObject({
                previewStatus: 'provisioning',
                checkState: 'in_progress',
            })
        }
        expect(mapDeploymentStatus('unknown-status')).toBeNull()
    })
})
