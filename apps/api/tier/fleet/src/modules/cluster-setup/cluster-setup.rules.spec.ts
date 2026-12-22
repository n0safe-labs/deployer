import { describe, expect, it } from 'vitest'

import type { SignedJoinCodePayload } from '@deployer/fleet-contracts/modules/cluster-setup/schemas'

import {
    DEFAULT_JOIN_CODE_TTL_MS,
    MAX_JOIN_CODE_TTL_MS,
    generateSigningKeyPair,
    hashJoinCode,
    isValidJoinCodeTtl,
    roleCapAllowedByPolicy,
    signJoinCode,
    signSpecRevision,
    specHashOf,
    verifyJoinCode,
    verifySpecRevision,
} from './cluster-setup.rules'

const NOW = new Date('2026-12-16T10:00:00.000Z')

const key = generateSigningKeyPair()

function payloadFor(
    over: Partial<SignedJoinCodePayload> = {}
): SignedJoinCodePayload {
    return {
        v: 1,
        kind: 'deployer.join',
        clusterId: 'cluster-1',
        clusterName: 'Acme production',
        specRevision: 3,
        founderAddrs: ['10.0.0.5:2377', '10.0.0.6:2377'],
        roleCap: 'worker',
        jti: '11111111-1111-4111-8111-111111111111',
        issuedAt: NOW.toISOString(),
        expiresAt: new Date(
            NOW.getTime() + DEFAULT_JOIN_CODE_TTL_MS
        ).toISOString(),
        databaseMode: 'managed',
        dashboardEnabled: true,
        publicKeyJwk: key.publicKeyJwk,
        ...over,
    }
}

describe('cluster setup signed join code rules', () => {
    it('signs and verifies the exact v1 token format round-trip', () => {
        const payload = payloadFor()
        const code = signJoinCode(payload, key.privateKeyPem)
        const parts = code.split('.')
        expect(parts).toHaveLength(3)
        expect(parts[0]).toBe('v1')
        expect(parts[1]).toMatch(/^[A-Za-z0-9_-]+$/)
        expect(parts[2]).toMatch(/^[A-Za-z0-9_-]+$/)
        const decoded = JSON.parse(
            Buffer.from(parts[1] ?? '', 'base64url').toString('utf8')
        ) as Record<string, unknown>
        expect(Object.keys(decoded).sort()).toEqual(
            [
                'v',
                'kind',
                'clusterId',
                'clusterName',
                'specRevision',
                'founderAddrs',
                'roleCap',
                'jti',
                'issuedAt',
                'expiresAt',
                'databaseMode',
                'dashboardEnabled',
                'publicKeyJwk',
            ].sort()
        )
        expect(verifyJoinCode(code, { now: NOW })).toEqual({
            ok: true,
            payload,
        })
    })

    it('rejects a tampered payload or signature as signature_invalid', () => {
        const payload = payloadFor()
        const code = signJoinCode(payload, key.privateKeyPem)
        const [version = '', payloadPart = '', signaturePart = ''] =
            code.split('.')
        const tamperedPayload = Buffer.from(
            JSON.stringify({ ...payload, clusterName: 'Evil cluster' }),
            'utf8'
        ).toString('base64url')
        expect(
            verifyJoinCode(`${version}.${tamperedPayload}.${signaturePart}`, {
                now: NOW,
            })
        ).toEqual({
            ok: false,
            reasonCode: 'join_code_signature_invalid',
        })

        const signature = signaturePart
        const sigIndex = Math.floor(signature.length / 2)
        const sigChar = signature[sigIndex] ?? 'A'
        const flipped =
            signature.slice(0, sigIndex) +
            (sigChar === 'A' ? 'B' : 'A') +
            signature.slice(sigIndex + 1)
        expect(
            verifyJoinCode(`${version}.${payloadPart}.${flipped}`, { now: NOW })
        ).toEqual({
            ok: false,
            reasonCode: 'join_code_signature_invalid',
        })
    })

    it('rejects malformed tokens without throwing', () => {
        const malformed = [
            '',
            'garbage',
            'v2.abc.def',
            'v1.only-two-parts',
            'v1.not!base64.sig',
            `v1.${Buffer.from('{', 'utf8').toString('base64url')}.AAAA`,
            `v1.${Buffer.from('{}', 'utf8').toString('base64url')}.AAAA`,
            `v1.${Buffer.from(
                JSON.stringify({ ...payloadFor(), kind: 'other' }),
                'utf8'
            ).toString('base64url')}.AAAA`,
        ]
        for (const token of malformed) {
            expect(verifyJoinCode(token, { now: NOW })).toEqual({
                ok: false,
                reasonCode: 'join_code_malformed',
            })
        }
    })

    it('rejects an expired token with join_code_expired', () => {
        const payload = payloadFor()
        const code = signJoinCode(payload, key.privateKeyPem)
        expect(
            verifyJoinCode(code, {
                now: new Date(Date.parse(payload.expiresAt)),
            })
        ).toEqual({ ok: false, reasonCode: 'join_code_expired' })
        expect(
            verifyJoinCode(code, {
                now: new Date(Date.parse(payload.expiresAt) + 1),
            })
        ).toEqual({ ok: false, reasonCode: 'join_code_expired' })
        expect(
            verifyJoinCode(code, {
                now: new Date(Date.parse(payload.expiresAt) - 1),
            }).ok
        ).toBe(true)
    })

    it('validates role caps and ttl bounds', () => {
        expect(
            roleCapAllowedByPolicy('worker', { allowManagerJoins: false })
        ).toBe(true)
        expect(
            roleCapAllowedByPolicy('manager', { allowManagerJoins: false })
        ).toBe(false)
        expect(
            roleCapAllowedByPolicy('manager', { allowManagerJoins: true })
        ).toBe(true)
        expect(isValidJoinCodeTtl(DEFAULT_JOIN_CODE_TTL_MS)).toBe(true)
        expect(isValidJoinCodeTtl(MAX_JOIN_CODE_TTL_MS)).toBe(true)
        expect(isValidJoinCodeTtl(MAX_JOIN_CODE_TTL_MS + 1)).toBe(false)
        expect(isValidJoinCodeTtl(0)).toBe(false)
        expect(isValidJoinCodeTtl(-1)).toBe(false)
        expect(isValidJoinCodeTtl(1.5)).toBe(false)
    })

    it('hashes the cluster spec deterministically regardless of key order', () => {
        const spec = {
            clusterId: 'cluster-1',
            name: 'Acme production',
            founderAddrs: ['10.0.0.5:2377', '10.0.0.6:2377'],
            databaseMode: 'managed' as const,
            dashboardEnabled: true,
            rolePolicy: { allowManagerJoins: false },
        }
        const reordered = {
            rolePolicy: { allowManagerJoins: false },
            dashboardEnabled: true,
            databaseMode: 'managed' as const,
            founderAddrs: ['10.0.0.5:2377', '10.0.0.6:2377'],
            name: 'Acme production',
            clusterId: 'cluster-1',
        }
        const hash = specHashOf(spec)
        expect(hash).toMatch(/^[0-9a-f]{64}$/)
        expect(specHashOf(reordered)).toBe(hash)
        expect(specHashOf({ ...spec, dashboardEnabled: false })).not.toBe(hash)
        expect(specHashOf({ ...spec, name: 'Other' })).not.toBe(hash)
        expect(
            specHashOf({
                ...spec,
                founderAddrs: ['10.0.0.6:2377', '10.0.0.5:2377'],
            })
        ).not.toBe(hash)
        expect(
            specHashOf({
                ...spec,
                rolePolicy: { allowManagerJoins: true },
            })
        ).not.toBe(hash)
    })

    it('generates an Ed25519 key pair and signs spec hashes deterministically', () => {
        expect(key.publicKeyJwk).toMatchObject({
            kty: 'OKP',
            crv: 'Ed25519',
        })
        expect(key.privateKeyPem).toContain('-----BEGIN PRIVATE KEY-----')
        const hash = specHashOf({
            clusterId: 'cluster-1',
            name: 'Acme production',
            founderAddrs: ['10.0.0.5:2377'],
            databaseMode: 'managed',
            dashboardEnabled: true,
            rolePolicy: { allowManagerJoins: false },
        })
        const signature = signSpecRevision(hash, key.privateKeyPem)
        expect(signSpecRevision(hash, key.privateKeyPem)).toBe(signature)
        expect(verifySpecRevision(hash, signature, key.publicKeyJwk)).toBe(true)
        expect(
            verifySpecRevision('0'.repeat(64), signature, key.publicKeyJwk)
        ).toBe(false)
        const other = generateSigningKeyPair()
        expect(verifySpecRevision(hash, signature, other.publicKeyJwk)).toBe(
            false
        )
    })

    it('hashes the raw join code to a stable sha256 hex', () => {
        const code = signJoinCode(payloadFor(), key.privateKeyPem)
        const hash = hashJoinCode(code)
        expect(hash).toMatch(/^[0-9a-f]{64}$/)
        expect(hashJoinCode(code)).toBe(hash)
        expect(hashJoinCode(`${code}x`)).not.toBe(hash)
    })
})
