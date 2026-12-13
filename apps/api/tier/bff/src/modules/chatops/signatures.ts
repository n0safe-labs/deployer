import {
    createHmac,
    createPublicKey,
    timingSafeEqual,
    verify,
} from 'node:crypto'

import {
    decodeJwt,
    selectJwk,
    verifyRs256Jwt,
    type Jwks,
} from '../workload-identity/jwt'

/**
 * Provider signature verifiers — pure, over the EXACT raw body bytes.
 *
 * Every verifier fails closed on ambiguity: a missing header, a stale
 * timestamp, a malformed signature and a mismatched signature are the same
 * `false`, and the caller records `unauthorized` without learning which.
 * Timestamps window at 300 s in both directions (Slack and Discord sign a
 * seconds-since-epoch header; a replayed delivery older than that is refused
 * even when its signature is genuine).
 */

export const CHATOPS_SIGNATURE_WINDOW_SECONDS = 300

const withinWindow = (timestampSeconds: number, nowSeconds: number): boolean =>
    Number.isFinite(timestampSeconds) &&
    Math.abs(nowSeconds - timestampSeconds) <= CHATOPS_SIGNATURE_WINDOW_SECONDS

const safeEqualHex = (expectedHex: string, presentedHex: string): boolean => {
    const expected = Buffer.from(expectedHex, 'utf8')
    const presented = Buffer.from(presentedHex, 'utf8')
    if (expected.length !== presented.length) return false
    return timingSafeEqual(expected, presented)
}

/**
 * Slack: `v0:<timestamp>:<rawBody>` HMAC-SHA256, header `x-slack-signature`
 * carrying `v0=<hex>`.
 */
export function verifySlackSignature(input: {
    readonly signingSecret: string
    readonly signatureHeader: string | undefined
    readonly timestampHeader: string | undefined
    readonly rawBody: string
    readonly nowSeconds: number
}): boolean {
    if (
        input.signatureHeader === undefined ||
        input.timestampHeader === undefined
    ) {
        return false
    }
    const timestamp = Number(input.timestampHeader)
    if (!withinWindow(timestamp, input.nowSeconds)) return false
    const expected = createHmac('sha256', input.signingSecret)
        .update(`v0:${input.timestampHeader}:${input.rawBody}`, 'utf8')
        .digest('hex')
    const presented = input.signatureHeader.startsWith('v0=')
        ? input.signatureHeader.slice('v0='.length)
        : input.signatureHeader
    return safeEqualHex(expected, presented)
}

/**
 * Discord: Ed25519 over `<timestamp><rawBody>`, the signature keyed by the
 * application's raw 32-byte public key (hex, as Discord publishes it).
 */
export function verifyDiscordSignature(input: {
    readonly publicKeyHex: string
    readonly signatureHex: string | undefined
    readonly timestampHeader: string | undefined
    readonly rawBody: string
    readonly nowSeconds: number
}): boolean {
    if (
        input.signatureHex === undefined ||
        input.timestampHeader === undefined
    ) {
        return false
    }
    const timestamp = Number(input.timestampHeader)
    if (!withinWindow(timestamp, input.nowSeconds)) return false
    try {
        const rawKey = Buffer.from(input.publicKeyHex, 'hex')
        if (rawKey.length !== 32) return false
        const signature = Buffer.from(input.signatureHex, 'hex')
        if (signature.length !== 64) return false
        const key = createPublicKey({
            key: {
                kty: 'OKP',
                crv: 'Ed25519',
                x: rawKey.toString('base64url'),
            } as never,
            format: 'jwk',
        })
        return verify(
            null,
            Buffer.from(`${input.timestampHeader}${input.rawBody}`, 'utf8'),
            key,
            signature
        )
    } catch {
        return false
    }
}

export type TeamsVerification =
    { readonly ok: true } | { readonly ok: false; readonly kind: string }

/**
 * Teams/Bot Framework: a RS256 JWT in `Authorization: Bearer …`, verified
 * against the caller-fetched JWKS with issuer/audience pinned.
 */
export function verifyTeamsJwt(input: {
    readonly authorizationHeader: string | undefined
    readonly jwks: Jwks
    readonly issuer: string
    readonly audience: string
    readonly nowSeconds: number
}): TeamsVerification {
    const headerValue = input.authorizationHeader
    if (headerValue === undefined || !headerValue.startsWith('Bearer ')) {
        return { ok: false, kind: 'missing_bearer_token' }
    }
    const token = headerValue.slice('Bearer '.length).trim()
    const result = verifyRs256Jwt(token, {
        jwks: input.jwks,
        issuer: input.issuer,
        audiences: [input.audience],
        nowSeconds: input.nowSeconds,
    })
    return result.ok ? { ok: true } : { ok: false, kind: result.kind }
}

/** The unverified `kid`/`iss` peek used only to LOCATE a JWKS — never to trust. */
export function peekJwtKidAndIssuer(authorizationHeader: string | undefined): {
    readonly kid: string | undefined
    readonly issuer: string | undefined
} {
    if (authorizationHeader === undefined)
        return { kid: undefined, issuer: undefined }
    const token = authorizationHeader.startsWith('Bearer ')
        ? authorizationHeader.slice('Bearer '.length).trim()
        : authorizationHeader
    const decoded = decodeJwt(token)
    if (decoded === null) return { kid: undefined, issuer: undefined }
    return {
        kid:
            typeof decoded.header.kid === 'string'
                ? decoded.header.kid
                : undefined,
        issuer:
            typeof decoded.claims.iss === 'string'
                ? decoded.claims.iss
                : undefined,
    }
}

export { selectJwk }
