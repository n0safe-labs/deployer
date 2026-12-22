import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { TracesSearchQuery } from '@deployer/bff-contracts/modules/traces/traces'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    currentOrganizationId,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    TracesRepository,
    type TracesRepositoryShape,
} from './traces.repository'
import { type StoredTraceSpan, type TraceSearchFilters } from './traces.rules'
import { TracesService } from './traces.service'

const ORG = currentOrganizationId()
const OTHER_ORG = 'other-org'
const NOW = new Date('2026-12-16T12:00:00.000Z')
const TRACE_A = 'a'.repeat(32)
const TRACE_B = 'b'.repeat(32)
const FAILURE = new StorageFailure({ cause: new Error('db down') })

type OrgSpan = StoredTraceSpan & { readonly organizationId: string }

function span(
    organizationId: string,
    overrides: Partial<StoredTraceSpan> = {}
): OrgSpan {
    return {
        organizationId,
        traceId: TRACE_A,
        spanId: 'c'.repeat(16),
        parentSpanId: null,
        name: 'GET /checkout',
        serviceName: 'api',
        kind: 'server',
        status: 'ok',
        startedAt: new Date('2026-12-16T11:59:00.000Z'),
        endedAt: new Date('2026-12-16T11:59:00.120Z'),
        attributes: { 'http.method': 'GET' },
        resourceAttributes: { 'service.name': 'api' },
        ...overrides,
    }
}

const QUERY: TracesSearchQuery = {
    service: null,
    serviceId: null,
    projectId: null,
    status: null,
    attributeKey: null,
    attributeValue: null,
    traceId: null,
    from: null,
    to: null,
    window: null,
    limit: 50,
}

function matchesFilters(
    row: OrgSpan,
    filters: TraceSearchFilters,
    organizationId: string
): boolean {
    if (row.organizationId !== organizationId) return false
    if (filters.service !== null && row.serviceName !== filters.service)
        return false
    if (filters.status !== null && row.status !== filters.status) return false
    if (filters.traceId !== null && row.traceId !== filters.traceId)
        return false
    if (
        filters.attributeKey !== null &&
        filters.attributeValue !== null &&
        (row.attributes[filters.attributeKey] ??
            row.resourceAttributes[filters.attributeKey] ??
            '') !== filters.attributeValue
    ) {
        return false
    }
    if (row.startedAt < filters.from || row.startedAt > filters.to) return false
    return true
}

function makeService(seed: {
    readonly rows?: readonly OrgSpan[]
    readonly fail?: boolean
}) {
    const rows = seed.rows ?? []
    const checkStore = vi.fn(() =>
        seed.fail === true ? Effect.fail(FAILURE) : Effect.succeed(undefined)
    )
    const search = vi.fn((filters: TraceSearchFilters) => {
        if (seed.fail === true) return Effect.fail(FAILURE)
        const organizationId = currentOrganizationId()
        const matching = rows.filter((row) =>
            matchesFilters(row, filters, organizationId)
        )
        const traceIds = [...new Set(matching.map((row) => row.traceId))].slice(
            0,
            filters.limit
        )
        const candidates = rows.filter(
            (row) =>
                row.organizationId === organizationId &&
                traceIds.includes(row.traceId)
        )
        return Effect.succeed({
            traces: traceIds.map((traceId) => ({
                traceId,
                rootName:
                    candidates.find((row) => row.traceId === traceId)?.name ??
                    '',
                rootServiceName: 'api',
                startedAt: '2026-12-16T11:59:00.000Z',
                durationMs: 120,
                spanCount: candidates.filter((row) => row.traceId === traceId)
                    .length,
                errorCount: 0,
            })),
            truncated: matching.length > filters.limit,
        })
    })
    const get = vi.fn((traceId: string) => {
        if (seed.fail === true) return Effect.fail(FAILURE)
        const organizationId = currentOrganizationId()
        return Effect.succeed(
            rows.filter(
                (row) =>
                    row.organizationId === organizationId &&
                    row.traceId === traceId
            )
        )
    })
    const repository: TracesRepositoryShape = {
        checkStore,
        search,
        get,
    }
    const service = new TracesService.live({ now: () => NOW })
    const run = <A, E>(
        effect: Effect.Effect<A, E, TracesRepository | DatabasePort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(TracesRepository, repository as never),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
        )
    return { service, run, checkStore, search, get }
}

describe('TracesService status', () => {
    it('reports available with a checked timestamp when the store answers', async () => {
        const { service, run } = makeService({})
        await expect(run(service.status())).resolves.toEqual({
            store: 'persisted_otlp',
            available: true,
            error: null,
            checkedAt: NOW.toISOString(),
        })
    })

    it('reports unavailable with a bounded error when the store fails, never pretending empty', async () => {
        const { service, run } = makeService({ fail: true })
        const status = await run(service.status())
        expect(status).toMatchObject({
            store: 'persisted_otlp',
            available: false,
            checkedAt: NOW.toISOString(),
        })
        expect(status.error).toContain('unavailable')
    })
})

describe('TracesService search', () => {
    it('normalizes filters and returns summaries with honest availability', async () => {
        const { service, run, search } = makeService({
            rows: [
                span(ORG),
                span(ORG, { traceId: TRACE_B, spanId: 'd'.repeat(16) }),
            ],
        })
        const result = await run(
            service.search({
                ...QUERY,
                service: 'api',
                attributeKey: 'http.method',
                attributeValue: 'GET',
                window: '24h',
                limit: 10,
            })
        )
        expect(search).toHaveBeenCalledWith({
            service: 'api',
            serviceId: null,
            projectId: null,
            status: null,
            attributeKey: 'http.method',
            attributeValue: 'GET',
            traceId: null,
            from: new Date('2026-12-15T12:00:00.000Z'),
            to: NOW,
            limit: 10,
        })
        expect(result.status).toEqual({
            store: 'persisted_otlp',
            available: true,
            error: null,
            checkedAt: NOW.toISOString(),
        })
        expect(result.traces).toHaveLength(2)
        expect(result.truncated).toBe(false)
    })

    it('returns an honest empty result for an available store with no matches', async () => {
        const { service, run } = makeService({ rows: [] })
        const result = await run(service.search(QUERY))
        expect(result.status.available).toBe(true)
        expect(result.traces).toEqual([])
        expect(result.truncated).toBe(false)
    })

    it('maps repository failures to typed TracesStoreUnavailableError', async () => {
        const { service, run } = makeService({ fail: true })
        await expect(run(service.search(QUERY))).rejects.toMatchObject({
            _tag: 'TracesStoreUnavailableError',
            kind: 'dependency_missing',
            reason: 'The store is unavailable.',
        })
    })

    it('scopes rows by active tenant via runWithTenant (cross-tenant isolation)', async () => {
        const { service, run } = makeService({
            rows: [
                span(ORG),
                span(OTHER_ORG, {
                    traceId: TRACE_B,
                    spanId: 'd'.repeat(16),
                    name: 'foreign span',
                }),
            ],
        })
        const own = await run(service.search(QUERY))
        expect(own.traces.map((trace) => trace.traceId)).toEqual([TRACE_A])

        const foreign = await runWithTenant(OTHER_ORG, () =>
            run(service.search(QUERY))
        )
        expect(foreign.traces.map((trace) => trace.traceId)).toEqual([TRACE_B])
        expect(foreign.traces[0]?.rootName).toBe('foreign span')
    })
})

describe('TracesService get', () => {
    it('returns detail spans compatible with the trace explorer waterfall', async () => {
        const { service, run, get } = makeService({
            rows: [
                span(ORG),
                span(ORG, {
                    spanId: 'e'.repeat(16),
                    parentSpanId: 'c'.repeat(16),
                    name: 'SELECT',
                    serviceName: 'db',
                    status: 'error',
                    startedAt: new Date('2026-12-16T11:59:00.020Z'),
                    endedAt: new Date('2026-12-16T11:59:00.080Z'),
                }),
            ],
        })
        const detail = await run(service.get(TRACE_A.toUpperCase()))
        expect(get).toHaveBeenCalledWith(TRACE_A)
        expect(detail).toMatchObject({
            traceId: TRACE_A,
            found: true,
            services: ['api', 'db'],
            durationMs: 120,
            status: {
                store: 'persisted_otlp',
                available: true,
                error: null,
                checkedAt: NOW.toISOString(),
            },
        })
        expect(detail.spans).toHaveLength(2)
        expect(detail.spans[0]).toMatchObject({
            spanId: 'c'.repeat(16),
            parentSpanId: null,
            name: 'GET /checkout',
            status: 'ok',
        })
    })

    it('returns found:false for a missing trace in an available store', async () => {
        const { service, run } = makeService({ rows: [] })
        const detail = await run(service.get(TRACE_A))
        expect(detail).toMatchObject({
            found: false,
            startedAt: null,
            durationMs: null,
            services: [],
            spans: [],
        })
        expect(detail.status.available).toBe(true)
    })

    it('refuses malformed trace ids and maps store failures typed', async () => {
        const { service, run } = makeService({ rows: [] })
        await expect(run(service.get('nope'))).rejects.toMatchObject({
            _tag: 'TracesQueryInvalidError',
            kind: 'validation',
        })
        const failing = makeService({ fail: true })
        await expect(
            failing.run(failing.service.get(TRACE_A))
        ).rejects.toMatchObject({
            _tag: 'TracesStoreUnavailableError',
            kind: 'dependency_missing',
        })
    })

    it('excludes another tenant trace detail', async () => {
        const { service, run } = makeService({
            rows: [span(OTHER_ORG, { traceId: TRACE_A })],
        })
        const own = await run(service.get(TRACE_A))
        expect(own.found).toBe(false)
        const foreign = await runWithTenant(OTHER_ORG, () =>
            run(service.get(TRACE_A))
        )
        expect(foreign.found).toBe(true)
    })
})
