import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    PEER_ASSERTION_ISSUER,
    PEER_ASSERTION_MAX_TTL_SECONDS,
    PEER_ASSERTION_TTL_SECONDS,
    PEER_FEATURE_SCOPES,
    PEER_PROCEDURE_REGISTRY_ADDITIONS,
    PEER_KEY_DERIVATION_PURPOSE,
    derivePeerKeyMaterial,
    hashPeerKeyMaterial,
    parsePeerAssertionClaims,
    peerAssertionClaimsSchema,
    runtimePeerAssertionContract,
    runtimePeerDomainContract,
    runtimePeerVerifyContract,
    signPeerAssertion,
    verifyPeerAssertion,
    type PeerAssertionInput,
} from './index'

const SECRET = 'peer-key-material-for-tests'
const NOW = 1_800_000_000

const input: PeerAssertionInput = {
    aud: 'peer',
    sourceServiceId: 'svc_source',
    targetServiceId: 'svc_target',
    organizationId: 'org_1',
    projectId: 'proj_1',
    environmentId: 'env_1',
    environment: 'production',
    deploymentId: 'dep_source',
    workloadId: 'wl_source',
    scopes: ['peer.read'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    keyId: 'pk_1',
    keyGeneration: 1,
}

describe('peer workload assertion', () => {
    it('signs and verifies a valid short-lived assertion', () => {
        const token = signPeerAssertion(SECRET, input, NOW)
        expect(token.split('.')).toHaveLength(2)
        const result = verifyPeerAssertion(token, [SECRET], {
            audiences: ['peer'],
            nowSeconds: NOW,
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.claims).toMatchObject({
            v: 1,
            kind: 'peer-workload',
            iss: PEER_ASSERTION_ISSUER,
            aud: 'peer',
            sourceServiceId: 'svc_source',
            targetServiceId: 'svc_target',
            keyId: 'pk_1',
            keyGeneration: 1,
            iat: NOW,
            exp: NOW + PEER_ASSERTION_TTL_SECONDS,
        })
        expect(result.claims.exp - result.claims.iat).toBeLessThanOrEqual(
            PEER_ASSERTION_MAX_TTL_SECONDS
        )
    })

    it('clamps TTL at 120 seconds and accepts a rotated key ring', () => {
        const token = signPeerAssertion(
            SECRET,
            { ...input, ttlSeconds: 500 },
            NOW
        )
        const parsed = parsePeerAssertionClaims(token)
        expect(parsed?.exp).toBe(NOW + 120)
        expect(
            verifyPeerAssertion(token, ['old', SECRET, 'next'], {
                audiences: 'peer',
                nowSeconds: NOW,
            }).ok
        ).toBe(true)
    })

    it('rejects malformed tokens and forged signatures without echoing input', () => {
        expect(
            verifyPeerAssertion('not-a-token', [SECRET], {
                audiences: ['peer'],
                nowSeconds: NOW,
            })
        ).toEqual({ ok: false, reason: 'malformed' })
        const token = signPeerAssertion(SECRET, input, NOW)
        const [payload, signature] = token.split('.')
        const forged = `${payload ?? ''}.${(signature ?? '').slice(0, -1)}A`
        const result = verifyPeerAssertion(forged, [SECRET], {
            audiences: ['peer'],
            nowSeconds: NOW,
        })
        expect(result).toEqual({ ok: false, reason: 'signature_invalid' })
        expect(JSON.stringify(result)).not.toContain(SECRET)
        expect(JSON.stringify(result)).not.toContain(forged)
    })

    it('rejects wrong audience, expired and not-yet-valid assertions', () => {
        const token = signPeerAssertion(SECRET, input, NOW)
        expect(
            verifyPeerAssertion(token, SECRET, {
                audiences: ['other'],
                nowSeconds: NOW,
            })
        ).toEqual({ ok: false, reason: 'wrong_audience' })
        expect(
            verifyPeerAssertion(token, SECRET, {
                audiences: ['peer'],
                nowSeconds: NOW + 60,
            })
        ).toEqual({ ok: false, reason: 'expired' })
        expect(
            verifyPeerAssertion(token, SECRET, {
                audiences: ['peer'],
                nowSeconds: NOW - 10,
            })
        ).toEqual({ ok: false, reason: 'not_yet_valid' })
    })

    it('rejects a tampered issuer even with a valid signature', () => {
        const claims = {
            ...input,
            v: 1,
            kind: 'peer-workload',
            iss: PEER_ASSERTION_ISSUER,
            iat: NOW,
            exp: NOW + 30,
        }
        const payload = Buffer.from(
            JSON.stringify({ ...claims, iss: 'evil' }),
            'utf8'
        ).toString('base64url')
        const key = createHmac('sha256', SECRET)
            .update('deployer:peer-assertion:v1')
            .digest()
        const signature = createHmac('sha256', key)
            .update(payload)
            .digest('base64url')
        expect(
            verifyPeerAssertion(`${payload}.${signature}`, SECRET, {
                audiences: ['peer'],
                nowSeconds: NOW,
            })
        ).toEqual({ ok: false, reason: 'issuer_invalid' })
    })

    it('rejects an assertion whose TTL exceeds the maximum', () => {
        const claims = {
            ...input,
            v: 1,
            kind: 'peer-workload',
            iss: PEER_ASSERTION_ISSUER,
            iat: NOW,
            exp: NOW + 600,
        }
        const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString(
            'base64url'
        )
        const key = createHmac('sha256', SECRET)
            .update('deployer:peer-assertion:v1')
            .digest()
        const signature = createHmac('sha256', key)
            .update(payload)
            .digest('base64url')
        expect(
            verifyPeerAssertion(`${payload}.${signature}`, SECRET, {
                audiences: ['peer'],
                nowSeconds: NOW,
            })
        ).toEqual({ ok: false, reason: 'ttl_exceeded' })
    })

    it('derives deterministic key material and stores only its hash', () => {
        const material = derivePeerKeyMaterial('platform-secret', 'pk_1', 1)
        expect(material).toBe(
            createHmac('sha256', 'platform-secret')
                .update(`${PEER_KEY_DERIVATION_PURPOSE}:pk_1:1`)
                .digest('hex')
        )
        expect(hashPeerKeyMaterial(material)).toHaveLength(64)
        expect(hashPeerKeyMaterial(material)).not.toBe(material)
        expect(derivePeerKeyMaterial('other-secret', 'pk_1', 1)).not.toBe(
            material
        )
    })

    it('freezes contracts, paths, scopes and registry additions', () => {
        const routeOf = (contract: {
            readonly '~orpc': {
                readonly meta: {
                    readonly '~openapi'?: {
                        readonly path?: string
                        readonly method?: string
                    }
                }
            }
        }) => contract['~orpc'].meta['~openapi']
        expect(routeOf(runtimePeerAssertionContract)).toMatchObject({
            method: 'POST',
            path: '/v1/auth/peer-assertion',
        })
        expect(routeOf(runtimePeerVerifyContract)).toMatchObject({
            method: 'POST',
            path: '/v1/auth/peer/verify',
        })
        expect(routeOf(runtimePeerDomainContract.assertion)).toMatchObject({
            path: '/app/v1/runtime/peer/assertion',
        })
        expect(routeOf(runtimePeerDomainContract.verify)).toMatchObject({
            path: '/app/v1/runtime/peer/verify',
        })
        expect(PEER_FEATURE_SCOPES.auth).toEqual(['auth.peer', 'auth.verify'])
        expect(
            PEER_PROCEDURE_REGISTRY_ADDITIONS.map((entry) => entry.id)
        ).toEqual(['auth.peerAssertion', 'auth.peerVerify'])
        expect(peerAssertionClaimsSchema.safeParse({}).success).toBe(false)
    })
})
