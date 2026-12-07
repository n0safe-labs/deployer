import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { DockerCleanupClientsPort } from '../docker-cleanup.ports'

import { DockerCleanupService } from './docker-cleanup.service'

const RUN_ID = '33333333-3333-4333-8333-333333333333'

function makeService(runtime: Record<string, unknown>) {
    const effectFor = vi.fn(() => ({ cleanup: runtime }))
    const service = provideTo(new DockerCleanupService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(DockerCleanupClientsPort, {
                effectFor,
            } as never)
        )
    )
    return { service, effectFor, runtime }
}

describe('the Docker-cleanup forwarding surface', () => {
    it('returns the runtime policy and status unchanged', async () => {
        const policy = { enabled: false }
        const status = { policy, running: false, lastRun: null }
        const runtime = {
            policy: vi.fn(() => Effect.succeed(policy)),
            status: vi.fn(() => Effect.succeed(status)),
        }
        const { service, effectFor } = makeService(runtime)

        await expect(
            Effect.runPromise(service.policy({}))
        ).resolves.toBe(policy)
        await expect(
            Effect.runPromise(service.status({}))
        ).resolves.toBe(status)

        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
        expect(runtime.policy).toHaveBeenCalledWith({})
        expect(runtime.status).toHaveBeenCalledWith({})
    })

    it('forwards a whole-policy replacement and a manual trigger', async () => {
        const policy = {
            enabled: true,
            dryRun: false,
            diskThresholdPercent: 80,
            minFreeBytes: null,
            intervalSeconds: 3600,
            minAgeHours: 24,
            danglingImagesOnly: true,
            scopes: {
                images: true,
                stoppedContainers: true,
                danglingVolumes: false,
                unusedNetworks: false,
                builderCache: true,
            },
            exclusions: ['deployer/'],
        }
        const trigger = {
            accepted: true,
            reason: null,
            run: null,
        }
        const runtime = {
            updatePolicy: vi.fn(() => Effect.succeed(policy)),
            run: vi.fn(() => Effect.succeed(trigger)),
        }
        const { service } = makeService(runtime)

        await expect(
            Effect.runPromise(service.updatePolicy(policy))
        ).resolves.toBe(policy)
        await expect(
            Effect.runPromise(service.run({ dryRun: true }))
        ).resolves.toBe(trigger)

        // The runtime route is body-only: the policy document is the whole input.
        expect(runtime.updatePolicy).toHaveBeenCalledWith(policy)
        expect(runtime.run).toHaveBeenCalledWith({ dryRun: true })
    })

    it('forwards the history page and one run detail', async () => {
        const runs = { items: [], nextCursor: null }
        const run = { id: RUN_ID, status: 'completed' }
        const runtime = {
            runs: vi.fn(() => Effect.succeed(runs)),
            runDetail: vi.fn(() => Effect.succeed(run)),
        }
        const { service } = makeService(runtime)

        await expect(
            Effect.runPromise(service.runs({ query: { limit: 20 } }))
        ).resolves.toBe(runs)
        await expect(
            Effect.runPromise(service.runDetail({ params: { id: RUN_ID } }))
        ).resolves.toBe(run)

        expect(runtime.runs).toHaveBeenCalledWith({ query: { limit: 20 } })
        expect(runtime.runDetail).toHaveBeenCalledWith({
            params: { id: RUN_ID },
        })
    })
})
