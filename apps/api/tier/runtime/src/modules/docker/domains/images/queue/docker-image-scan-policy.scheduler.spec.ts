import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it, vi } from 'vitest'

import type { EffectHostShape } from '@deployer/nest-effect'

import { DockerImageScansStore } from '../../../repositories/images/security/docker-image-scans.store'

import { DockerImageAutoScanListenerService } from './docker-image-auto-scan-listener.service'
import { startDockerImageScanPolicyScheduler } from './docker-image-scan-policy.scheduler'

import type {
    DockerImageScansStoreShape,
    ImageScanPolicy,
} from '../../../repositories/images/security/docker-image-scans.store'
import type { RescanPolicyPassResult } from './docker-image-auto-scan-listener.service'

function createHarness(options: {
    policy: ImageScanPolicy
    deleted?: number
    rescanResult?: RescanPolicyPassResult | Error
}) {
    const pruneHistory = vi.fn(() => Effect.succeed(options.deleted ?? 0))
    const readPolicy = vi.fn(() => Effect.succeed(options.policy))
    const runRescanPolicyPass = vi.fn(() =>
        options.rescanResult instanceof Error
            ? Promise.reject(options.rescanResult)
            : Promise.resolve(options.rescanResult ?? { checked: 0, queued: 0 })
    )

    let program:
        | Effect.Effect<
              void,
              never,
              DockerImageScansStore | DockerImageAutoScanListenerService
          >
        | undefined

    const host = {
        fork: (
            _label: string,
            effect: Effect.Effect<void, unknown, unknown>
        ) => {
            program = effect as Effect.Effect<
                void,
                never,
                DockerImageScansStore | DockerImageAutoScanListenerService
            >
            return () => Promise.resolve()
        },
    } as unknown as EffectHostShape

    const runOneTick = async () => {
        const scheduler = startDockerImageScanPolicyScheduler(host, {
            initialDelayMs: 1,
            tickMs: 60_000,
        })
        await Effect.runPromise(
            Effect.gen(function* () {
                const fiber = yield* Effect.forkChild(program!)
                yield* TestClock.adjust('1 millis')
                yield* Fiber.interrupt(fiber)
            }).pipe(
                Effect.provide(TestClock.layer()),
                Effect.provideService(DockerImageScansStore, {
                    pruneHistory,
                    readPolicy,
                } as unknown as DockerImageScansStoreShape),
                Effect.provideService(DockerImageAutoScanListenerService, {
                    runRescanPolicyPass,
                } as never)
            )
        )
        await scheduler.onModuleDestroy()
    }

    return { runOneTick, pruneHistory, readPolicy, runRescanPolicyPass }
}

const enabledPolicy: ImageScanPolicy = {
    rescanEnabled: true,
    rescanMaxAgeHours: 24,
    historyRetentionDays: 7,
    historyMaxEntriesPerImage: 10,
    updatedBy: null,
    updatedAt: null,
}

describe('docker image scan policy scheduler', () => {
    it('prunes history with the persisted policy and runs the rescan pass when enabled', async () => {
        const harness = createHarness({
            policy: enabledPolicy,
            deleted: 3,
            rescanResult: { checked: 5, queued: 2 },
        })

        await harness.runOneTick()

        expect(harness.readPolicy).toHaveBeenCalledOnce()
        expect(harness.pruneHistory).toHaveBeenCalledWith({
            now: expect.any(Date),
            retentionDays: 7,
            maxEntriesPerImage: 10,
        })
        expect(harness.runRescanPolicyPass).toHaveBeenCalledWith(enabledPolicy)
    })

    it('still prunes but skips the rescan pass when rescan is disabled', async () => {
        const harness = createHarness({
            policy: { ...enabledPolicy, rescanEnabled: false },
            deleted: 4,
        })

        await harness.runOneTick()

        expect(harness.pruneHistory).toHaveBeenCalledWith({
            now: expect.any(Date),
            retentionDays: 7,
            maxEntriesPerImage: 10,
        })
        expect(harness.runRescanPolicyPass).not.toHaveBeenCalled()
    })

    it('tolerates a failed rescan pass without losing the prune', async () => {
        const harness = createHarness({
            policy: enabledPolicy,
            deleted: 1,
            rescanResult: new Error('machine busy'),
        })

        await harness.runOneTick()

        expect(harness.pruneHistory).toHaveBeenCalledOnce()
        expect(harness.runRescanPolicyPass).toHaveBeenCalledOnce()
    })
})
