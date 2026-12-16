import { describe, expect, it } from 'vitest'

import {
    signWorkloadAssertion,
    type WorkloadAssertionAudience,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'

import { authenticateDomainAssertion } from './workload-assertion-auth'

const AUDIENCE: WorkloadAssertionAudience = 'health'
const OTHER_AUDIENCE: WorkloadAssertionAudience = 'project'
const SECRET = 'test-platform-secret'
const OTHER_SECRET = 'test-platform-secret-rotated'
const NOW = 1_800_000_000
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const input: WorkloadAssertionInput = {
    aud: AUDIENCE,
    sub: 'wl_1',
    serviceId: 'svc_1',
    deploymentId: 'dep_1',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: 'org_1',
    environment: 'production',
    environmentId: '00000000-0000-4000-8000-000000000002',
    scopes: ['identity', 'config.read'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
}

const token = signWorkloadAssertion(SECRET, input, NOW)

function authenticate(
    overrides: Partial<Parameters<typeof authenticateDomainAssertion>[0]> = {}
) {
    return authenticateDomainAssertion({
        header: token,
        secrets: [SECRET],
        audience: AUDIENCE,
        requiredScopes: [],
        nowSeconds: NOW,
        ...overrides,
    })
}

describe('authenticateDomainAssertion', () => {
    it('accepts a valid assertion addressed to the domain audience', () => {
        const result = authenticate({
            requiredScopes: ['identity'],
            headerRequestId: 'req_1',
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.claims).toMatchObject({
            aud: AUDIENCE,
            sub: 'wl_1',
            serviceId: 'svc_1',
            projectId: 'prj_1',
            organizationId: 'org_1',
            requestId: 'req_1',
        })
    })

    it('accepts a rotation-overlap secret ring', () => {
        expect(authenticate({ secrets: [OTHER_SECRET, SECRET] }).ok).toBe(true)
    })

    it('returns 503 UNAVAILABLE when no platform secret is available', () => {
        for (const secrets of [[], ['', '   ']]) {
            expect(authenticate({ secrets })).toMatchObject({
                ok: false,
                code: 'UNAVAILABLE',
                statusCode: 503,
                reason: 'platform_secret_unavailable',
            })
        }
    })

    it.each([undefined, null, '', '   '])(
        'returns 401 for a missing or empty header (%s)',
        (header) => {
            expect(authenticate({ header })).toMatchObject({
                ok: false,
                code: 'UNAUTHENTICATED',
                statusCode: 401,
                reason: 'WORKLOAD_ASSERTION_MISSING',
            })
        }
    )

    it('returns 401 for a malformed assertion', () => {
        expect(authenticate({ header: 'not-a-token' })).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'WORKLOAD_ASSERTION_MALFORMED',
        })
    })

    it('returns 401 for a bad signature without echoing the token or secret', () => {
        const foreign = signWorkloadAssertion(OTHER_SECRET, input, NOW)
        const result = authenticate({ header: foreign })
        expect(result).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'WORKLOAD_ASSERTION_SIGNATURE_INVALID',
        })
        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain(foreign)
        expect(serialized).not.toContain(SECRET)
    })

    it('returns 401 for the wrong audience', () => {
        const wrongAudience = signWorkloadAssertion(
            SECRET,
            { ...input, aud: OTHER_AUDIENCE },
            NOW
        )
        expect(authenticate({ header: wrongAudience })).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'WORKLOAD_ASSERTION_WRONG_AUDIENCE',
        })
    })

    it('returns 401 for an expired assertion', () => {
        expect(authenticate({ nowSeconds: NOW + 60 })).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'WORKLOAD_ASSERTION_EXPIRED',
        })
    })

    it('returns 403 PERMISSION_DENIED when a required scope is missing', () => {
        const result = authenticate({ requiredScopes: ['flags.read'] })
        expect(result).toMatchObject({
            ok: false,
            code: 'PERMISSION_DENIED',
            statusCode: 403,
            reason: 'scope_missing',
        })
        if (!result.ok) {
            expect(result.message).toContain('flags.read')
        }
    })

    it('accepts health.read and health.report scopes when granted', () => {
        const healthToken = signWorkloadAssertion(
            SECRET,
            { ...input, scopes: ['identity', 'health.read', 'health.report'] },
            NOW
        )
        expect(
            authenticate({
                header: healthToken,
                requiredScopes: ['health.report', 'health.read'],
            }).ok
        ).toBe(true)
    })

    it('returns 403 when a health scope is missing', () => {
        expect(
            authenticate({ requiredScopes: ['health.report'] })
        ).toMatchObject({
            ok: false,
            code: 'PERMISSION_DENIED',
            statusCode: 403,
            reason: 'scope_missing',
        })
        expect(authenticate({ requiredScopes: ['health.read'] })).toMatchObject(
            {
                ok: false,
                code: 'PERMISSION_DENIED',
                statusCode: 403,
                reason: 'scope_missing',
            }
        )
    })

    it('returns 401 when the request id header disagrees with the assertion', () => {
        expect(authenticate({ headerRequestId: 'req_other' })).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'request_id_mismatch',
        })
    })

    it('returns 401 when the traceparent header disagrees with the assertion', () => {
        const tracedToken = signWorkloadAssertion(
            SECRET,
            { ...input, traceparent: TRACEPARENT },
            NOW
        )
        expect(
            authenticate({
                header: tracedToken,
                headerTraceparent: '00-other-trace-id-00',
            })
        ).toMatchObject({
            ok: false,
            code: 'UNAUTHENTICATED',
            statusCode: 401,
            reason: 'traceparent_mismatch',
        })
    })
})
