import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    EXEC_ELEVATION_CONTEXT,
    EXEC_ELEVATION_MAX_LIFETIME_MS,
    EXEC_SESSION_EVENT_HASH_VERSION,
    EXEC_SESSION_GENESIS_HASH,
    EXEC_SESSION_PAYLOAD_MAX_LENGTH,
    EXEC_SESSION_REDACTED_MARKER,
    EXEC_SESSION_TRUNCATED_MARKER,
    execCommandDigest,
    execSessionEventHash,
    execSessionExpiresAt,
    execSessionPayloadDigest,
    isExecSessionExpired,
    redactExecCommand,
    redactExecPayload,
    redactExecString,
    validateExecCommand,
    verifyElevationGrant,
    verifyElevationGrantDetailed,
    verifyExecSessionChain,
    type ExecElevationGrant,
    type ExecSessionEventRecord,
} from './exec-session'

const SECRET = 'test-platform-secret'
const FIXED_PAYLOAD: ExecElevationGrant = {
    kind: 'exec_elevation',
    elevationId: 'elev-1',
    grantId: 'grant-1',
    actorId: 'actor-1',
    organizationId: 'org-1',
    permissions: ['container:exec'],
    nodeId: 'node-1',
    issuedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_001_000,
    nonce: 'nonce-1',
}

function mintToken(payload: ExecElevationGrant, secret = SECRET): string {
    const key = createHmac('sha256', secret)
        .update(EXEC_ELEVATION_CONTEXT)
        .digest()
    const payloadB64 = Buffer.from(JSON.stringify(payload)).toString(
        'base64url'
    )
    const signature = createHmac('sha256', key)
        .update(payloadB64)
        .digest('base64url')
    return `${payloadB64}.${signature}`
}

const FIXED_TOKEN =
    'eyJraW5kIjoiZXhlY19lbGV2YXRpb24iLCJlbGV2YXRpb25JZCI6ImVsZXYtMSIsImdyYW50SWQiOiJncmFudC0xIiwiYWN0b3JJZCI6ImFjdG9yLTEiLCJvcmdhbml6YXRpb25JZCI6Im9yZy0xIiwicGVybWlzc2lvbnMiOlsiY29udGFpbmVyOmV4ZWMiXSwibm9kZUlkIjoibm9kZS0xIiwiaXNzdWVkQXQiOjE3MDAwMDAwMDAwMDAsImV4cGlyZXNBdCI6MTcwMDAwMDAwMTAwMCwibm9uY2UiOiJub25jZS0xIn0.xLupU0cpOhW7f6Uqe-x3Dal7xuoZbTHxmuJtbXUEFls'

function event(
    seq: number,
    payload: unknown,
    prevHash: string,
    at = 1_700_000_000_000 + seq
): ExecSessionEventRecord {
    const text = JSON.stringify(payload)
    const payloadHash = execSessionPayloadDigest(text)
    const hash = execSessionEventHash({
        sessionId: 'sess-1',
        seq,
        at,
        kind: 'output',
        payloadHash,
        prevHash,
    })
    return {
        sessionId: 'sess-1',
        seq,
        at,
        kind: 'output',
        payload: text,
        payloadHash,
        prevHash,
        hash,
    }
}

describe('exec elevation grant verification', () => {
    it('verifies the fixed token vector and returns the payload', () => {
        expect(mintToken(FIXED_PAYLOAD)).toBe(FIXED_TOKEN)
        expect(
            verifyElevationGrant(FIXED_TOKEN, SECRET, {
                now: FIXED_PAYLOAD.issuedAt + 1,
                nodeId: 'node-1',
            })
        ).toEqual(FIXED_PAYLOAD)
    })

    it('refuses tampered payload/signature, malformed tokens and wrong secrets', () => {
        const [payloadPart, signaturePart] = FIXED_TOKEN.split('.') as [
            string,
            string,
        ]
        const tamperedPayload = Buffer.from(
            JSON.stringify({ ...FIXED_PAYLOAD, actorId: 'actor-evil' })
        ).toString('base64url')
        const tamperedSignature =
            signaturePart.slice(0, -1) +
            (signaturePart.endsWith('A') ? 'B' : 'A')
        for (const token of [
            `${tamperedPayload}.${signaturePart}`,
            `${payloadPart}.${tamperedSignature}`,
            `${FIXED_TOKEN}.extra`,
            'not-a-token',
            '',
        ]) {
            expect(
                verifyElevationGrant(token, SECRET, {
                    now: FIXED_PAYLOAD.issuedAt + 1,
                    nodeId: 'node-1',
                })
            ).toBeNull()
        }
        expect(
            verifyElevationGrantDetailed(FIXED_TOKEN, 'wrong-secret', {
                now: FIXED_PAYLOAD.issuedAt + 1,
                nodeId: 'node-1',
            })
        ).toEqual({ ok: false, reason: 'bad_signature' })
    })

    it('refuses expired, future, overlong-lifetime and inverted-lifetime grants', () => {
        const now = FIXED_PAYLOAD.issuedAt + 1
        expect(
            verifyElevationGrantDetailed(FIXED_TOKEN, SECRET, {
                now: FIXED_PAYLOAD.expiresAt,
                nodeId: 'node-1',
            })
        ).toEqual({ ok: false, reason: 'expired' })

        const tooLong = mintToken({
            ...FIXED_PAYLOAD,
            expiresAt:
                FIXED_PAYLOAD.issuedAt + EXEC_ELEVATION_MAX_LIFETIME_MS + 1,
        })
        expect(
            verifyElevationGrantDetailed(tooLong, SECRET, {
                now,
                nodeId: 'node-1',
            })
        ).toEqual({ ok: false, reason: 'invalid_lifetime' })

        const inverted = mintToken({
            ...FIXED_PAYLOAD,
            expiresAt: FIXED_PAYLOAD.issuedAt,
        })
        expect(
            verifyElevationGrantDetailed(inverted, SECRET, {
                now,
                nodeId: 'node-1',
            })
        ).toEqual({ ok: false, reason: 'invalid_lifetime' })

        const future = mintToken({
            ...FIXED_PAYLOAD,
            issuedAt: now + 60_000,
            expiresAt: now + 120_000,
        })
        expect(
            verifyElevationGrantDetailed(future, SECRET, {
                now,
                nodeId: 'node-1',
            })
        ).toEqual({ ok: false, reason: 'not_yet_valid' })
    })

    it('refuses the wrong permission and honours a custom required permission', () => {
        const noExec = mintToken({
            ...FIXED_PAYLOAD,
            permissions: ['container:read'],
        })
        expect(
            verifyElevationGrantDetailed(noExec, SECRET, {
                now: FIXED_PAYLOAD.issuedAt + 1,
                nodeId: 'node-1',
            })
        ).toEqual({ ok: false, reason: 'wrong_permission' })
        expect(
            verifyElevationGrant(noExec, SECRET, {
                now: FIXED_PAYLOAD.issuedAt + 1,
                nodeId: 'node-1',
                requiredPermission: 'container:read',
            })
        ).toMatchObject({ permissions: ['container:read'] })
    })

    it('refuses a grant bound to another node but accepts an unbound one', () => {
        expect(
            verifyElevationGrantDetailed(FIXED_TOKEN, SECRET, {
                now: FIXED_PAYLOAD.issuedAt + 1,
                nodeId: 'node-2',
            })
        ).toEqual({ ok: false, reason: 'wrong_node' })
        expect(
            verifyElevationGrant(FIXED_TOKEN, SECRET, {
                now: FIXED_PAYLOAD.issuedAt + 1,
                nodeId: 'node-1',
            })
        ).not.toBeNull()
        const unbound = mintToken({ ...FIXED_PAYLOAD, nodeId: null })
        expect(
            verifyElevationGrant(unbound, SECRET, {
                now: FIXED_PAYLOAD.issuedAt + 1,
                nodeId: 'node-2',
            })
        ).not.toBeNull()
    })
})

describe('exec session hash chain helpers', () => {
    it('hashes canonical event fields and verifies an intact chain', () => {
        const first = event(1, { line: 'one' }, EXEC_SESSION_GENESIS_HASH)
        const second = event(2, { line: 'two' }, first.hash)
        expect(EXEC_SESSION_EVENT_HASH_VERSION).toBe('exec-session-event/v1')
        expect(second.hash).not.toBe(first.hash)
        expect(
            verifyExecSessionChain({
                sessionId: 'sess-1',
                events: [second, first],
                eventCount: 2,
                headHash: second.hash,
            })
        ).toEqual({
            ok: true,
            checked: 2,
            headHash: second.hash,
        })
    })

    it('detects seq gaps, prev-link breaks, payload/hash mismatches and head mismatches', () => {
        const first = event(1, { line: 'one' }, EXEC_SESSION_GENESIS_HASH)
        const second = event(2, { line: 'two' }, first.hash)

        expect(
            verifyExecSessionChain({
                sessionId: 'sess-1',
                events: [first, event(3, { line: 'three' }, first.hash)],
                eventCount: 2,
                headHash: first.hash,
            }).firstBroken
        ).toEqual({ seq: 3, reason: 'seq-gap' })

        expect(
            verifyExecSessionChain({
                sessionId: 'sess-1',
                events: [first, { ...second, prevHash: 'f'.repeat(64) }],
                eventCount: 2,
                headHash: second.hash,
            }).firstBroken
        ).toEqual({ seq: 2, reason: 'prev-link' })

        expect(
            verifyExecSessionChain({
                sessionId: 'sess-1',
                events: [first, { ...second, payload: '{"line":"tampered"}' }],
                eventCount: 2,
                headHash: second.hash,
            }).firstBroken
        ).toEqual({ seq: 2, reason: 'payload-hash' })

        expect(
            verifyExecSessionChain({
                sessionId: 'sess-1',
                events: [first, { ...second, at: second.at + 1 }],
                eventCount: 2,
                headHash: second.hash,
            }).firstBroken
        ).toEqual({ seq: 2, reason: 'hash-mismatch' })

        expect(
            verifyExecSessionChain({
                sessionId: 'sess-1',
                events: [first, second],
                eventCount: 2,
                headHash: first.hash,
            }).firstBroken
        ).toEqual({ seq: 2, reason: 'head-mismatch' })
    })
})

describe('exec redaction helpers', () => {
    it('masks bearer tokens, secret assignments, private keys and URL credentials', () => {
        const redacted = redactExecString(
            [
                'Authorization: Bearer abc.def.ghi',
                'password=hunter2',
                '"api_key":"sk-123"',
                '-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----',
                'postgres://admin:supersecret@db.internal:5432/app',
                'Basic dXNlcjpwYXNz',
            ].join(' ')
        )
        expect(redacted).not.toContain('abc.def.ghi')
        expect(redacted).not.toContain('hunter2')
        expect(redacted).not.toContain('sk-123')
        expect(redacted).not.toContain('MIIE')
        expect(redacted).not.toContain('supersecret')
        expect(redacted).not.toContain('dXNlcjpwYXNz')
        expect(redacted).toContain('[REDACTED PRIVATE KEY]')
        expect(redacted).toContain('postgres://[REDACTED]@db.internal')
    })

    it('redacts nested sensitive keys recursively and never returns empty output', () => {
        const redacted = redactExecPayload({
            output: 'token=abc123',
            nested: {
                password: 'p',
                token: 't',
                secret: 's',
                api_key: 'k',
                safe: 'visible',
            },
            list: [{ authorization: 'Bearer xyz' }, 42, true, null],
        }) as Record<string, unknown>
        const nested = redacted.nested as Record<string, unknown>
        expect(redacted.output).toBe('token=[REDACTED]')
        expect(nested.password).toBe(EXEC_SESSION_REDACTED_MARKER)
        expect(nested.token).toBe(EXEC_SESSION_REDACTED_MARKER)
        expect(nested.secret).toBe(EXEC_SESSION_REDACTED_MARKER)
        expect(nested.api_key).toBe(EXEC_SESSION_REDACTED_MARKER)
        expect(nested.safe).toBe('visible')
        expect((redacted.list as unknown[])[0]).toEqual({
            authorization: EXEC_SESSION_REDACTED_MARKER,
        })
        expect(redactExecString('password=')).not.toBe('')
    })

    it('truncates long strings to 16 KiB with a marker', () => {
        const long = 'a'.repeat(EXEC_SESSION_PAYLOAD_MAX_LENGTH + 100)
        const out = redactExecString(long)
        expect(out.length).toBe(EXEC_SESSION_PAYLOAD_MAX_LENGTH)
        expect(out.endsWith(EXEC_SESSION_TRUNCATED_MARKER)).toBe(true)
    })

    it('redacts command argv including separate sensitive flag values', () => {
        const command = [
            'docker',
            'exec',
            '--password',
            'hunter2',
            '--token=abc',
            'container',
        ]
        const redacted = redactExecCommand(command)
        expect(redacted).toEqual([
            'docker',
            'exec',
            '--password',
            EXEC_SESSION_REDACTED_MARKER,
            '--token=[REDACTED]',
            'container',
        ])
        expect(execCommandDigest(command)).toMatch(/^[0-9a-f]{64}$/)
        expect(execCommandDigest(command)).not.toBe(
            execCommandDigest([...command, 'extra'])
        )
        expect(validateExecCommand(command)).toBeNull()
        expect(validateExecCommand([])).not.toBeNull()
        expect(validateExecCommand([''])).not.toBeNull()
    })

    it('computes expiry from the grant and the node cap', () => {
        expect(
            execSessionExpiresAt({
                now: 1_000,
                elevationExpiresAt: 5_000,
                maxSessionMs: 2_000,
            })
        ).toBe(3_000)
        expect(
            execSessionExpiresAt({
                now: 1_000,
                elevationExpiresAt: 2_000,
                maxSessionMs: 9_000,
            })
        ).toBe(2_000)
        expect(
            isExecSessionExpired({ state: 'active', expiresAt: 2_000 }, 2_000)
        ).toBe(true)
        expect(
            isExecSessionExpired({ state: 'ended', expiresAt: 2_000 }, 3_000)
        ).toBe(false)
    })
})
