import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { ProcessEnginePort } from './runtime-app.g04.engine'
import {
    InMemoryRuntimeAppGcRepository,
    RuntimeAppGcRepository,
} from './runtime-app.gc.repository'
import { RuntimeAppGcService } from './runtime-app.gc.service'
import {
    RUNTIME_APP_GC_DEFAULT_BATCH_LIMIT,
    RUNTIME_APP_GC_DEFAULT_EVENT_RETENTION_HOURS,
    RUNTIME_APP_GC_DEFAULT_INTERVAL_MS,
    RUNTIME_APP_GC_DEFAULT_LEASE_MS,
    RUNTIME_APP_GC_DEFAULT_MAX_BATCHES,
    resolveRuntimeAppGcConfig,
} from './runtime-app.gc.rules'
import { RuntimeAppGcWorker } from './runtime-app.gc.worker'
import {
    GC_NOW,
    makeGcEngine,
    makeProcess,
} from './runtime-app.gc.test-helpers'

function makeWorkerWorld(
    options: {
        readonly env?: Record<string, string | undefined>
        readonly seed?: ConstructorParameters<
            typeof InMemoryRuntimeAppGcRepository
        >[0]
        readonly now?: Date
    } = {}
) {
    const repo = new InMemoryRuntimeAppGcRepository(options.seed ?? {})
    const engine = makeGcEngine()
    const now = options.now ?? GC_NOW
    const service = new RuntimeAppGcService.live({
        now: () => now,
        env: {},
    })
    const worker = new RuntimeAppGcWorker.live({
        env: options.env ?? {},
        now: () => now,
        workerId: 'worker-1',
    })
    const context = Context.empty().pipe(
        Context.add(RuntimeAppGcRepository, repo),
        Context.add(RuntimeAppGcService, service),
        Context.add(ProcessEnginePort, engine as never)
    )
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            (effect as Effect.Effect<A, E, never>).pipe(
                Effect.provide(context as never)
            )
        )
    return { repo, engine, service, worker, run }
}

describe('RuntimeAppGc worker config', () => {
    it('resolves defaults and clamps batch limit, accepting explicit false only for enabled', () => {
        expect(resolveRuntimeAppGcConfig({})).toEqual({
            enabled: true,
            intervalMs: RUNTIME_APP_GC_DEFAULT_INTERVAL_MS,
            batchLimit: RUNTIME_APP_GC_DEFAULT_BATCH_LIMIT,
            maxBatches: RUNTIME_APP_GC_DEFAULT_MAX_BATCHES,
            leaseMs: RUNTIME_APP_GC_DEFAULT_LEASE_MS,
            eventRetentionHours: RUNTIME_APP_GC_DEFAULT_EVENT_RETENTION_HOURS,
        })
        expect(
            resolveRuntimeAppGcConfig({
                RUNTIME_APP_GC_ENABLED: 'false',
                RUNTIME_APP_GC_INTERVAL_MS: '120000',
                RUNTIME_APP_GC_BATCH_LIMIT: '5000',
                RUNTIME_APP_GC_MAX_BATCHES: '4',
                RUNTIME_APP_GC_LEASE_MS: '5000',
                RUNTIME_APP_GC_EVENT_RETENTION_HOURS: '24',
            })
        ).toEqual({
            enabled: false,
            intervalMs: 120_000,
            batchLimit: 1000,
            maxBatches: 4,
            leaseMs: 5000,
            eventRetentionHours: 24,
        })
        expect(
            resolveRuntimeAppGcConfig({
                RUNTIME_APP_GC_ENABLED: 'no',
                RUNTIME_APP_GC_INTERVAL_MS: 'bad',
                RUNTIME_APP_GC_BATCH_LIMIT: '0',
            })
        ).toMatchObject({
            enabled: true,
            intervalMs: RUNTIME_APP_GC_DEFAULT_INTERVAL_MS,
            batchLimit: RUNTIME_APP_GC_DEFAULT_BATCH_LIMIT,
        })
    })
})

describe('RuntimeAppGcWorker tick', () => {
    it('claims the lease, runs a scheduled GC pass and releases the lease', async () => {
        const world = makeWorkerWorld({
            seed: {
                processes: [
                    makeProcess({ expiresAt: new Date(GC_NOW.getTime() - 1) }),
                ],
            },
        })
        const result = await world.run(world.worker.tick({ now: GC_NOW }))
        expect(result.ran).toBe(true)
        expect(result.error).toBeNull()
        expect(result.run?.trigger).toBe('scheduled')
        expect(result.run?.status).toBe('succeeded')
        expect(result.run?.processesExpired).toBe(1)
        expect(world.repo.state.runs).toHaveLength(1)
        expect(world.repo.state.state.leaseOwner).toBeNull()
        expect(world.repo.state.state.lastRunAt?.getTime()).toBe(
            GC_NOW.getTime()
        )
    })

    it('skips while another runner holds the lease', async () => {
        const world = makeWorkerWorld()
        world.repo.state.state = {
            ...world.repo.state.state,
            leaseOwner: 'peer',
            leaseExpiresAt: new Date(GC_NOW.getTime() + 30_000),
        }
        const result = await world.run(world.worker.tick({ now: GC_NOW }))
        expect(result).toMatchObject({
            ran: false,
            skipped: true,
            reason: 'gc_lease_held',
            run: null,
            error: null,
        })
        expect(world.repo.state.runs).toHaveLength(0)
        expect(world.repo.state.state.leaseOwner).toBe('peer')
    })

    it('returns skipped disabled without claiming the lease when disabled', async () => {
        const world = makeWorkerWorld({
            env: { RUNTIME_APP_GC_ENABLED: 'false' },
        })
        const result = await world.run(world.worker.tick({ now: GC_NOW }))
        expect(result).toEqual({
            ran: false,
            skipped: true,
            reason: 'disabled',
            run: null,
            error: null,
        })
        expect(world.repo.state.state.leaseOwner).toBeNull()
        await expect(world.run(world.worker.run())).resolves.toBeUndefined()
    })

    it('logs and returns tick errors without throwing and releases the lease', async () => {
        const world = makeWorkerWorld()
        world.repo.state.failSelectors.add('listExpiredProcesses')
        const result = await world.run(world.worker.tick({ now: GC_NOW }))
        expect(result.ran).toBe(false)
        expect(result.error).toContain('runtime_store_unavailable')
        expect(world.repo.state.state.leaseOwner).toBeNull()

        world.repo.state.failSelectors.delete('listExpiredProcesses')
        world.repo.state.failSelectors.add('claimLease')
        const claimFailed = await world.run(world.worker.tick({ now: GC_NOW }))
        expect(claimFailed.ran).toBe(false)
        expect(claimFailed.error).toBeTruthy()
    })
})
