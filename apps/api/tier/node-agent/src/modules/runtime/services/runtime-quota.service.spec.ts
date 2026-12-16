import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    RateLimitUnavailableError,
    type UnixRateLimitInput,
} from '@deployer/effect-unix'

import {
    openRuntimeGovernanceStore,
    type RuntimeGovernanceStoreShape,
} from '../../../local/runtime-audit-store/runtime-audit-store'
import { openSqlite } from '../../../local/sqlite'

import {
    RUNTIME_QUOTA_DEFAULTS,
    RuntimeQuotaService,
    runtimeQuotaWorkloadKey,
    type RuntimeQuotaConfig,
} from './runtime-quota.service'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-quota-service-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const input = (
    overrides: Partial<UnixRateLimitInput> = {}
): UnixRateLimitInput => ({
    workloadId: 'wl-1',
    deploymentId: 'dep-1',
    serviceId: 'svc-api',
    projectId: 'proj-1',
    environment: 'production',
    node: 'node-1',
    method: 'GET',
    pathname: '/api/v1/meta',
    procedure: '/v1/meta',
    mutation: false,
    stream: false,
    requestId: 'req-1',
    ...overrides,
})

type Harness = {
    readonly dir: string
    readonly store: RuntimeGovernanceStoreShape
    readonly service: RuntimeQuotaService['Service']
    readonly now: () => number
    readonly advance: (ms: number) => void
}

async function start(
    options: {
        readonly config?: Partial<RuntimeQuotaConfig>
        readonly dir?: string
        readonly now?: number
    } = {}
): Promise<Harness> {
    const dir = options.dir ?? freshDir()
    let current = options.now ?? 1_700_000_000_000
    const now = () => current
    const store = await openRuntimeGovernanceStore(dir)
    const service = new RuntimeQuotaService.live(store, {
        config: options.config,
        now,
    })
    return {
        dir,
        store,
        service,
        now,
        advance: (ms) => {
            current += ms
        },
    }
}

describe('RuntimeQuotaService', () => {
    it('enforces the request rate window with retryAfterMs and recovers after it rolls', async () => {
        const harness = await start({
            config: {
                requestMax: 2,
                requestWindowMs: 1_000,
                maxConcurrency: 10,
            },
        })

        const first = await run(harness.service.check(input()))
        const second = await run(harness.service.check(input()))
        expect(first).toMatchObject({ allowed: true, remaining: 1 })
        expect(second).toMatchObject({ allowed: true, remaining: 0 })

        const refused = await run(harness.service.check(input()))
        expect(refused).toMatchObject({
            allowed: false,
            code: 'TOO_MANY_REQUESTS',
            message: 'Request rate limit exceeded',
        })
        if (refused.allowed) throw new Error('expected refusal')
        expect(refused.retryAfterMs).toBeGreaterThan(0)
        expect(refused.retryAfterMs).toBeLessThanOrEqual(1_000)

        harness.advance(1_001)
        const recovered = await run(harness.service.check(input()))
        expect(recovered).toMatchObject({ allowed: true })
        await run(harness.store.close())
    })

    it('persists mutation budget rows across reopen and resets them in the next window', async () => {
        const dir = freshDir()
        const config: Partial<RuntimeQuotaConfig> = {
            mutationMax: 2,
            mutationWindowMs: 60_000,
            requestMax: 100,
            maxConcurrency: 10,
        }
        const harness = await start({ dir, config, now: 1_000_000 })
        const mutation = input({
            mutation: true,
            method: 'POST',
            procedure: '/v1/write',
            pathname: '/api/v1/write',
        })

        const first = await run(harness.service.check(mutation))
        const second = await run(harness.service.check(mutation))
        expect(first.allowed).toBe(true)
        expect(second.allowed).toBe(true)
        if (first.allowed) {
            await run(
                harness.service.release({
                    ...mutation,
                    leaseId: first.leaseId,
                })
            )
        }
        if (second.allowed) {
            await run(
                harness.service.release({
                    ...mutation,
                    leaseId: second.leaseId,
                })
            )
        }

        const refused = await run(harness.service.check(mutation))
        expect(refused).toMatchObject({
            allowed: false,
            code: 'QUOTA_EXCEEDED',
            message: 'Mutation quota exceeded',
        })
        if (refused.allowed) throw new Error('expected refusal')
        expect(refused.retryAfterMs).toBe(20_000)
        await run(harness.store.close())

        const reopened = await start({ dir, config, now: 1_000_000 })
        const stillRefused = await run(reopened.service.check(mutation))
        expect(stillRefused).toMatchObject({
            allowed: false,
            code: 'QUOTA_EXCEEDED',
            message: 'Mutation quota exceeded',
        })
        reopened.advance(20_000)
        const nextWindow = await run(reopened.service.check(mutation))
        expect(nextWindow).toMatchObject({ allowed: true })
        await run(reopened.store.close())
    })

    it('acquires, refuses, releases and re-allows a concurrency slot', async () => {
        const harness = await start({
            config: {
                maxConcurrency: 1,
                leaseRetryAfterMs: 500,
                requestMax: 100,
            },
        })

        const first = await run(harness.service.check(input()))
        expect(first).toMatchObject({ allowed: true })
        if (!first.allowed) throw new Error('expected a granted lease')

        const refused = await run(harness.service.check(input()))
        expect(refused).toMatchObject({
            allowed: false,
            code: 'QUOTA_EXCEEDED',
            message: 'Concurrency quota exceeded',
            retryAfterMs: 500,
        })

        await run(
            harness.service.release({ ...input(), leaseId: first.leaseId })
        )
        // Releasing twice is harmless.
        await run(
            harness.service.release({ ...input(), leaseId: first.leaseId })
        )

        const again = await run(harness.service.check(input()))
        expect(again).toMatchObject({ allowed: true })
        await run(harness.store.close())
    })

    it('releases a lease when release is extracted unbound', async () => {
        const harness = await start({
            config: { maxConcurrency: 1, requestMax: 100 },
        })
        const first = await run(harness.service.check(input()))
        expect(first).toMatchObject({ allowed: true })
        if (!first.allowed) throw new Error('expected a granted lease')
        expect(await run(harness.service.check(input()))).toMatchObject({
            allowed: false,
            code: 'QUOTA_EXCEEDED',
        })

        const release = harness.service.release
        await run(release({ ...input(), leaseId: first.leaseId }))

        expect(await run(harness.service.check(input()))).toMatchObject({
            allowed: true,
        })
        await run(harness.store.close())
    })

    it('enforces the stream quota separately and releases it', async () => {
        const harness = await start({
            config: {
                maxStreams: 1,
                maxConcurrency: 1,
                leaseRetryAfterMs: 250,
                requestMax: 100,
            },
        })
        const stream = input({ stream: true, procedure: '/v1/logs/stream' })

        const first = await run(harness.service.check(stream))
        expect(first).toMatchObject({ allowed: true })
        if (!first.allowed) throw new Error('expected a stream lease')

        const refused = await run(harness.service.check(stream))
        expect(refused).toMatchObject({
            allowed: false,
            code: 'QUOTA_EXCEEDED',
            message: 'Stream quota exceeded',
            retryAfterMs: 250,
        })

        // Streams and non-stream requests use separate pools.
        const concurrent = await run(harness.service.check(input()))
        expect(concurrent).toMatchObject({ allowed: true })

        await run(
            harness.service.release({ ...stream, leaseId: first.leaseId })
        )
        const again = await run(harness.service.check(stream))
        expect(again).toMatchObject({ allowed: true })
        await run(harness.store.close())
    })

    it('isolates keys per workload and per deployment', async () => {
        const harness = await start({
            config: {
                maxConcurrency: 1,
                requestMax: 1,
                requestWindowMs: 60_000,
            },
        })

        const wl1 = input({ workloadId: 'wl-1', deploymentId: 'dep-1' })
        const wl2 = input({ workloadId: 'wl-2', deploymentId: 'dep-1' })
        const wl1OtherDeployment = input({
            workloadId: 'wl-1',
            deploymentId: 'dep-2',
        })

        const first = await run(harness.service.check(wl1))
        expect(first).toMatchObject({ allowed: true })
        // Same workload rate window is already spent.
        expect(await run(harness.service.check(wl1))).toMatchObject({
            allowed: false,
            code: 'TOO_MANY_REQUESTS',
        })
        // Different workload/deployment keys are independent.
        expect(await run(harness.service.check(wl2))).toMatchObject({
            allowed: true,
        })
        expect(
            await run(harness.service.check(wl1OtherDeployment))
        ).toMatchObject({ allowed: true })

        // A lease id cannot be released under another workload's key.
        if (!first.allowed) throw new Error('expected a granted lease')
        const wl1Input = input({
            workloadId: 'wl-1',
            deploymentId: 'dep-1',
        })
        await run(
            harness.service.release({
                ...wl1Input,
                workloadId: 'wl-2',
                leaseId: first.leaseId,
            })
        )
        await run(
            harness.service.release({ ...wl1Input, leaseId: first.leaseId })
        )
        await run(harness.store.close())
    })

    it('fails closed with typed RateLimitUnavailableError when the store fails', async () => {
        const harness = await start()
        await run(harness.store.close())

        const failure = await run(
            harness.service.check(input()).pipe(Effect.flip)
        )
        expect(failure).toBeInstanceOf(RateLimitUnavailableError)
        expect(failure).toMatchObject({
            status: 503,
            code: 'RATE_LIMIT_UNAVAILABLE',
            message: 'The rate limiter is unavailable',
        })
        const releaseFailure = await run(
            harness.service
                .release({ ...input(), leaseId: 'lease-1' })
                .pipe(Effect.flip)
        )
        expect(releaseFailure).toBeInstanceOf(RateLimitUnavailableError)
    })

    it('stores only workload-keyed quota rows and never token/header/body secrets', async () => {
        const harness = await start({
            config: { mutationMax: 10, requestMax: 10, maxConcurrency: 10 },
        })
        const dangerous = {
            ...input({
                mutation: true,
                method: 'POST',
                procedure: '/v1/write',
                pathname: '/api/v1/write',
            }),
            authorization: 'Bearer super-secret-token',
            token: 'super-secret-token',
            body: 'super-secret-body',
            headers: { cookie: 'session=secret' },
        } as unknown as UnixRateLimitInput

        const decision = await run(harness.service.check(dangerous))
        expect(decision.allowed).toBe(true)
        if (!decision.allowed) throw new Error('expected allowed')
        await run(
            harness.service.release({
                ...dangerous,
                leaseId: decision.leaseId,
            })
        )
        await run(harness.store.close())

        const handle = await openSqlite(
            join(harness.dir, 'runtime-governance.db')
        )
        const budgetRows = handle
            .prepare(
                'SELECT workload_key, kind, count FROM runtime_quota_budgets'
            )
            .all()
        const leaseRows = handle
            .prepare(
                'SELECT lease_id, workload_key, kind FROM runtime_quota_leases'
            )
            .all()
        const leaseColumns = handle
            .prepare('PRAGMA table_info(runtime_quota_leases)')
            .all() as { name: string }[]
        handle.close()

        const serialized = JSON.stringify({ budgetRows, leaseRows })
        expect(budgetRows).toHaveLength(1)
        expect(leaseRows).toHaveLength(0)
        expect(budgetRows[0]).toMatchObject({
            workload_key: runtimeQuotaWorkloadKey({
                workloadId: 'wl-1',
                deploymentId: 'dep-1',
            }),
        })
        expect(serialized).not.toContain('super-secret-token')
        expect(serialized).not.toContain('super-secret-body')
        expect(serialized).not.toContain('session=secret')
        expect(leaseColumns.map((column) => column.name)).toEqual([
            'lease_id',
            'workload_key',
            'kind',
            'acquired_at',
        ])
        // The default config is exported and sane.
        expect(RUNTIME_QUOTA_DEFAULTS.requestWindowMs).toBeGreaterThan(0)
    })
})
