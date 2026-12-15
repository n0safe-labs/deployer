import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { implement } from '@orpc/server'
import { Clock, Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { AuditUnavailableError } from './audit/audit.errors'
import { unixAuditTargetHash } from './audit/unix-audit'
import { RateLimitUnavailableError } from './rate-limit/rate-limit.errors'
import { TestUnixTransport } from './testing/test-socket'

import type { UnixAuditEntry, UnixAuditSinkShape } from './audit/unix-audit'
import type { WorkloadPrincipal } from './auth/unix-auth.provider'
import type { UnixPolicyDecision, UnixPolicyShape } from './policy/unix-policy'
import type {
    UnixRateLimitDecision,
    UnixRateLimitInput,
    UnixRateLimitReleaseInput,
    UnixRateLimiterShape,
} from './rate-limit/unix-rate-limiter'
import type {
    TestUnixAuthProvider,
    TestUnixTransportOptions,
} from './testing/test-socket'
import type { UnixContext } from './unix-transport.options'

const FIXED_MILLIS = 1_700_000_000_000

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'wl_1',
    serviceId: 'svc_api',
    deploymentId: 'dep_1',
    projectId: 'prj_1',
    environment: 'test',
    node: 'node_a',
    scopes: ['runtime:read'],
    expiresAt: FIXED_MILLIS + 60_000,
}

const auth: TestUnixAuthProvider = {
    verify: () => Promise.resolve(PRINCIPAL),
}

const contract = {
    read: oc
        .meta(openapi({ method: 'GET', path: '/read' }))
        .output(z.object({ ok: z.literal(true) })),
    write: oc
        .meta(openapi({ method: 'POST', path: '/write' }))
        .input(z.object({ value: z.string() }))
        .output(z.object({ ok: z.literal(true), value: z.string() })),
}

function fixedClock(millis: number): Clock.Clock {
    const nanos = BigInt(millis) * 1_000_000n
    return {
        currentTimeMillisUnsafe: () => millis,
        currentTimeMillis: Effect.succeed(millis),
        monotonicTimeNanosUnsafe: () => nanos,
        monotonicTimeNanos: Effect.succeed(nanos),
        currentTimeNanosUnsafe: () => nanos,
        currentTimeNanos: Effect.succeed(nanos),
        sleep: () => Effect.void,
    }
}

function recordingAudit(options: { fail?: boolean } = {}): {
    readonly entries: UnixAuditEntry[]
    readonly calls: number[]
    readonly sink: UnixAuditSinkShape
} {
    const entries: UnixAuditEntry[] = []
    const calls: number[] = []
    const sink: UnixAuditSinkShape = {
        record: (entry) => {
            calls.push(1)
            if (options.fail === true) {
                return Effect.fail(
                    new AuditUnavailableError({
                        message: 'audit token=super-secret-token failed',
                    })
                )
            }
            entries.push(entry)
            return Effect.void
        },
    }
    return { entries, calls, sink }
}

function fakeLimiter(
    decide: (
        input: UnixRateLimitInput
    ) => Effect.Effect<UnixRateLimitDecision, RateLimitUnavailableError>
): {
    readonly inputs: UnixRateLimitInput[]
    readonly releases: UnixRateLimitReleaseInput[]
    readonly limiter: UnixRateLimiterShape
} {
    const inputs: UnixRateLimitInput[] = []
    const releases: UnixRateLimitReleaseInput[] = []
    const limiter: UnixRateLimiterShape = {
        check: (input) => {
            inputs.push(input)
            return decide(input)
        },
        release: (input) => {
            releases.push(input)
            return Effect.void
        },
    }
    return { inputs, releases, limiter }
}

const running: TestUnixTransport[] = []

async function start(options: Partial<TestUnixTransportOptions> = {}): Promise<{
    readonly transport: TestUnixTransport
    readonly handlerCalls: { read: number; write: number }
}> {
    const handlerCalls = { read: 0, write: 0 }
    const router = {
        read: implement(contract.read)
            .$context<UnixContext>()
            .handler(() => {
                handlerCalls.read += 1
                return { ok: true as const }
            }),
        write: implement(contract.write)
            .$context<UnixContext>()
            .handler(({ input }) => {
                handlerCalls.write += 1
                return { ok: true as const, value: input.value }
            }),
    }
    const transport = await TestUnixTransport.start({
        router,
        auth,
        clock: fixedClock(FIXED_MILLIS),
        ...options,
    })
    running.push(transport)
    return { transport, handlerCalls }
}

async function eventually(check: () => boolean): Promise<void> {
    const startedAt = Date.now()
    while (!check()) {
        if (Date.now() - startedAt > 1000) {
            throw new Error('timed out waiting for an asynchronous effect')
        }
        await new Promise((resolve) => {
            setTimeout(resolve, 5)
        })
    }
}

afterEach(async () => {
    const transports = running.splice(0)
    for (const transport of transports) {
        await transport.stop()
    }
})

const AUTH_HEADERS = {
    authorization: 'Bearer super-secret-token',
    'x-private-header': 'private-header-value',
}

describe('unix transport audit port', () => {
    it('records an allowed read outcome with clock timestamp, target hash and no secrets', async () => {
        const audit = recordingAudit()
        const { transport, handlerCalls } = await start({
            auditSink: audit.sink,
        })

        const response = await transport.fetch('/api/read?secret=query-value', {
            headers: AUTH_HEADERS,
        })
        expect(response.status).toBe(200)
        expect(handlerCalls.read).toBe(1)

        await eventually(() => audit.entries.length === 1)
        const entry = audit.entries[0]
        expect(entry).toMatchObject({
            workloadId: 'wl_1',
            serviceId: 'svc_api',
            deploymentId: 'dep_1',
            projectId: 'prj_1',
            environment: 'test',
            nodeId: 'node_a',
            action: '/read',
            procedure: '/read',
            method: 'GET',
            pathname: '/api/read',
            scope: null,
            decision: 'allowed',
            status: 200,
            errorCode: null,
            targetHash: unixAuditTargetHash('GET', '/api/read'),
            requestId: response.headers['x-request-id'],
            occurredAt: FIXED_MILLIS,
        })
        expect(JSON.stringify(entry)).not.toContain('super-secret-token')
        expect(JSON.stringify(entry)).not.toContain('private-header-value')
        expect(JSON.stringify(entry)).not.toContain('query-value')
        expect(JSON.stringify(entry)).not.toContain('authorization')
    })

    it('records mutation admission before the handler and the outcome after it', async () => {
        const audit = recordingAudit()
        const { transport, handlerCalls } = await start({
            auditSink: audit.sink,
        })

        const response = await transport.fetch('/api/write', {
            method: 'POST',
            headers: {
                ...AUTH_HEADERS,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ value: 'secret-body-value' }),
        })

        expect(response.status).toBe(200)
        expect(response.json()).toEqual({
            ok: true,
            value: 'secret-body-value',
        })
        expect(handlerCalls.write).toBe(1)

        await eventually(() => audit.entries.length === 2)
        const [admission, outcome] = audit.entries
        expect(admission).toMatchObject({
            method: 'POST',
            pathname: '/api/write',
            decision: 'allowed',
            status: null,
            errorCode: null,
            targetHash: unixAuditTargetHash('POST', '/api/write'),
        })
        expect(outcome).toMatchObject({
            method: 'POST',
            pathname: '/api/write',
            decision: 'allowed',
            status: 200,
            errorCode: null,
        })
        expect(JSON.stringify(audit.entries)).not.toContain(
            'super-secret-token'
        )
        expect(JSON.stringify(audit.entries)).not.toContain('secret-body-value')
    })

    it('fails a mutating request closed when the audit sink fails before the handler', async () => {
        const audit = recordingAudit({ fail: true })
        const { transport, handlerCalls } = await start({
            auditSink: audit.sink,
        })

        const response = await transport.fetch('/api/write', {
            method: 'POST',
            headers: {
                ...AUTH_HEADERS,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ value: 'x' }),
        })

        expect(response.status).toBe(503)
        expect(response.json()).toMatchObject({
            code: 'UNAVAILABLE',
            reason: 'AUDIT_UNAVAILABLE',
            message: 'Audit logging is unavailable',
            requestId: expect.any(String),
        })
        expect(response.body).not.toContain('super-secret-token')
        expect(response.body).not.toContain('AuditUnavailableError')
        expect(handlerCalls.write).toBe(0)
        expect(audit.calls).toHaveLength(1)
    })

    it('fails a mutating request closed when no audit sink is wired', async () => {
        const { transport, handlerCalls } = await start()

        const response = await transport.fetch('/api/write', {
            method: 'POST',
            headers: {
                ...AUTH_HEADERS,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ value: 'x' }),
        })

        expect(response.status).toBe(503)
        expect(response.json()).toMatchObject({
            code: 'UNAVAILABLE',
            reason: 'AUDIT_UNAVAILABLE',
            message: 'Audit logging is unavailable',
        })
        expect(handlerCalls.write).toBe(0)

        const read = await transport.fetch('/api/read', {
            headers: AUTH_HEADERS,
        })
        expect(read.status).toBe(200)
    })
})

describe('unix transport policy port', () => {
    const denyingPolicy = (decision: UnixPolicyDecision): UnixPolicyShape => ({
        authorize: () => Effect.succeed(decision),
    })

    it('returns 403 PERMISSION_DENIED, audits the required scope/action and skips the handler', async () => {
        const audit = recordingAudit()
        const { transport, handlerCalls } = await start({
            auditSink: audit.sink,
            policy: denyingPolicy({
                allowed: false,
                action: 'discovery.list',
                scope: 'discovery',
            }),
        })

        const response = await transport.fetch('/api/read', {
            headers: AUTH_HEADERS,
        })

        expect(response.status).toBe(403)
        expect(response.json()).toMatchObject({
            code: 'PERMISSION_DENIED',
            message: 'The workload is not allowed to call this procedure',
            requestId: expect.any(String),
        })
        expect(handlerCalls.read).toBe(0)
        await eventually(() => audit.entries.length === 1)
        expect(audit.entries[0]).toMatchObject({
            decision: 'denied',
            status: 403,
            errorCode: 'PERMISSION_DENIED',
            action: 'discovery.list',
            scope: 'discovery',
        })
    })

    it('lets an allowed policy decision pass and records its action/scope', async () => {
        const audit = recordingAudit()
        const policy: UnixPolicyShape = {
            authorize: () =>
                Effect.succeed({
                    allowed: true,
                    action: 'meta.info',
                    scope: 'identity',
                }),
        }
        const { transport, handlerCalls } = await start({
            auditSink: audit.sink,
            policy,
        })

        const response = await transport.fetch('/api/read', {
            headers: AUTH_HEADERS,
        })

        expect(response.status).toBe(200)
        expect(handlerCalls.read).toBe(1)
        await eventually(() => audit.entries.length === 1)
        expect(audit.entries[0]).toMatchObject({
            decision: 'allowed',
            status: 200,
            action: 'meta.info',
            scope: 'identity',
        })
    })

    it('lets a shadow denial pass through to the handler', async () => {
        const audit = recordingAudit()
        const policy: UnixPolicyShape = {
            authorize: () =>
                Effect.succeed({
                    allowed: false,
                    mode: 'shadow',
                    action: 'shadow.action',
                    scope: 'shadow.scope',
                }),
        }
        const { transport, handlerCalls } = await start({
            auditSink: audit.sink,
            policy,
        })

        const response = await transport.fetch('/api/read', {
            headers: AUTH_HEADERS,
        })

        expect(response.status).toBe(200)
        expect(handlerCalls.read).toBe(1)
        await eventually(() => audit.entries.length === 1)
        expect(audit.entries[0]).toMatchObject({
            decision: 'allowed',
            status: 200,
            action: 'shadow.action',
            scope: 'shadow.scope',
        })
    })

    it('receives only verified principal and route metadata', async () => {
        const seen: unknown[] = []
        const policy: UnixPolicyShape = {
            authorize: (input) => {
                seen.push(input)
                return Effect.succeed({ allowed: true })
            },
        }
        const { transport } = await start({
            policy,
            auditSink: recordingAudit().sink,
        })

        await transport.fetch('/api/read', { headers: AUTH_HEADERS })

        expect(seen[0]).toMatchObject({
            workload: PRINCIPAL,
            method: 'GET',
            pathname: '/api/read',
            procedure: '/read',
            mutation: false,
        })
        expect(JSON.stringify(seen[0])).not.toContain('super-secret-token')
        expect(JSON.stringify(seen[0])).not.toContain('private-header-value')
    })
})

describe('unix transport rate limiter port', () => {
    it('answers 429 with retry-after and retryAfterMs, audits the refusal and skips the handler', async () => {
        const audit = recordingAudit()
        const limiter = fakeLimiter(() =>
            Effect.succeed({
                allowed: false as const,
                retryAfterMs: 1_500,
                code: 'QUOTA_EXCEEDED',
                message: 'Mutation budget exhausted',
            })
        )
        const { transport, handlerCalls } = await start({
            auditSink: audit.sink,
            rateLimiter: limiter.limiter,
        })

        const response = await transport.fetch('/api/read', {
            headers: AUTH_HEADERS,
        })

        expect(response.status).toBe(429)
        expect(response.headers['retry-after']).toBe('2')
        const body = response.json<Record<string, unknown>>()
        expect(body).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            message: 'Mutation budget exhausted',
            requestId: response.headers['x-request-id'],
            retryAfterMs: 1_500,
            details: { reason: 'QUOTA_EXCEEDED' },
        })
        expect(body).not.toHaveProperty('authorization')
        expect(handlerCalls.read).toBe(0)
        await eventually(() => audit.entries.length === 1)
        expect(audit.entries[0]).toMatchObject({
            decision: 'denied',
            status: 429,
            errorCode: 'RESOURCE_EXHAUSTED',
        })
        expect(limiter.inputs[0]).toMatchObject({
            workloadId: 'wl_1',
            deploymentId: 'dep_1',
            serviceId: 'svc_api',
            projectId: 'prj_1',
            environment: 'test',
            node: 'node_a',
            method: 'GET',
            procedure: '/read',
            mutation: false,
            stream: false,
        })
        expect(JSON.stringify(limiter.inputs[0])).not.toContain(
            'super-secret-token'
        )
        expect(JSON.stringify(limiter.inputs[0])).not.toContain(
            'private-header-value'
        )
    })

    it('releases a granted lease once on response finish', async () => {
        const limiter = fakeLimiter(() =>
            Effect.succeed({
                allowed: true as const,
                remaining: 4,
                leaseId: 'lease-1',
            })
        )
        const { transport } = await start({
            rateLimiter: limiter.limiter,
            auditSink: recordingAudit().sink,
        })

        const response = await transport.fetch('/api/read', {
            headers: AUTH_HEADERS,
        })
        expect(response.status).toBe(200)

        await eventually(() => limiter.releases.length === 1)
        expect(limiter.releases[0]).toMatchObject({
            workloadId: 'wl_1',
            deploymentId: 'dep_1',
            leaseId: 'lease-1',
            stream: false,
        })
        expect(JSON.stringify(limiter.releases[0])).not.toContain(
            'super-secret-token'
        )
        // Give a second trigger a chance to fire; release stays exactly once.
        await new Promise((resolve) => {
            setTimeout(resolve, 20)
        })
        expect(limiter.releases).toHaveLength(1)
    })

    it('fails closed with a typed 503 when the limiter infrastructure fails', async () => {
        const audit = recordingAudit()
        const limiter = fakeLimiter(() =>
            Effect.fail(
                new RateLimitUnavailableError({
                    message: 'redis password=secret-limiter-value',
                })
            )
        )
        const { transport, handlerCalls } = await start({
            auditSink: audit.sink,
            rateLimiter: limiter.limiter,
        })

        const response = await transport.fetch('/api/read', {
            headers: AUTH_HEADERS,
        })

        expect(response.status).toBe(503)
        expect(response.json()).toMatchObject({
            code: 'UNAVAILABLE',
            reason: 'RATE_LIMIT_UNAVAILABLE',
            message: 'The rate limiter is unavailable',
            requestId: expect.any(String),
        })
        expect(response.body).not.toContain('secret-limiter-value')
        expect(handlerCalls.read).toBe(0)
        await eventually(() => audit.entries.length === 1)
        expect(audit.entries[0]).toMatchObject({
            decision: 'error',
            status: 503,
            errorCode: 'UNAVAILABLE',
        })
    })
})
