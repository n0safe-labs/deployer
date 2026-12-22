import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { matchesRequestFilters } from '../requests.filters'
import { RequestsRepositoryPort } from '../requests.ports'
import {
    requestPrunePlan,
    resolveRequestRetention,
    type RequestRetentionResolution,
    type StoredRequestRetentionPolicy,
} from '../requests.retention'
import {
    type ParsedRequestEvent,
    type RequestEventFilters,
    type RequestEventRecord,
} from '../requests.types'
import {
    TraefikAccessLogSource,
    type TraefikAccessLogSourceShape,
    type TraefikIngress,
} from '../traefik-access-log.source'

import { RequestsCollector } from './requests-collector.service'

const INGRESS: TraefikIngress = {
    containerId: 'container-1',
    name: 'deployer-traefik',
    image: 'traefik:v3.6',
    accessLogEnabled: true,
    accessLogFormat: 'json',
    writesToFile: false,
    platformManaged: false,
}

function logLine(overrides: Record<string, unknown> = {}): string {
    return JSON.stringify({
        ClientHost: '203.0.113.7',
        RequestHost: 'api.example.com',
        RequestMethod: 'GET',
        RequestPath: '/v1/items?token=secret',
        DownstreamStatus: 200,
        StartUTC: '2026-12-08T12:00:00.000Z',
        Duration: 2_000_000,
        DownstreamContentSize: 123,
        RouterName: 'api@docker',
        ServiceName: 'api-svc@docker',
        ...overrides,
    })
}

class MemoryRepository {
    readonly events: RequestEventRecord[] = []
    readonly fingerprints = new Set<string>()
    pruneCalls = 0
    policy: StoredRequestRetentionPolicy | null = null
    policyError: unknown = undefined

    listEvents(
        filters: RequestEventFilters,
        limit: number
    ): Promise<readonly RequestEventRecord[]> {
        return Promise.resolve(
            this.events
                .filter((event) => matchesRequestFilters(event, filters))
                .sort(
                    (left, right) =>
                        right.occurredAt.getTime() - left.occurredAt.getTime()
                )
                .slice(0, limit)
        )
    }

    latestOccurredAt(): Promise<Date | null> {
        return Promise.resolve(
            this.events
                .map((event) => event.occurredAt)
                .sort((left, right) => right.getTime() - left.getTime())[0] ??
                null
        )
    }

    recordEvents(events: readonly ParsedRequestEvent[]): Promise<number> {
        let inserted = 0
        for (const event of events) {
            if (this.fingerprints.has(event.fingerprint)) continue
            this.fingerprints.add(event.fingerprint)
            this.events.push({
                id: `event-${String(this.events.length + 1)}`,
                occurredAt: event.occurredAt,
                method: event.method,
                host: event.host,
                path: event.path,
                status: event.status,
                statusClass: event.statusClass,
                durationMs: event.durationMs,
                bytes: event.bytes,
                clientAddress: event.clientAddress,
                userAgent: event.userAgent,
                router: event.router,
                service: event.service,
                entryPoint: event.entryPoint,
                requestId: event.requestId,
                capture: event.capture,
                captured: event.capture !== null,
            })
            inserted += 1
        }
        return Promise.resolve(inserted)
    }

    recordCaptures(events: readonly ParsedRequestEvent[]): Promise<number> {
        return Promise.resolve(
            events.filter((event) => event.capture !== null).length
        )
    }

    listEventsSince(
        filters: RequestEventFilters,
        since: Date,
        limit: number
    ): Promise<readonly RequestEventRecord[]> {
        return Promise.resolve(
            this.events
                .filter(
                    (event) =>
                        event.occurredAt.getTime() >= since.getTime() &&
                        matchesRequestFilters(event, filters)
                )
                .sort(
                    (left, right) =>
                        left.occurredAt.getTime() - right.occurredAt.getTime()
                )
                .slice(0, limit)
        )
    }

    captureIds(ids: readonly string[]): Promise<ReadonlySet<string>> {
        return Promise.resolve(
            new Set(
                this.events
                    .filter((event) => event.captured && ids.includes(event.id))
                    .map((event) => event.id)
            )
        )
    }

    findEvent(id: string): Promise<RequestEventRecord | null> {
        return Promise.resolve(
            this.events.find((event) => event.id === id) ?? null
        )
    }

    findCapture(): Promise<null> {
        return Promise.resolve(null)
    }

    readRetentionPolicy(): Promise<StoredRequestRetentionPolicy | null> {
        if (this.policyError !== undefined) {
            const cause = this.policyError
            return Promise.reject(
                cause instanceof Error
                    ? cause
                    : new Error(
                          typeof cause === 'string'
                              ? cause
                              : 'policy table unavailable'
                      )
            )
        }
        return Promise.resolve(this.policy)
    }

    prune(now: Date, resolution?: RequestRetentionResolution): Promise<void> {
        this.pruneCalls += 1
        const plan = requestPrunePlan(
            now,
            resolution ?? resolveRequestRetention(this.policy)
        )
        if (!plan.enabled || plan.cutoff === null) return Promise.resolve()
        const cutoff = plan.cutoff.getTime()
        for (let index = this.events.length - 1; index >= 0; index -= 1) {
            const event = this.events[index]
            if (event !== undefined && event.occurredAt.getTime() < cutoff) {
                this.events.splice(index, 1)
            }
        }
        while (this.events.length > plan.maxRows) {
            this.events.shift()
        }
        return Promise.resolve()
    }
}

function setup(options?: {
    ingress?: TraefikIngress | null
    reason?: string | null
    lines?: readonly string[]
    now?: number
    policy?: StoredRequestRetentionPolicy | null
    policyError?: unknown
}) {
    const repository = new MemoryRepository()
    repository.policy = options?.policy ?? null
    repository.policyError = options?.policyError
    const source: TraefikAccessLogSourceShape = {
        discover: vi.fn(() =>
            Effect.succeed({
                ingress:
                    options?.ingress === undefined ? INGRESS : options.ingress,
                reason: options?.reason ?? null,
            })
        ),
        read: vi.fn(() =>
            Effect.succeed(
                options?.ingress === null
                    ? null
                    : {
                          ingress: options?.ingress ?? INGRESS,
                          lines: options?.lines ?? [logLine()],
                      }
            )
        ),
    }
    const collector = new RequestsCollector.live({
        now: () => options?.now ?? Date.parse('2026-12-08T12:01:00.000Z'),
        intervalMs: 1,
    })

    const run = () =>
        Effect.runPromise(
            collector
                .collectOnce()
                .pipe(
                    Effect.provideService(TraefikAccessLogSource, source),
                    Effect.provideService(RequestsRepositoryPort, repository),
                    Effect.provideService(DockerEngine, {} as never)
                )
        )

    return { run, repository, source, collector }
}

describe('RequestsCollector', () => {
    it('parses an access-log line and stores one row', async () => {
        const { run, repository, source } = setup()

        const result = await run()

        expect(result).toEqual({
            parsed: 1,
            stored: 1,
            ignored: 0,
            reason: null,
        })
        expect(repository.events).toHaveLength(1)
        expect(repository.events[0]).toMatchObject({
            path: '/v1/items',
            host: 'api.example.com',
            status: 200,
            durationMs: 2,
        })
        expect(repository.pruneCalls).toBe(1)
        expect(source.read).toHaveBeenCalledTimes(1)
        expect(source.read).toHaveBeenLastCalledWith(
            new Date('2026-12-08T11:46:00.000Z'),
            5_000
        )
    })

    it('does not write a duplicate when Docker replays an overlapping range', async () => {
        const { run, repository } = setup()

        await run()
        const second = await run()

        expect(second).toMatchObject({ parsed: 1, stored: 0 })
        expect(repository.events).toHaveLength(1)
    })

    it('ignores non-access-log lines and reads incrementally', async () => {
        const { run, repository, source } = setup({
            lines: [
                '{"level":"info","msg":"Configuration loaded"}',
                logLine({ StartUTC: '2026-12-08T12:01:30.000Z' }),
            ],
        })

        const first = await run()
        const second = await run()

        expect(first).toEqual({
            parsed: 1,
            stored: 1,
            ignored: 1,
            reason: null,
        })
        expect(repository.events).toHaveLength(1)
        // The second tick starts two seconds before the first tick's wall clock,
        // not at the beginning again.
        expect(source.read).toHaveBeenLastCalledWith(
            new Date('2026-12-08T12:00:58.000Z'),
            2_000
        )
        expect(second.stored).toBe(0)
    })

    it('reports a not-configured ingress and writes nothing', async () => {
        const { run, repository, source } = setup({
            ingress: {
                ...INGRESS,
                accessLogEnabled: false,
                accessLogFormat: null,
            },
            reason: 'The Traefik ingress is running without access logs.',
        })

        const result = await run()

        expect(result).toEqual({
            parsed: 0,
            stored: 0,
            ignored: 0,
            reason: 'The Traefik ingress is running without access logs.',
        })
        expect(repository.events).toEqual([])
        expect(repository.pruneCalls).toBe(1)
        expect(source.read).not.toHaveBeenCalled()
    })

    it('reports a missing ingress and writes nothing', async () => {
        const { run, repository } = setup({
            ingress: null,
            reason: 'No running Traefik ingress container was found on this node.',
        })

        const result = await run()

        expect(result.reason).toContain('No running Traefik ingress')
        expect(repository.events).toEqual([])
    })

    it('does not read a common-format log as if it were JSON', async () => {
        const { run, repository, source } = setup({
            ingress: {
                ...INGRESS,
                accessLogFormat: 'common',
            },
            reason: 'Traefik access logs use the common format.',
        })

        await run()

        expect(repository.events).toEqual([])
        expect(source.read).not.toHaveBeenCalled()
    })

    it('logs and skips pruning when the policy read fails, without failing the tick', async () => {
        const { run, repository } = setup({
            policyError: new Error('policy table unavailable'),
        })

        const result = await run()

        expect(result).toMatchObject({ parsed: 1, stored: 1, reason: null })
        expect(repository.events).toHaveLength(1)
        expect(repository.pruneCalls).toBe(0)
    })

    it('skips pruning when the stored policy is disabled', async () => {
        const { run, repository } = setup({
            policy: {
                enabled: false,
                retentionDays: 30,
                retentionHours: null,
                maxRows: null,
            },
        })

        const result = await run()

        expect(result).toMatchObject({ parsed: 1, stored: 1 })
        expect(repository.pruneCalls).toBe(0)
    })

    it('skips pruning when the stored policy is unusable', async () => {
        const { run, repository } = setup({
            policy: {
                enabled: true,
                retentionDays: 3_651,
                retentionHours: null,
                maxRows: null,
            },
        })

        const result = await run()

        expect(result).toMatchObject({ parsed: 1, stored: 1 })
        expect(repository.pruneCalls).toBe(0)
    })

    it('prunes with the persisted window when the policy is valid', async () => {
        const { run, repository } = setup({
            policy: {
                enabled: true,
                retentionDays: 30,
                retentionHours: null,
                maxRows: null,
            },
        })

        await run()

        expect(repository.pruneCalls).toBe(1)
    })
})
