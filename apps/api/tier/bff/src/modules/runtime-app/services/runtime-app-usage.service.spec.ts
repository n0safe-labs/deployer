import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { RuntimeAppUsageQuery } from '@deployer/bff-contracts/modules/runtime-app'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    currentOrganizationId,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeAppUsageRepository,
    type RuntimeAppUsageFilter,
    type RuntimeAppUsageRepositoryShape,
} from '../repositories/runtime-app-usage.repository'

import { RuntimeAppUsageService } from './runtime-app-usage.service'

import type { RuntimeAppUsageRow } from '../runtime-app-usage.model'

const ORG = currentOrganizationId()
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const SERVICE_ID = '33333333-3333-4333-8333-333333333333'
const NOW = new Date('2026-12-15T12:00:00.000Z')

const row = (
    overrides: Partial<RuntimeAppUsageRow> = {}
): RuntimeAppUsageRow => ({
    organizationId: ORG,
    bucketStart: new Date('2026-12-15T11:59:00.000Z'),
    requests: 4,
    mutations: 1,
    streamOpens: 0,
    rateLimitRefusals: 0,
    bytesIn: 100,
    bytesOut: 200,
    serviceId: SERVICE_ID,
    projectId: null,
    ...overrides,
})

function makeService(
    listSamples: (
        input: RuntimeAppUsageFilter
    ) => Effect.Effect<readonly RuntimeAppUsageRow[], StorageFailure>
) {
    const repository: RuntimeAppUsageRepositoryShape = {
        listSamples: vi.fn(listSamples),
    }
    const service = new RuntimeAppUsageService.live({ now: () => NOW })
    const run = <A, E>(
        effect: Effect.Effect<A, E, RuntimeAppUsageRepository | DatabasePort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    RuntimeAppUsageRepository,
                    repository as never
                ),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
        )
    return { repository, service, run }
}

describe('RuntimeAppUsageService.get', () => {
    it('passes the request tenant and range start to the repository', async () => {
        const { repository, service, run } = makeService(() =>
            Effect.succeed([row()])
        )
        const query: RuntimeAppUsageQuery = {
            range: '24h',
            projectId: PROJECT_ID,
            serviceId: SERVICE_ID,
        }

        const screen = await run(service.get(query))

        expect(repository.listSamples).toHaveBeenCalledWith({
            organizationId: ORG,
            from: new Date('2026-12-14T12:00:00.000Z'),
            projectId: PROJECT_ID,
            serviceId: SERVICE_ID,
        })
        expect(screen.totals?.requests).toBe(4)
    })

    it('reads the tenant from the request context, not a shared constant', async () => {
        const { repository, service, run } = makeService(() =>
            Effect.succeed([
                row({ organizationId: 'other-org', requests: 50 }),
                row({ requests: 2 }),
            ])
        )

        const screen = await runWithTenant('other-org', () =>
            run(service.get({ range: '1h' }))
        )

        expect(repository.listSamples).toHaveBeenCalledWith({
            organizationId: 'other-org',
            from: new Date('2026-12-15T11:00:00.000Z'),
        })
        expect(screen.totals?.requests).toBe(50)
    })

    it('filters foreign rows even when the repository leaks them', async () => {
        const { service, run } = makeService(() =>
            Effect.succeed([
                row({ requests: 4 }),
                row({ organizationId: 'foreign-org', requests: 99 }),
            ])
        )

        const screen = await run(service.get({ range: '24h' }))

        expect(screen.totals?.requests).toBe(4)
        expect(screen.sampleCount).toBe(1)
    })

    it('keeps an empty result honest: null totals and unknown quota usage', async () => {
        const { service, run } = makeService(() => Effect.succeed([]))

        const screen = await run(service.get({ range: '7d' }))

        expect(screen.series).toEqual([])
        expect(screen.totals).toBeNull()
        expect(screen.sampleCount).toBe(0)
        expect(screen.quota.used.requests).toBeNull()
        expect(screen.quota.remaining.mutations).toBeNull()
    })

    it('maps a store failure to a typed unavailable error', async () => {
        const { service, run } = makeService(() =>
            Effect.fail(new StorageFailure({ cause: new Error('down') }))
        )

        await expect(run(service.get({ range: '24h' }))).rejects.toMatchObject({
            _tag: 'RuntimeAppUsageUnavailableError',
            kind: 'dependency_missing',
        })
    })
})
