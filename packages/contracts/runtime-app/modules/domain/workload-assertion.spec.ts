import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    WORKLOAD_ASSERTION_HEADER,
    WORKLOAD_ASSERTION_MAX_TTL_SECONDS,
    WORKLOAD_ASSERTION_TTL_SECONDS,
    signWorkloadAssertion,
    verifyWorkloadAssertion,
    workloadAssertionClaimsSchema,
    type WorkloadAssertionClaims,
    type WorkloadAssertionInput,
} from './index'

const SECRET = 'test-workload-assertion-secret'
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

function signRawClaims(
    secret: string,
    claims: WorkloadAssertionClaims
): string {
    const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString(
        'base64url'
    )
    const key = createHmac('sha256', secret)
        .update('deployer:workload-assertion:v1')
        .digest()
    const signature = createHmac('sha256', key)
        .update(payload)
        .digest('base64url')
    return `${payload}.${signature}`
}

function claimsAt(iat: number, exp: number): WorkloadAssertionClaims {
    return {
        ...input,
        v: 1,
        kind: 'workload-delegation',
        act: 'node-agent',
        iat,
        exp,
    }
}

describe('workload assertion', () => {
    it('freezes the header and TTL constants', () => {
        expect(WORKLOAD_ASSERTION_HEADER).toBe('x-deployer-workload-assertion')
        expect(WORKLOAD_ASSERTION_TTL_SECONDS).toBe(60)
        expect(WORKLOAD_ASSERTION_MAX_TTL_SECONDS).toBe(120)
    })

    it('signs and verifies a delegation claim for the expected audience', () => {
        const token = signWorkloadAssertion(SECRET, input, NOW)
        expect(token.split('.')).toHaveLength(2)

        const result = verifyWorkloadAssertion(token, SECRET, 'runtime', NOW)
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.claims).toMatchObject({
            v: 1,
            kind: 'workload-delegation',
            act: 'node-agent',
            aud: 'runtime',
            sub: 'wl_1',
            iat: NOW,
            exp: NOW + 60,
        })
    })

    it('fails closed when the signing secret is empty', () => {
        expect(() => signWorkloadAssertion('', input, NOW)).toThrow()
        expect(() => signWorkloadAssertion('   ', input, NOW)).toThrow()
    })

    it('accepts one of multiple rotating secrets', () => {
        const token = signWorkloadAssertion(SECRET, input, NOW)
        const result = verifyWorkloadAssertion(
            token,
            ['old-secret', SECRET, 'new-secret'],
            'runtime',
            NOW
        )
        expect(result.ok).toBe(true)
    })

    it('distinguishes malformed tokens from bad signatures', () => {
        expect(verifyWorkloadAssertion('nope', SECRET, 'runtime', NOW)).toEqual(
            { ok: false, reason: 'malformed' }
        )
        expect(
            verifyWorkloadAssertion('a.b.c', SECRET, 'runtime', NOW)
        ).toEqual({ ok: false, reason: 'malformed' })
        expect(verifyWorkloadAssertion('.sig', SECRET, 'runtime', NOW)).toEqual(
            { ok: false, reason: 'malformed' }
        )

        const token = signWorkloadAssertion(SECRET, input, NOW)
        expect(
            verifyWorkloadAssertion(token, 'other-secret', 'runtime', NOW)
        ).toEqual({ ok: false, reason: 'signature_invalid' })
        const [payload, signature] = token.split('.')
        const tampered = `${payload ?? ''}.${(signature ?? '').slice(0, -1)}A`
        expect(
            verifyWorkloadAssertion(tampered, SECRET, 'runtime', NOW)
        ).toEqual({ ok: false, reason: 'signature_invalid' })
    })

    it('rejects the wrong audience', () => {
        const token = signWorkloadAssertion(SECRET, input, NOW)
        expect(verifyWorkloadAssertion(token, SECRET, 'project', NOW)).toEqual({
            ok: false,
            reason: 'wrong_audience',
        })
    })

    it('rejects expired claims and enforces the maximum TTL and future skew', () => {
        const token = signWorkloadAssertion(SECRET, input, NOW)
        expect(
            verifyWorkloadAssertion(token, SECRET, 'runtime', NOW + 59).ok
        ).toBe(true)
        expect(
            verifyWorkloadAssertion(token, SECRET, 'runtime', NOW + 60)
        ).toEqual({ ok: false, reason: 'expired' })

        const tooLong = signRawClaims(
            SECRET,
            claimsAt(NOW, NOW + WORKLOAD_ASSERTION_MAX_TTL_SECONDS + 1)
        )
        expect(
            verifyWorkloadAssertion(tooLong, SECRET, 'runtime', NOW + 1)
        ).toEqual({ ok: false, reason: 'expired' })

        const maxTtl = signRawClaims(
            SECRET,
            claimsAt(NOW, NOW + WORKLOAD_ASSERTION_MAX_TTL_SECONDS)
        )
        expect(
            verifyWorkloadAssertion(maxTtl, SECRET, 'runtime', NOW + 1).ok
        ).toBe(true)

        const futureIat = signRawClaims(SECRET, claimsAt(NOW + 6, NOW + 66))
        expect(
            verifyWorkloadAssertion(futureIat, SECRET, 'runtime', NOW)
        ).toEqual({ ok: false, reason: 'expired' })

        const skewWithinLimit = signRawClaims(
            SECRET,
            claimsAt(NOW + 5, NOW + 65)
        )
        expect(
            verifyWorkloadAssertion(skewWithinLimit, SECRET, 'runtime', NOW).ok
        ).toBe(true)
    })

    it('rejects a signed payload whose claim shape is invalid', () => {
        const bad = { ...claimsAt(NOW, NOW + 60), kind: 'not-delegation' }
        const token = signRawClaims(SECRET, bad as WorkloadAssertionClaims)
        expect(verifyWorkloadAssertion(token, SECRET, 'runtime', NOW)).toEqual({
            ok: false,
            reason: 'malformed',
        })
        expect(workloadAssertionClaimsSchema.safeParse(bad).success).toBe(false)
        expect(
            workloadAssertionClaimsSchema.safeParse(claimsAt(NOW, NOW + 60))
                .success
        ).toBe(true)
        expect(
            workloadAssertionClaimsSchema.safeParse({
                ...claimsAt(NOW, NOW + 60),
                node: '',
            }).success
        ).toBe(false)
    })
})
