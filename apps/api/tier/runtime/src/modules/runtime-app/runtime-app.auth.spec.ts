import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    signWorkloadAssertion,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'

import {
    authenticateRuntimeAppRequest,
    failRuntimeAppAuth,
    runtimeAppAuthErrorOptions,
} from './runtime-app.auth'

const SECRET = 'workload-assertion-secret-for-tests'
const NOW = 1_800_000_000

const input: WorkloadAssertionInput = {
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: 'svc_1',
    deploymentId: 'dep_1',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: 'org_1',
    environment: 'production',
    environmentId: '00000000-0000-4000-8000-000000000002',
    scopes: ['identity', 'config.read', 'flags.read'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(SECRET, { ...input, ...overrides }, NOW)
}

function authenticate(
    overrides: Partial<Parameters<typeof authenticateRuntimeAppRequest>[0]> = {}
) {
    return authenticateRuntimeAppRequest({
        header: token(),
        secrets: [SECRET],
        audience: 'runtime',
        requiredScopes: [],
        nowSeconds: NOW,
        ...overrides,
    })
}

describe('authenticateRuntimeAppRequest', () => {
    it('accepts a signed assertion and returns its claims', () => {
        const result = authenticate()
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.claims).toMatchObject({
            aud: 'runtime',
            serviceId: 'svc_1',
            deploymentId: 'dep_1',
            projectId: 'prj_1',
            organizationId: 'org_1',
            environmentId: input.environmentId,
            requestId: 'req_1',
            traceparent: input.traceparent,
        })
    })

    it('accepts any secret in the rotation ring', () => {
        const result = authenticate({
            secrets: ['retired-secret', SECRET, 'next-secret'],
        })
        expect(result.ok).toBe(true)
    })

    it.each([
        ['missing', null],
        ['empty', '   '],
    ])('rejects %s assertion as missing 401', (_label, header) => {
        const result = authenticate({ header })
        expect(result).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'WORKLOAD_ASSERTION_MISSING',
        })
        if (result.ok) return
        expect(JSON.stringify(result)).not.toContain(SECRET)
    })

    it.each([
        ['malformed', 'not-a-token'],
        ['three parts', 'a.b.c'],
    ])('rejects %s assertion as malformed 401', (_label, header) => {
        const result = authenticate({ header })
        expect(result).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'WORKLOAD_ASSERTION_MALFORMED',
        })
        if (result.ok) return
        expect(JSON.stringify(result)).not.toContain(SECRET)
    })

    it('rejects a tampered signature as 401 without echoing token or secret', () => {
        const signed = token()
        const [payload, signature] = signed.split('.')
        const tampered = `${payload ?? ''}.${(signature ?? '').slice(0, -1)}A`
        const result = authenticate({ header: tampered })
        expect(result).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'WORKLOAD_ASSERTION_SIGNATURE_INVALID',
        })
        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain(tampered)
        expect(serialized).not.toContain(SECRET)
    })

    it('rejects the wrong audience', () => {
        const result = authenticate({
            header: token({ aud: 'project' }),
        })
        expect(result).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'WORKLOAD_ASSERTION_WRONG_AUDIENCE',
        })
    })

    it('rejects an expired assertion and honours the max TTL', () => {
        expect(authenticate({ nowSeconds: NOW + 59 }).ok).toBe(true)
        expect(authenticate({ nowSeconds: NOW + 60 })).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'WORKLOAD_ASSERTION_EXPIRED',
        })
    })

    it('returns 503 when the platform secret ring is unavailable', () => {
        const result = authenticate({ secrets: [] })
        expect(result).toMatchObject({
            ok: false,
            code: 'UNAVAILABLE',
            statusCode: 503,
            reason: 'platform_secret_unavailable',
        })
        expect(authenticate({ secrets: ['', '   '] })).toMatchObject({
            ok: false,
            code: 'UNAVAILABLE',
            statusCode: 503,
            reason: 'platform_secret_unavailable',
        })
    })

    it('returns 403 scope_missing naming the missing scope', () => {
        const result = authenticate({
            header: token({ scopes: ['identity', 'flags.read'] }),
            requiredScopes: ['config.read'],
        })
        expect(result).toMatchObject({
            ok: false,
            code: 'PERMISSION_DENIED',
            statusCode: 403,
            reason: 'scope_missing',
        })
        if (result.ok) return
        expect(result.message).toContain('config.read')
    })

    it('binds the assertion request id to X-Request-Id when supplied', () => {
        expect(authenticate({ headerRequestId: 'req_1' }).ok).toBe(true)
        expect(authenticate({ headerRequestId: '   ' }).ok).toBe(true)
        expect(authenticate({ headerRequestId: 'req_other' })).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'request_id_mismatch',
        })
    })

    it('binds a supplied traceparent when the assertion carries one', () => {
        expect(authenticate({ headerTraceparent: input.traceparent }).ok).toBe(
            true
        )
        expect(
            authenticate({
                headerTraceparent:
                    '00-11111111111111111111111111111111-2222222222222222-01',
            })
        ).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'traceparent_mismatch',
        })
        const noTrace = authenticate({
            header: token({ traceparent: null }),
            headerTraceparent:
                '00-11111111111111111111111111111111-2222222222222222-01',
        })
        expect(noTrace.ok).toBe(true)
        if (noTrace.ok) expect(noTrace.claims.traceparent).toBeNull()
    })

    it('exposes canonical error options and the failure helper', async () => {
        const failure = authenticate({ headerRequestId: 'other' })
        expect(failure.ok).toBe(false)
        if (failure.ok) return
        expect(runtimeAppAuthErrorOptions(failure)).toEqual({
            message: failure.message,
            data: {
                statusCode: 401,
                code: 'UNAUTHENTICATED',
                message: failure.message,
                orpcCode: 'UNAUTHENTICATED',
                details: { reason: 'request_id_mismatch' },
            },
        })
        const unauth = vi.fn((options) => ({ tag: 'unauth', options }))
        const denied = vi.fn((options) => ({ tag: 'denied', options }))
        const unavailable = vi.fn((options) => ({
            tag: 'unavailable',
            options,
        }))
        const builders = {
            UNAUTHENTICATED: unauth,
            PERMISSION_DENIED: denied,
            UNAVAILABLE: unavailable,
        }
        const outcome = await Effect.runPromise(
            Effect.flip(failRuntimeAppAuth(builders, failure))
        )
        expect(unauth).toHaveBeenCalledOnce()
        expect(denied).not.toHaveBeenCalled()
        expect(unavailable).not.toHaveBeenCalled()
        expect(outcome).toMatchObject({ tag: 'unauth' })
    })
})
