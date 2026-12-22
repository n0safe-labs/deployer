import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import {
    ACCESS_LOG_CURSOR_TTL_SECONDS,
    type AccessLogQuery,
} from '@deployer/runtime-app-contracts/modules/access-log/index'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppAccessLogController } from './runtime-app.access-log.controller'
import {
    RuntimeAppAccessLogRepository,
    type RuntimeAppAccessLogFilters,
    type RuntimeAppAccessLogRepositoryShape,
    type RuntimeAppAccessLogRow,
} from './runtime-app.access-log.repository'
import {
    RuntimeAppAccessLogService,
    encodeAccessLogCursor,
} from './runtime-app.access-log.service'

const SECRET = 'test-platform-secret'
const NOW = new Date()
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000)
const ORG = '00000000-0000-4000-8000-000000000001'
const ENV_ID = '00000000-0000-4000-8000-000000000002'
const SERVICE = 'svc_api'
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
const JWT = [
    'eyJhbGciOiJIUzI1NiJ9',
    'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
    'signaturevalue',
].join('.')

const baseInput: WorkloadAssertionInput = {
    aud: 'runtime',
    sub: 'wl_api',
    serviceId: SERVICE,
    deploymentId: 'dep_api',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: ORG,
    environment: 'production',
    environmentId: ENV_ID,
    scopes: ['identity'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
}

function row(
    overrides: Partial<RuntimeAppAccessLogRow> = {}
): RuntimeAppAccessLogRow {
    return {
        id: '00000000-0000-4000-8000-000000000010',
        occurredAt: new Date(NOW.getTime() - 60_000),
        method: 'GET',
        host: 'api.example.com',
        path: '/health',
        status: 200,
        statusClass: '2xx',
        durationMs: 12,
        bytes: 100,
        ...overrides,
    }
}

type FakeState = {
    ownedHosts: string[]
    failOwned?: boolean
    failCount?: boolean
    rows: RuntimeAppAccessLogRow[]
}

function fakeRepository(state: FakeState): RuntimeAppAccessLogRepositoryShape {
    const matches = (
        candidate: RuntimeAppAccessLogRow,
        filters: RuntimeAppAccessLogFilters
    ) => {
        if (
            candidate.occurredAt < filters.from ||
            candidate.occurredAt > filters.to
        ) {
            return false
        }
        const host = candidate.host.toLowerCase()
        const hostMatch =
            filters.exactHosts.includes(host) ||
            filters.wildcardSuffixes.some((suffix) =>
                host.endsWith(`.${suffix}`)
            )
        if (!hostMatch) return false
        if (filters.cursor !== null) {
            const before =
                candidate.occurredAt < filters.cursor.occurredAt ||
                (candidate.occurredAt.getTime() ===
                    filters.cursor.occurredAt.getTime() &&
                    candidate.id < filters.cursor.id)
            if (!before) return false
        }
        return true
    }
    const filtered = (filters: RuntimeAppAccessLogFilters) =>
        state.rows
            .filter((candidate) => matches(candidate, filters))
            .sort(
                (left, right) =>
                    right.occurredAt.getTime() - left.occurredAt.getTime() ||
                    right.id.localeCompare(left.id)
            )
    return {
        ownedHosts: async () => {
            await Promise.resolve();
            if (state.failOwned === true) throw new Error('db down')
            return state.ownedHosts
        },
        countEvents: async (filters) => {
            await Promise.resolve();
            if (state.failCount === true) throw new Error('db down')
            return filtered(filters).length
        },
        listEvents: async (filters, limit) => {
            await Promise.resolve();
            return filtered(filters).slice(0, limit)
        },
    }
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        NOW_SECONDS
    )
}

function contextWith(options: {
    readonly token?: string
    readonly repository: RuntimeAppAccessLogRepositoryShape
    readonly now?: Date
}) {
    const headers = new Headers()
    headers.set(WORKLOAD_ASSERTION_HEADER, options.token ?? token())
    return {
        request: new Request('http://runtime.test/app/v1/runtime/access-log', {
            headers,
        }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(RuntimeAppAccessLogRepository, options.repository),
                Context.add(
                    RuntimeAppAccessLogService,
                    new RuntimeAppAccessLogService.live({
                        now: () => options.now ?? NOW,
                    })
                )
            )
        ),
    }
}

const controller = new RuntimeAppAccessLogController()

function query(
    state: FakeState,
    input: Partial<AccessLogQuery> = {},
    options: { readonly token?: string; readonly now?: Date } = {}
) {
    return callProcedure<{
        totalRequests: number
        sampleCount: number
        truncated: boolean
        nextCursor: string | null
        statusClasses: Record<string, number>
        hostnames: { hostname: string; requests: number }[]
        paths: { path: string; requests: number }[]
        latency: {
            count: number
            avgMs: number | null
            p95Ms: number | null
            maxMs: number | null
            buckets: { label: string; count: number }[]
        }
        events: {
            id: string
            hostname: string
            path: string
            status: number
        }[]
    }>(
        controller.query(),
        {
            query: {
                window: '1h',
                limit: 100,
                ...input,
            },
        },
        contextWith({
            repository: fakeRepository(state),
            ...(options.token === undefined ? {} : { token: options.token }),
            ...(options.now === undefined ? {} : { now: options.now }),
        })
    )
}

describe('RuntimeAppAccessLogController own access-log query', () => {
    it('aggregates own hosts, redacts query strings and JWTs, and omits client address/user agent', async () => {
        const state: FakeState = {
            ownedHosts: ['api.example.com', '*.preview.example.com'],
            rows: [
                row({
                    id: '00000000-0000-4000-8000-000000000011',
                    occurredAt: new Date(NOW.getTime() - 60_000),
                    path: '/login?token=super-secret-token#frag',
                    status: 200,
                    statusClass: '2xx',
                    durationMs: 10,
                }),
                row({
                    id: '00000000-0000-4000-8000-000000000012',
                    occurredAt: new Date(NOW.getTime() - 120_000),
                    host: 'pr-1.preview.example.com',
                    path: `/callback/${JWT}`,
                    status: 500,
                    statusClass: '5xx',
                    durationMs: 150,
                }),
                row({
                    id: '00000000-0000-4000-8000-000000000013',
                    occurredAt: new Date(NOW.getTime() - 180_000),
                    host: 'other.example.com',
                    path: '/foreign',
                    status: 404,
                    statusClass: '4xx',
                }),
            ],
        }
        const result = await query(state)
        expect(result.totalRequests).toBe(2)
        expect(result.sampleCount).toBe(2)
        expect(result.truncated).toBe(false)
        expect(result.statusClasses).toMatchObject({ '2xx': 1, '5xx': 1 })
        expect(result.hostnames).toEqual([
            { hostname: 'api.example.com', requests: 1 },
            { hostname: 'pr-1.preview.example.com', requests: 1 },
        ])
        expect(result.paths).toEqual(
            expect.arrayContaining([
                { path: '/login', requests: 1 },
                { path: '/callback/[redacted]', requests: 1 },
            ])
        )
        expect(result.latency).toMatchObject({
            count: 2,
            avgMs: 80,
            maxMs: 150,
        })
        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain('super-secret-token')
        expect(serialized).not.toContain('token=')
        expect(serialized).not.toContain(JWT)
        expect(serialized).not.toContain('clientAddress')
        expect(serialized).not.toContain('userAgent')
        expect(serialized).not.toContain('/foreign')
    })

    it('isolates by bounded window and own hostname', async () => {
        const state: FakeState = {
            ownedHosts: ['api.example.com', '*.preview.example.com'],
            rows: [
                row({
                    id: '00000000-0000-4000-8000-000000000021',
                    occurredAt: new Date(NOW.getTime() - 30 * 60_000),
                    host: 'api.example.com',
                }),
                row({
                    id: '00000000-0000-4000-8000-000000000022',
                    occurredAt: new Date(NOW.getTime() - 3 * 60 * 60_000),
                    host: 'api.example.com',
                }),
                row({
                    id: '00000000-0000-4000-8000-000000000023',
                    occurredAt: new Date(NOW.getTime() - 10 * 60_000),
                    host: 'pr-2.preview.example.com',
                }),
            ],
        }
        const oneHour = await query(state, { window: '1h' })
        expect(oneHour.totalRequests).toBe(2)
        const sixHours = await query(state, { window: '6h' })
        expect(sixHours.totalRequests).toBe(3)
        const preview = await query(state, {
            window: '1h',
            hostname: '*.preview.example.com',
        })
        expect(preview.totalRequests).toBe(1)
        expect(preview.events[0]?.hostname).toBe('pr-2.preview.example.com')
        const exact = await query(state, {
            window: '1h',
            hostname: 'api.example.com',
        })
        expect(exact.totalRequests).toBe(1)
    })

    it('returns 403 invalid_host for malformed/wildcard host and host_not_owned for foreign host', async () => {
        const state: FakeState = {
            ownedHosts: ['api.example.com', '*.preview.example.com'],
            rows: [],
        }
        for (const hostname of [
            'api.example.com:443',
            'foo.*.example.com',
            '*',
            'example..com',
            'http://api.example.com',
            '*.',
        ]) {
            const error = await query(state, { hostname }).catch(
                (cause: unknown) => cause
            )
            expect(error, hostname).toMatchObject({
                code: 'PERMISSION_DENIED',
                data: { statusCode: 403, reason: 'invalid_host' },
            })
        }
        const notOwned = await query(state, {
            hostname: 'other.example.com',
        }).catch((cause: unknown) => cause)
        expect(notOwned).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, reason: 'host_not_owned' },
        })
        const broader = await query(state, {
            hostname: '*.example.com',
        }).catch((cause: unknown) => cause)
        expect(broader).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, reason: 'host_not_owned' },
        })
        const narrower = await query(state, {
            hostname: '*.sub.preview.example.com',
        })
        expect(narrower.totalRequests).toBe(0)
    })

    it('returns typed 412 when the access-log source is unconfigured and 503 when unavailable', async () => {
        const unconfigured = await query({
            ownedHosts: [],
            rows: [],
        }).catch((cause: unknown) => cause)
        expect(unconfigured).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'access_log_source_unconfigured',
                requestId: 'req_1',
                details: {
                    reason: 'access_log_source_unconfigured',
                    dependency: 'traefik-access-log',
                    traceparent: TRACEPARENT,
                },
            },
        })
        expect(JSON.stringify(unconfigured)).toContain('manualPath')

        const unavailable = await query({
            ownedHosts: ['api.example.com'],
            failCount: true,
            rows: [row()],
        }).catch((cause: unknown) => cause)
        expect(unavailable).toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                reason: 'access_log_unavailable',
                details: {
                    dependency: 'traefik-access-log',
                    retryable: true,
                },
            },
        })
    })

    it('rejects malformed cursor 400, expired/foreign cursor 412 and pages with opaque cursors', async () => {
        const state: FakeState = {
            ownedHosts: ['api.example.com'],
            rows: [
                row({
                    id: '00000000-0000-4000-8000-000000000031',
                    occurredAt: new Date(NOW.getTime() - 30_000),
                    path: '/newest',
                }),
                row({
                    id: '00000000-0000-4000-8000-000000000032',
                    occurredAt: new Date(NOW.getTime() - 60_000),
                    path: '/older',
                }),
            ],
        }
        const malformed = await query(state, { cursor: 'not-a-cursor' }).catch(
            (cause: unknown) => cause
        )
        expect(malformed).toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: { statusCode: 400, reason: 'invalid_cursor' },
        })

        const expired = encodeAccessLogCursor({
            occurredAt: new Date(NOW.getTime() - 30_000),
            id: '00000000-0000-4000-8000-000000000031',
            serviceId: SERVICE,
            organizationId: ORG,
            window: '1h',
            expiresAtSeconds: NOW_SECONDS - 1,
        })
        expect(
            await query(state, { cursor: expired }).catch(
                (cause: unknown) => cause
            )
        ).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, reason: 'cursor_expired' },
        })

        const foreign = encodeAccessLogCursor({
            occurredAt: new Date(NOW.getTime() - 30_000),
            id: '00000000-0000-4000-8000-000000000031',
            serviceId: 'svc_other',
            organizationId: ORG,
            window: '1h',
            expiresAtSeconds: NOW_SECONDS + ACCESS_LOG_CURSOR_TTL_SECONDS,
        })
        expect(
            await query(state, { cursor: foreign }).catch(
                (cause: unknown) => cause
            )
        ).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, reason: 'cursor_expired' },
        })

        const wrongWindow = encodeAccessLogCursor({
            occurredAt: new Date(NOW.getTime() - 30_000),
            id: '00000000-0000-4000-8000-000000000031',
            serviceId: SERVICE,
            organizationId: ORG,
            window: '6h',
            expiresAtSeconds: NOW_SECONDS + ACCESS_LOG_CURSOR_TTL_SECONDS,
        })
        expect(
            await query(state, { cursor: wrongWindow }).catch(
                (cause: unknown) => cause
            )
        ).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, reason: 'cursor_expired' },
        })

        const first = await query(state, { limit: 1 })
        expect(first.events.map((event) => event.path)).toEqual(['/newest'])
        expect(first.nextCursor).toEqual(expect.any(String))
        const second = await query(state, {
            limit: 1,
            cursor: first.nextCursor ?? undefined,
        })
        expect(second.events.map((event) => event.path)).toEqual(['/older'])
        expect(second.nextCursor).toBeNull()
    })
})
