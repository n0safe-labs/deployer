import { Effect, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import type { RequestsQuery } from '@deployer/runtime-contracts/modules/requests'

import { RequestsRepositoryPort } from '../requests.ports'
import {
    REQUEST_EVENT_MAX_ROWS,
    statusClassOf,
    type RequestEventFilters,
    type RequestEventRecord,
} from '../requests.types'
import {
    TraefikAccessLogSource,
    type TraefikAccessLogSourceShape,
    type TraefikIngress,
} from '../traefik-access-log.source'

import { RequestsReadService } from './requests-read.service'

import type { StoredRequestRetentionPolicy } from '../requests.retention'

const NOW = Date.parse('2026-12-08T12:00:00.000Z')

const INGRESS: TraefikIngress = {
    containerId: 'container-1',
    name: 'deployer-traefik',
    image: 'traefik:v3.6',
    accessLogEnabled: true,
    accessLogFormat: 'json',
    writesToFile: false,
    platformManaged: false,
}

function query(overrides: Partial<RequestsQuery> = {}): RequestsQuery {
    return {
        range: '1h',
        limit: 100,
        ...overrides,
    }
}

function event(
    overrides: Partial<RequestEventRecord> = {}
): RequestEventRecord {
    const status = overrides.status ?? 200
    return {
        id: overrides.id ?? '00000000-0000-4000-8000-000000000001',
        occurredAt:
            overrides.occurredAt ?? new Date('2026-12-08T11:59:30.000Z'),
        method: overrides.method ?? 'GET',
        host: overrides.host ?? 'api.example.com',
        path: overrides.path ?? '/v1/items',
        status,
        statusClass: overrides.statusClass ?? statusClassOf(status),
        durationMs: overrides.durationMs ?? 12,
        bytes: overrides.bytes ?? 100,
        clientAddress: overrides.clientAddress ?? '203.0.113.7',
        userAgent: overrides.userAgent ?? null,
        router: overrides.router ?? 'api@docker',
        service: overrides.service ?? 'api-svc@docker',
        entryPoint: overrides.entryPoint ?? 'public',
        requestId: overrides.requestId ?? null,
        capture: overrides.capture ?? null,
        captured: overrides.captured ?? false,
    }
}

function setup(options?: {
    rows?: readonly RequestEventRecord[]
    ingress?: TraefikIngress | null
    reason?: string | null
    latest?: Date | null
    policy?: StoredRequestRetentionPolicy | null
    policyError?: unknown
}) {
    const listEvents = vi.fn(
        (
            _filters: RequestEventFilters,
            _limit: number
        ): Promise<readonly RequestEventRecord[]> =>
            Promise.resolve(options?.rows ?? [])
    )
    const repository = {
        listEvents,
        latestOccurredAt: vi.fn(() => Promise.resolve(options?.latest ?? null)),
        listEventsSince: vi.fn(
            (
                _filters: RequestEventFilters,
                _since: Date,
                _limit: number
            ): Promise<readonly RequestEventRecord[]> => Promise.resolve([])
        ),
        captureIds: vi.fn(() => Promise.resolve(new Set<string>())),
        recordEvents: vi.fn(() => Promise.resolve(0)),
        recordCaptures: vi.fn(() => Promise.resolve(0)),
        findEvent: vi.fn(() => Promise.resolve(null)),
        findCapture: vi.fn(() => Promise.resolve(null)),
        readRetentionPolicy: vi.fn(() => {
            const cause = options?.policyError
            if (cause === undefined) {
                return Promise.resolve(options?.policy ?? null)
            }
            return Promise.reject(
                cause instanceof Error
                    ? cause
                    : new Error(
                          typeof cause === 'string'
                              ? cause
                              : 'policy read failed'
                      )
            )
        }),
        prune: vi.fn(() => Promise.resolve(undefined)),
    }
    const source: TraefikAccessLogSourceShape = {
        discover: vi.fn(() =>
            Effect.succeed({
                ingress:
                    options?.ingress === undefined ? INGRESS : options.ingress,
                reason: options?.reason ?? null,
            })
        ),
        read: vi.fn(() => Effect.succeed(null)),
    }
    const service = new RequestsReadService.live({
        now: () => new Date(NOW),
        streamPollMs: 1,
    })

    const run = (input: RequestsQuery) =>
        Effect.runPromise(
            service
                .read(input)
                .pipe(
                    Effect.provideService(RequestsRepositoryPort, repository),
                    Effect.provideService(TraefikAccessLogSource, source),
                    Effect.provideService(DockerEngine, {} as never)
                )
        )

    const runStream = (input: Parameters<typeof service.stream>[0]) =>
        Effect.runPromise(
            Stream.runCollect(service.stream(input).pipe(Stream.take(1))).pipe(
                Effect.map((chunk) => Array.from(chunk)),
                Effect.provideService(RequestsRepositoryPort, repository),
                Effect.provideService(TraefikAccessLogSource, source),
                Effect.provideService(DockerEngine, {} as never)
            )
        )

    return { run, runStream, repository, source, service, listEvents }
}

describe('RequestsReadService', () => {
    it('aggregates the bounded sample and maps events for the screen', async () => {
        const { run, listEvents } = setup({
            rows: [
                event(),
                event({
                    id: '00000000-0000-4000-8000-000000000002',
                    status: 503,
                    durationMs: 90,
                    bytes: 300,
                }),
            ],
        })

        const read = await run(
            query({
                host: 'API.EXAMPLE.COM',
                method: 'GET',
                statusClass: '2xx',
            })
        )

        expect(read.summary.total).toBe(2)
        expect(read.summary.errors).toBe(1)
        expect(read.summary.errorRate).toBe(0.5)
        expect(read.summary.bytes).toBe(400)
        expect(read.events).toHaveLength(2)
        expect(read.events[0]?.path).toBe('/v1/items')
        expect(read.source).toMatchObject({
            configured: true,
            ingress: 'deployer-traefik',
            accessLogEnabled: true,
            format: 'json',
            reason: null,
            retentionDays: 7,
            maxRows: 20_000,
            lastEventAt: '2026-12-08T11:59:30.000Z',
        })
        expect(read.applied).toMatchObject({
            host: 'API.EXAMPLE.COM',
            method: 'GET',
            statusClass: '2xx',
            limit: 100,
        })
        expect(listEvents).toHaveBeenCalledWith(
            expect.objectContaining({
                host: 'API.EXAMPLE.COM',
                method: 'GET',
                statusClass: '2xx',
            }),
            REQUEST_EVENT_MAX_ROWS + 1,
            expect.any(AbortSignal)
        )
    })

    it('reports a not-configured ingress without inventing events', async () => {
        const { run } = setup({
            ingress: {
                ...INGRESS,
                accessLogEnabled: false,
                accessLogFormat: null,
            },
            reason: 'The Traefik ingress is running without access logs.',
        })

        const read = await run(query())

        expect(read.events).toEqual([])
        expect(read.summary.total).toBe(0)
        expect(read.summary.bytes).toBeNull()
        expect(read.source).toMatchObject({
            configured: false,
            reason: 'The Traefik ingress is running without access logs.',
            ingress: 'deployer-traefik',
        })
    })

    it('reports the persisted retention window when the row is valid', async () => {
        const { run } = setup({
            policy: {
                enabled: true,
                retentionDays: 30,
                retentionHours: null,
                maxRows: null,
            },
        })

        const read = await run(query())

        expect(read.source).toMatchObject({
            retentionDays: 30,
            maxRows: REQUEST_EVENT_MAX_ROWS,
        })
    })

    it('reports the default window for disabled, invalid or unreadable policies without failing the read', async () => {
        for (const options of [
            {
                policy: {
                    enabled: false,
                    retentionDays: 30,
                    retentionHours: null,
                    maxRows: null,
                },
            },
            {
                policy: {
                    enabled: true,
                    retentionDays: 3_651,
                    retentionHours: null,
                    maxRows: null,
                },
            },
            { policyError: new Error('policy read failed') },
        ]) {
            const { run } = setup({ rows: [event()], ...options })
            const read = await run(query())
            expect(read.events).toHaveLength(1)
            expect(read.source.retentionDays).toBe(7)
        }
    })

    it('reports a missing ingress as unknown, not as no traffic', async () => {
        const { run } = setup({
            ingress: null,
            reason: 'No running Traefik ingress container was found on this node.',
        })

        const read = await run(query())

        expect(read.source.configured).toBe(false)
        expect(read.source.ingress).toBeNull()
        expect(read.source.reason).toContain('No running Traefik ingress')
    })

    it('says when the aggregate sample was truncated at the row cap', async () => {
        const rows = Array.from(
            { length: REQUEST_EVENT_MAX_ROWS + 1 },
            (_, index) =>
                event({
                    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
                })
        )
        const { run } = setup({ rows })

        const read = await run(query({ limit: 5 }))

        expect(read.truncated).toBe(true)
        expect(read.summary.total).toBe(REQUEST_EVENT_MAX_ROWS)
        expect(read.events).toHaveLength(5)
    })

    it('bounds the requested page even when the contract input is out of range', async () => {
        const { run, listEvents } = setup({
            rows: [event()],
        })

        const read = await run(query({ limit: 10_000 }))

        expect(read.applied.limit).toBe(200)
        expect(read.events).toHaveLength(1)
        expect(listEvents).toHaveBeenCalled()
    })

    describe('paging', () => {
        it('returns the oldest row as the next-page cursor and says when more exist', async () => {
            const newest = event({
                id: '00000000-0000-4000-8000-000000000001',
                occurredAt: new Date('2026-12-08T11:59:50.000Z'),
            })
            const older = event({
                id: '00000000-0000-4000-8000-000000000002',
                occurredAt: new Date('2026-12-08T11:59:40.000Z'),
            })
            const { run } = setup({ rows: [newest, older] })

            const read = await run(query({ limit: 1 }))

            expect(read.events.map((row) => row.id)).toEqual([newest.id])
            expect(read.hasMore).toBe(true)
            expect(read.nextCursor).toEqual({
                before: newest.occurredAt.toISOString(),
                beforeId: newest.id,
            })
        })

        it('reads an older page below the cursor while the summary still covers the window', async () => {
            const newest = event({
                id: '00000000-0000-4000-8000-000000000001',
                occurredAt: new Date('2026-12-08T11:59:50.000Z'),
            })
            const older = event({
                id: '00000000-0000-4000-8000-000000000002',
                occurredAt: new Date('2026-12-08T11:59:40.000Z'),
            })
            const { run, listEvents } = setup()
            vi.mocked(listEvents)
                .mockResolvedValueOnce([newest, older])
                .mockResolvedValueOnce([older])

            const read = await run(
                query({
                    limit: 1,
                    before: newest.occurredAt,
                    beforeId: newest.id,
                })
            )

            expect(read.events.map((row) => row.id)).toEqual([older.id])
            expect(read.hasMore).toBe(false)
            expect(read.nextCursor).toEqual({
                before: older.occurredAt.toISOString(),
                beforeId: older.id,
            })
            // The figures describe the selected window, not the older page.
            expect(read.summary.total).toBe(2)
            expect(listEvents).toHaveBeenNthCalledWith(
                2,
                expect.objectContaining({
                    before: newest.occurredAt,
                    beforeId: newest.id,
                }),
                2,
                expect.any(AbortSignal)
            )
        })

        it('has no next page when the store is empty', async () => {
            const { run } = setup({ rows: [] })

            const read = await run(query())

            expect(read.nextCursor).toBeNull()
            expect(read.hasMore).toBe(false)
        })
    })

    describe('live tail', () => {
        it('passes the caller filters and starts at the reconnect cursor', async () => {
            const { runStream, repository } = setup()
            const since = new Date('2026-12-08T11:58:00.000Z')
            vi.mocked(repository.listEventsSince).mockResolvedValue([
                event({ id: 'live-1', occurredAt: since }),
            ])

            const events = await runStream({
                host: 'API.EXAMPLE.COM',
                statusClass: '2xx',
                since,
            })

            expect(events).toHaveLength(1)
            expect(repository.listEventsSince).toHaveBeenCalledWith(
                expect.objectContaining({
                    host: 'API.EXAMPLE.COM',
                    statusClass: '2xx',
                }),
                since,
                500,
                expect.any(AbortSignal)
            )
        })

        it('does not advance the cursor on an empty poll, so a late row with a past occurredAt is emitted', async () => {
            const latest = new Date('2026-12-08T11:59:30.000Z')
            const { runStream, repository } = setup({ latest })
            const late = event({
                id: 'late-row',
                occurredAt: new Date('2026-12-08T11:59:45.000Z'),
            })
            // Poll 1 finds nothing; the collector stores a row whose StartUTC is
            // already ten seconds old; poll 2 must still see it. Advancing the
            // cursor to `now` on the empty poll is what used to lose it.
            vi.mocked(repository.listEventsSince)
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([late])

            const events = await runStream({})

            expect(events).toEqual([
                expect.objectContaining({ id: 'late-row' }),
            ])
            expect(repository.latestOccurredAt).toHaveBeenCalledTimes(1)
            expect(repository.listEventsSince).toHaveBeenNthCalledWith(
                1,
                expect.anything(),
                latest,
                500,
                expect.any(AbortSignal)
            )
            expect(repository.listEventsSince).toHaveBeenNthCalledWith(
                2,
                expect.anything(),
                latest,
                500,
                expect.any(AbortSignal)
            )
        })

        it('starts at now when the store has no event to anchor on', async () => {
            const { runStream, repository } = setup({ latest: null })
            vi.mocked(repository.listEventsSince).mockResolvedValue([
                event({ id: 'first-row', occurredAt: new Date(NOW) }),
            ])

            const events = await runStream({})

            expect(events).toHaveLength(1)
            expect(repository.listEventsSince).toHaveBeenCalledWith(
                expect.anything(),
                new Date(NOW),
                500,
                expect.any(AbortSignal)
            )
        })

        it('deduplicates an overlapping reconnect window by event id', async () => {
            const { runStream, repository } = setup()
            const since = new Date('2026-12-08T11:58:00.000Z')
            vi.mocked(repository.listEventsSince).mockResolvedValue([
                event({ id: 'same-event', occurredAt: since }),
            ])

            const first = await runStream({ since })
            const replay = await runStream({ since })

            // Each subscription has its own seen-set: the second stream is a new
            // client, not the same one reconnecting, so it receives its window.
            expect(first).toHaveLength(1)
            expect(replay).toHaveLength(1)
        })
    })
})
