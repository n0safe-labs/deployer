import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    ReleaseInsightGrouping,
    ReleaseInsights,
} from '@deployer/bff-contracts'

import { ReleasesClientsPort } from '@/modules/releases/releases.clients.port'
import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { ReleaseInsightsService } from './release-insights.service'

/**
 * Release insights: the one window both sources answer on, and how each absence
 * is reported.
 *
 * Identity owns the series, totals and the service/project fold; the runtime owns the
 * marker lane and the environment/status/day fold. These cases pin the BFF's decisions:
 * the same `from`/`to` for both reads, the grouping each source actually supports, a
 * name read once per service, and `notChecked` naming exactly what did not answer.
 */

const SERVICE_A = '11111111-1111-4111-8111-111111111111'
const SERVICE_B = '22222222-2222-4222-8222-222222222222'
const DEPLOY_A = '33333333-3333-4333-8333-333333333333'
const ROLLBACK_A = '44444444-4444-4444-8444-444444444444'

const DAY_MS = 24 * 60 * 60 * 1_000

const bucket = (overrides: Record<string, unknown> = {}) => ({
    timestamp: '2026-12-10T00:00:00.000Z',
    deploymentsCount: 2,
    successRate: 50,
    averageDeployTime: 1_000,
    failureReasons: [{ reason: 'build failed', count: 1 }],
    rollbackCount: 1,
    ...overrides,
})

const metrics = (overrides: Record<string, unknown> = {}) => ({
    data: [bucket()],
    timeRange: '7d',
    granularity: 'day',
    dataSource: 'deployments',
    breakdown: [
        { key: SERVICE_A, deploymentsCount: 2, rollbackCount: 1 },
        { key: SERVICE_B, deploymentsCount: 1, rollbackCount: 0 },
    ],
    previous: { deploymentsCount: 2, rollbackCount: 0, successRate: 50 },
    ...overrides,
})

const summary = (overrides: Record<string, unknown> = {}) => ({
    from: new Date('2026-12-01T00:00:00.000Z'),
    to: new Date('2026-12-08T00:00:00.000Z'),
    groupBy: 'status',
    breakdown: [{ key: 'success', deployments: 2, rollbacks: 1 }],
    events: [
        {
            id: DEPLOY_A,
            kind: 'deploy',
            at: new Date('2026-12-07T10:00:00.000Z'),
            outcome: 'success',
            deploymentId: DEPLOY_A,
            serviceId: SERVICE_A,
            environment: 'production',
        },
        {
            id: ROLLBACK_A,
            kind: 'rollback',
            at: new Date('2026-12-06T10:00:00.000Z'),
            outcome: 'completed',
            deploymentId: DEPLOY_A,
            serviceId: SERVICE_A,
            environment: 'production',
        },
    ],
    eventsTruncated: false,
    ...overrides,
})

type ServiceRecord = { name: string }

function makeService(
    answers: {
        metrics?: Effect.Effect<unknown, unknown>
        summary?: Effect.Effect<unknown, unknown>
        findService?: (
            id: string
        ) => Effect.Effect<ServiceRecord | null, unknown>
    } = {}
) {
    const getDeploymentMetrics = vi.fn(
        (_input: { query: unknown }) =>
            answers.metrics ?? Effect.succeed(metrics())
    )
    const windowSummary = vi.fn(
        (_input: {
            query: {
                from: Date
                to: Date
                groupBy: string
                markerLimit: number
            }
        }) => answers.summary ?? Effect.succeed(summary())
    )
    const findService = vi.fn(
        (id: string) =>
            answers.findService?.(id) ??
            Effect.succeed({ name: `svc-${id.slice(0, 4)}` })
    )
    const service = provideTo(new ReleaseInsightsService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(ScreenReadService, {
                findService,
            } as unknown as ScreenReadService['Service']),
            Effect.provideService(ReleasesClientsPort, {
                effectFor: (source: string) =>
                    source === 'identity'
                        ? { getDeploymentMetrics }
                        : { windowSummary },
            } as unknown as ReleasesClientsPort['Service'])
        )
    )
    const handle = service as unknown as {
        get: (
            range: ReleaseInsights['range'],
            grouping: ReleaseInsightGrouping
        ) => Effect.Effect<ReleaseInsights, unknown>
    }
    return {
        service: handle,
        getDeploymentMetrics,
        windowSummary,
        findService,
    }
}

describe('window', () => {
    it('passes the same from/to to the runtime and asks each source for a grouping it supports', async () => {
        const { service, getDeploymentMetrics, windowSummary } = makeService()

        const answer = await Effect.runPromise(service.get('7d', 'project'))

        expect(getDeploymentMetrics.mock.calls[0]?.[0].query).toMatchObject({
            timeRange: '7d',
            groupBy: 'project',
            compare: 'previous',
        })
        const runtimeQuery = windowSummary.mock.calls[0]?.[0].query
        expect(runtimeQuery?.groupBy).toBe('status')
        expect(runtimeQuery?.markerLimit).toBe(300)
        if (runtimeQuery === undefined) {
            throw new Error('expected a runtime window query')
        }
        expect(runtimeQuery.to.getTime() - runtimeQuery.from.getTime()).toBe(
            7 * DAY_MS
        )
        expect(answer.grouping).toBe('project')
    })
})

describe('groupings', () => {
    it('names a service breakdown and still reads the marker lane', async () => {
        const { service, windowSummary } = makeService()

        const answer = await Effect.runPromise(service.get('7d', 'service'))

        expect(answer.breakdown).toEqual([
            { key: SERVICE_A, label: 'svc-1111', releases: 2, rollbacks: 1 },
            { key: SERVICE_B, label: 'svc-2222', releases: 1, rollbacks: 0 },
        ])
        expect(answer.events).toHaveLength(2)
        expect(windowSummary).toHaveBeenCalledTimes(1)
    })

    it('folds environment from the runtime and labels its events once per service', async () => {
        const { service, getDeploymentMetrics, windowSummary, findService } =
            makeService({
                summary: Effect.succeed(
                    summary({
                        groupBy: 'environment',
                        breakdown: [
                            {
                                key: 'production',
                                deployments: 3,
                                rollbacks: 1,
                            },
                        ],
                    })
                ),
            })

        const answer = await Effect.runPromise(service.get('7d', 'environment'))

        expect(answer.breakdown).toEqual([
            {
                key: 'production',
                label: 'production',
                releases: 3,
                rollbacks: 1,
            },
        ])
        expect(windowSummary.mock.calls[0]?.[0].query.groupBy).toBe(
            'environment'
        )
        expect(getDeploymentMetrics.mock.calls[0]?.[0].query).toMatchObject({
            groupBy: 'service',
        })
        // Newest first, in the runtime's own order.
        expect(answer.events.map((event) => event.kind)).toEqual([
            'deploy',
            'rollback',
        ])
        expect(answer.events.every((event) => event.label === 'svc-1111')).toBe(
            true
        )
        // Two events, one service: the name is read once.
        expect(findService).toHaveBeenCalledTimes(1)
    })

    it('keeps the id as the label when the service read fails', async () => {
        const { service } = makeService({
            findService: () => Effect.fail(new Error('projects down')),
        })

        const answer = await Effect.runPromise(service.get('7d', 'status'))

        expect(answer.events.map((event) => event.label)).toEqual([
            SERVICE_A,
            SERVICE_A,
        ])
        expect(answer.notChecked).toEqual([])
    })
})

describe('notChecked', () => {
    it('reports analytics, and keeps every empty lane, when identity has no source', async () => {
        const { service, windowSummary } = makeService({
            metrics: Effect.succeed(
                metrics({ dataSource: 'unavailable', data: [] })
            ),
        })

        const answer = await Effect.runPromise(service.get('7d', 'status'))

        expect(answer.notChecked).toEqual(['analytics'])
        expect(answer.totals).toBeNull()
        expect(answer.series).toEqual([])
        expect(answer.breakdown).toEqual([])
        expect(answer.events).toEqual([])
        expect(answer.eventsTruncated).toBe(false)
        expect(answer.grouping).toBe('status')
        // The marker lane is still attempted: one dead source does not skip the other.
        expect(windowSummary).toHaveBeenCalledTimes(1)
    })

    it('reports events and leaves the runtime-owned breakdown empty when the runtime fails', async () => {
        const { service } = makeService({
            summary: Effect.fail(new Error('runtime down')),
        })

        const answer = await Effect.runPromise(service.get('7d', 'status'))

        expect(answer.notChecked).toEqual(['events'])
        expect(answer.breakdown).toEqual([])
        expect(answer.events).toEqual([])
        expect(answer.eventsTruncated).toBe(false)
        expect(answer.totals?.releases).toBe(2)
    })

    it('reports both when neither source answers', async () => {
        const { service } = makeService({
            metrics: Effect.fail(new Error('identity down')),
            summary: Effect.fail(new Error('runtime down')),
        })

        const answer = await Effect.runPromise(service.get('7d', 'service'))

        expect(answer.notChecked).toEqual(['analytics', 'events'])
    })
})
