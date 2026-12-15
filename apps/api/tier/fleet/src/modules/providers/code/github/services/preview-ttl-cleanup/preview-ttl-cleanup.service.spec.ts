import { Effect, Fiber } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type { EffectHostShape } from '@deployer/nest-effect'

import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
} from '../deployment-trigger/deployment-trigger.gateway'
import {
    PreviewProvisioningService,
    type PreviewProvisioningServiceShape,
} from '../preview-provisioning/preview-provisioning.service'

import {
    PreviewTtlCleanupService,
    startPreviewTtlCleanup,
} from './preview-ttl-cleanup.service'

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

/** A host that records the program instead of running it, so the loop can be started on demand. */
function fakeHost() {
    const forks: { label: string; effect: unknown }[] = []
    const stop = vi.fn(() => Promise.resolve())
    const host = {
        fork: vi.fn((label: string, effect: unknown) => {
            forks.push({ label, effect })
            return stop
        }),
    } as unknown as EffectHostShape
    return { host, forks, stop }
}

/**
 * Run a forked loop until `done()` holds (or `ceilingMs` passes), then interrupt it as shutdown would.
 *
 * Waits for the CONDITION instead of sleeping a fixed real-time slice and counting calls: that is a race with whatever else
 * the machine is doing, and a test that passes alone and fails in the suite proves nothing. `ceilingMs` only bounds a loop
 * that really is stuck — and is the whole window for the one assertion about something NOT happening.
 */
async function runUntil(
    effect: unknown,
    done: () => boolean,
    ceilingMs = 5_000
): Promise<void> {
    const fiber = Effect.runFork(
        (effect as Effect.Effect<void, never, PreviewTtlCleanupService>).pipe(
            Effect.provideService(PreviewTtlCleanupService, service)
        )
    )
    const deadline = Date.now() + ceilingMs
    while (!done() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 5))
    }
    await Effect.runPromise(Fiber.interrupt(fiber))
}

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

describe('startPreviewTtlCleanup', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        provisioning.findExpiredPreviews.mockReturnValue(
            Effect.succeed([expired('1')])
        )
        provisioning.expirePreview.mockImplementation(() => Effect.succeed({}))
    })

    it('forks one labelled program per sweep on the host and stops them when the module is destroyed', async () => {
        const { host, forks, stop } = fakeHost()
        const handle = startPreviewTtlCleanup(host, 1_000)

        expect(forks.map((fork) => fork.label)).toEqual([
            'fleet/preview-ttl-cleanup',
            'fleet/preview-orphan-gc',
        ])

        await handle.onModuleDestroy()
        expect(stop).toHaveBeenCalledTimes(2)
    })

    it('runs the cleanup on every tick until the fiber is interrupted', async () => {
        const { host, forks } = fakeHost()
        startPreviewTtlCleanup(host, 5, 0)

        await runUntil(
            forks[0]?.effect,
            () => provisioning.findExpiredPreviews.mock.calls.length > 1
        )

        expect(
            provisioning.findExpiredPreviews.mock.calls.length
        ).toBeGreaterThan(1)
    })

    it('collects orphans from the second fiber, independently of the TTL cadence', async () => {
        provisioning.findOrphanedPreviews.mockReturnValue(
            Effect.succeed([expired('9')])
        )
        const { host, forks } = fakeHost()
        startPreviewTtlCleanup(host, 5, 0)

        await runUntil(
            forks[1]?.effect,
            () => provisioning.findOrphanedPreviews.mock.calls.length > 0
        )

        expect(provisioning.findOrphanedPreviews).toHaveBeenCalledTimes(1)
        expect(provisioning.destroyPreview).toHaveBeenCalledWith(
            '9',
            'orphan_gc'
        )
    })

    it('survives a run that fails, and tries again on the next tick', async () => {
        provisioning.findExpiredPreviews.mockReturnValue(
            Effect.fail(new Error('db down')) as never
        )
        const { host, forks } = fakeHost()
        startPreviewTtlCleanup(host, 5, 0)

        await runUntil(
            forks[0]?.effect,
            () => provisioning.findExpiredPreviews.mock.calls.length > 1
        )

        // A loop that died on the first failure would have run exactly once.
        expect(
            provisioning.findExpiredPreviews.mock.calls.length
        ).toBeGreaterThan(1)
    })

    it('does not run before the startup delay, so the context is populated when it does', async () => {
        const { host, forks } = fakeHost()
        startPreviewTtlCleanup(host, 5, 10_000)

        // Nothing is expected: give a loop that wrongly ignored the delay a real window to show itself.
        await runUntil(forks[0]?.effect, () => false, 100)

        expect(provisioning.findExpiredPreviews).not.toHaveBeenCalled()
    })
})
