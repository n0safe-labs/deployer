import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
} from '../deployment-trigger/deployment-trigger.gateway'
import {
    PreviewProvisioningService,
    type PreviewProvisioningServiceShape,
} from '../preview-provisioning/preview-provisioning.service'
import { PreviewTtlCleanupService } from './preview-ttl-cleanup.service'

const expired = (id: string) => ({
    id,
    serviceId: `svc-${id}`,
    previewName: `pr-${id}`,
    fullDomain: `pr-${id}.example.com`,
})

const provisioning = {
    findExpiredPreviews: vi.fn(() =>
        Effect.succeed([expired('1'), expired('2')])
    ),
    expirePreview: vi.fn(
        (_id: string, _serviceId: string, _previewName: string) =>
            Effect.succeed({})
    ),
    findOrphanedPreviews: vi.fn(
        (): ReturnType<
            PreviewProvisioningServiceShape['findOrphanedPreviews']
        > => Effect.succeed([])
    ),
    destroyPreview: vi.fn((_id: string, _reason?: string) =>
        Effect.succeed({})
    ),
}
// The fake needs nothing from the context beyond what is provided here.
const service = provideTo(
    new PreviewTtlCleanupService.live(),
    (effect) =>
        effect.pipe(
            Effect.provideService(
                PreviewProvisioningService,
                provisioning as unknown as PreviewProvisioningServiceShape
            ),
            // `expirePreview` tears the runner resource down through the runtime
            // relay; the fake answers without touching it.
            Effect.provideService(DeploymentTriggerGateway, {
                relay: vi.fn(),
                teardownPreview: vi.fn(),
            } as unknown as DeploymentTriggerGatewayShape)
        ) as Effect.Effect<unknown>
)

describe('PreviewTtlCleanupService', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        provisioning.findExpiredPreviews.mockReturnValue(
            Effect.succeed([expired('1'), expired('2')])
        )
        provisioning.expirePreview.mockImplementation(() => Effect.succeed({}))
    })

    it('expires every preview whose TTL has passed', async () => {
        await Effect.runPromise(service.runCleanup())

        expect(provisioning.expirePreview).toHaveBeenCalledTimes(2)
        expect(provisioning.expirePreview).toHaveBeenCalledWith(
            '1',
            'svc-1',
            'pr-1'
        )
        expect(provisioning.expirePreview).toHaveBeenCalledWith(
            '2',
            'svc-2',
            'pr-2'
        )
    })

    it('does nothing when nothing has expired', async () => {
        provisioning.findExpiredPreviews.mockReturnValue(Effect.succeed([]))

        await Effect.runPromise(service.runCleanup())

        expect(provisioning.expirePreview).not.toHaveBeenCalled()
    })

    it('carries on with the next preview when one fails to expire', async () => {
        provisioning.expirePreview.mockImplementationOnce(
            () => Effect.fail(new Error('route gone')) as never
        )

        await Effect.runPromise(service.runCleanup())

        expect(provisioning.expirePreview).toHaveBeenCalledTimes(2)
    })

    it('never fails its caller, even when the lookup of expired previews does', async () => {
        provisioning.findExpiredPreviews.mockReturnValue(
            Effect.fail(new Error('db down')) as never
        )

        await expect(
            Effect.runPromise(service.runCleanup())
        ).resolves.toBeUndefined()
        expect(provisioning.expirePreview).not.toHaveBeenCalled()
    })
})

describe('PreviewTtlCleanupService orphan GC', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        provisioning.findOrphanedPreviews.mockReturnValue(
            Effect.succeed([expired('3'), expired('4')])
        )
        provisioning.destroyPreview.mockImplementation(() => Effect.succeed({}))
    })

    it('destroys every preview nothing serves any more', async () => {
        await Effect.runPromise(service.runOrphanGc())

        expect(provisioning.destroyPreview).toHaveBeenCalledTimes(2)
        expect(provisioning.destroyPreview).toHaveBeenCalledWith(
            '3',
            'orphan_gc'
        )
        expect(provisioning.destroyPreview).toHaveBeenCalledWith(
            '4',
            'orphan_gc'
        )
        // Expiry is a different sweep: an orphan is already past serving, not past its TTL.
        expect(provisioning.expirePreview).not.toHaveBeenCalled()
    })

    it('carries on with the next orphan when one fails, and never fails its caller', async () => {
        provisioning.destroyPreview.mockImplementationOnce(
            () => Effect.fail(new Error('route gone')) as never
        )

        await expect(
            Effect.runPromise(service.runOrphanGc())
        ).resolves.toBeUndefined()
        expect(provisioning.destroyPreview).toHaveBeenCalledTimes(2)
    })

    it('does nothing when there are no orphans', async () => {
        provisioning.findOrphanedPreviews.mockReturnValue(Effect.succeed([]))

        await Effect.runPromise(service.runOrphanGc())

        expect(provisioning.destroyPreview).not.toHaveBeenCalled()
    })
})
