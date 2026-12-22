import { describe, expect, it } from 'vitest'

import {
    signElevationGrant,
    verifyElevationGrant,
    type ElevationGrantInput,
} from './elevation-grant'

const SECRET = 'elevation-test-secret'

const input: ElevationGrantInput = {
    elevationId: '11111111-1111-1111-1111-111111111111',
    grantId: '22222222-2222-2222-2222-222222222222',
    actorId: 'user-1',
    organizationId: 'org-1',
    permissions: ['container:exec'],
    nodeId: null,
    issuedAt: 1_700_000_000_000,
    expiresAt: 1_700_003_600_000,
    nonce: 'nonce-1',
}

/** Pinned fixed vector: key order and derivation are load-bearing for node-agent. */
const FIXED_TOKEN =
    'eyJraW5kIjoiZXhlY19lbGV2YXRpb24iLCJlbGV2YXRpb25JZCI6IjExMTExMTExLTExMTEtMTExMS0xMTExLTExMTExMTExMTExMSIsImdyYW50SWQiOiIyMjIyMjIyMi0yMjIyLTIyMjItMjIyMi0yMjIyMjIyMjIyMjIiLCJhY3RvcklkIjoidXNlci0xIiwib3JnYW5pemF0aW9uSWQiOiJvcmctMSIsInBlcm1pc3Npb25zIjpbImNvbnRhaW5lcjpleGVjIl0sIm5vZGVJZCI6bnVsbCwiaXNzdWVkQXQiOjE3MDAwMDAwMDAwMDAsImV4cGlyZXNBdCI6MTcwMDAwMzYwMDAwMCwibm9uY2UiOiJub25jZS0xIn0.bkrPXt6-Rvii9CRrn277AkmCnCyfDUvy4k2EgbhtCe0'

describe('elevation grant token', () => {
    it('signs the exact fixed vector', () => {
        expect(signElevationGrant(input, SECRET)).toBe(FIXED_TOKEN)
    })

    it('verifies a valid token and returns the payload', () => {
        expect(
            verifyElevationGrant(FIXED_TOKEN, SECRET, {
                now: input.issuedAt + 1_000,
            })
        ).toEqual({
            kind: 'exec_elevation',
            ...input,
        })
    })

    it('rejects tampered payload, signature and wrong secret', () => {
        const [payload, signature] = FIXED_TOKEN.split('.') as [string, string]
        const tamperedPayload = Buffer.from(
            JSON.stringify({ ...input, kind: 'exec_elevation', actorId: 'u2' })
        ).toString('base64url')
        expect(
            verifyElevationGrant(`${tamperedPayload}.${signature}`, SECRET, {
                now: input.issuedAt,
            })
        ).toBeNull()
        expect(
            verifyElevationGrant(
                `${payload}.${signature.slice(0, -1)}A`,
                SECRET,
                { now: input.issuedAt }
            )
        ).toBeNull()
        expect(
            verifyElevationGrant(FIXED_TOKEN, 'wrong-secret', {
                now: input.issuedAt,
            })
        ).toBeNull()
        expect(
            verifyElevationGrant('not-a-token', SECRET, {
                now: input.issuedAt,
            })
        ).toBeNull()
    })

    it('rejects expired and not-yet-valid tokens', () => {
        expect(
            verifyElevationGrant(FIXED_TOKEN, SECRET, {
                now: input.expiresAt,
            })
        ).toBeNull()
        expect(
            verifyElevationGrant(FIXED_TOKEN, SECRET, {
                now: input.issuedAt - 1,
            })
        ).toBeNull()
    })

    it('checks optional node binding and required permissions', () => {
        expect(
            verifyElevationGrant(FIXED_TOKEN, SECRET, {
                now: input.issuedAt,
                nodeId: null,
                requiredPermissions: ['container:exec'],
            })
        ).not.toBeNull()
        expect(
            verifyElevationGrant(FIXED_TOKEN, SECRET, {
                now: input.issuedAt,
                nodeId: 'node-1',
            })
        ).toBeNull()
        expect(
            verifyElevationGrant(FIXED_TOKEN, SECRET, {
                now: input.issuedAt,
                nodeId: null,
                requiredPermission: 'container:exec',
            })
        ).not.toBeNull()
        expect(
            verifyElevationGrant(FIXED_TOKEN, SECRET, {
                now: input.issuedAt,
                requiredPermissions: ['container:exec', 'secret:reveal'],
            })
        ).toBeNull()
        expect(
            verifyElevationGrant(FIXED_TOKEN, SECRET, {
                now: input.issuedAt,
                requiredPermission: 'secret:reveal',
            })
        ).toBeNull()
        expect(
            verifyElevationGrant(FIXED_TOKEN, SECRET, {
                now: input.issuedAt - 10_000,
                clockSkewMs: 30_000,
            })
        ).not.toBeNull()
    })

    it('binds a non-null nodeId and refuses an empty secret', () => {
        const nodeToken = signElevationGrant(
            { ...input, nodeId: 'node-1' },
            SECRET
        )
        expect(
            verifyElevationGrant(nodeToken, SECRET, {
                now: input.issuedAt,
                nodeId: 'node-1',
            })?.nodeId
        ).toBe('node-1')
        expect(
            verifyElevationGrant(nodeToken, SECRET, {
                now: input.issuedAt,
                nodeId: null,
            })
        ).toBeNull()
        expect(() => signElevationGrant(input, '   ')).toThrow()
    })
})
