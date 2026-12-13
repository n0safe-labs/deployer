import { createPublicKey, verify as cryptoVerify } from 'node:crypto'

/**
 * Pure RS256 JWT verification over node:crypto — no network, no clock reads of
 * its own (the caller pins `nowSeconds`), so a spec can sign with a real RSA
 * keypair it generated in-process and exercise the exact production path.
 *
 * Refusals carry a `kind` because the operator remedy differs per kind:
 * `wrong_issuer` means "register this issuer", `expired` means "the workload
 * waited too long", `bad_signature` means "not who it claims to be" — and none
 * of them may collapse into a generic 401 in the audit trail.
 */

export type JwtClaims = {
    readonly iss?: string
    readonly sub?: string
    readonly aud?: string | readonly string[]
    readonly exp?: number
    readonly nbf?: number
    readonly iat?: number
    readonly [key: string]: unknown
}

export type JwtRefusalKind =
    | 'malformed'
    | 'unsupported_alg'
    | 'unknown_kid'
    | 'bad_signature'
    | 'wrong_issuer'
    | 'wrong_audience'
    | 'expired'
    | 'not_yet_valid'
    | 'missing_claim'

export type JwtVerification =
    | { readonly ok: true; readonly claims: JwtClaims }
    | { readonly ok: false; readonly kind: JwtRefusalKind }

export type Jwk = {
    readonly kid?: string
    readonly kty?: string
    readonly alg?: string
    readonly use?: string
    readonly n?: string
    readonly e?: string
    readonly x5c?: readonly string[]
    readonly [key: string]: unknown
}

export type Jwks = { readonly keys: readonly Jwk[] }

const base64UrlDecode = (part: string): Buffer =>
    Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64')

export function decodeJwt(token: string): {
    readonly header: Record<string, unknown>
    readonly claims: JwtClaims
    readonly signingInput: string
    readonly signature: Buffer
} | null {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const [encodedHeader, encodedClaims, encodedSignature] = parts
    if (
        encodedHeader === undefined ||
        encodedClaims === undefined ||
        encodedSignature === undefined
    ) {
        return null
    }
    try {
        const header = JSON.parse(
            base64UrlDecode(encodedHeader).toString('utf8')
        ) as Record<string, unknown>
        const claims = JSON.parse(
            base64UrlDecode(encodedClaims).toString('utf8')
        ) as JwtClaims
        return {
            header,
            claims,
            signingInput: `${encodedHeader}.${encodedClaims}`,
            signature: base64UrlDecode(encodedSignature),
        }
    } catch {
        return null
    }
}

/** The JWK for a `kid` (an absent kid matches only a single-key set). */
export function selectJwk(jwks: Jwks, kid: string | undefined): Jwk | null {
    if (kid !== undefined) {
        return jwks.keys.find((key) => key.kid === kid) ?? null
    }
    return jwks.keys.length === 1 ? (jwks.keys[0] ?? null) : null
}

function publicKeyFromJwk(jwk: Jwk): ReturnType<typeof createPublicKey> | null {
    try {
        if (jwk.x5c !== undefined && jwk.x5c.length > 0) {
            const cert = Buffer.from(jwk.x5c[0] ?? '', 'base64')
            const pem = `-----BEGIN CERTIFICATE-----\n${cert
                .toString('base64')
                .replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----`
            return createPublicKey(pem)
        }
        return createPublicKey({
            key: jwk,
            format: 'jwk',
        })
    } catch {
        return null
    }
}

export type Rs256Expectations = {
    readonly jwks: Jwks
    readonly issuer: string
    readonly audiences: readonly string[]
    readonly nowSeconds: number
    /** Tolerance for `exp`/`nbf` skew, in seconds (default 60). */
    readonly clockSkewSeconds?: number
}

export function audienceMatches(
    aud: string | readonly string[] | undefined,
    expected: readonly string[]
): boolean {
    if (aud === undefined) return false
    const presented = Array.isArray(aud) ? aud : [aud]
    return presented.some((one: string) => expected.includes(one))
}

/**
 * Verify an RS256 JWT end to end: shape, alg, kid, signature, then the
 * registered claims (`iss`, `aud`, `exp`, `nbf`, `sub`) against `expectations`.
 */
export function verifyRs256Jwt(
    token: string,
    expectations: Rs256Expectations
): JwtVerification {
    const decoded = decodeJwt(token)
    if (decoded === null) return { ok: false, kind: 'malformed' }
    const { header, claims } = decoded
    if (header.alg !== 'RS256') return { ok: false, kind: 'unsupported_alg' }

    const kid = typeof header.kid === 'string' ? header.kid : undefined
    const jwk = selectJwk(expectations.jwks, kid)
    if (jwk === null) return { ok: false, kind: 'unknown_kid' }
    const key = publicKeyFromJwk(jwk)
    if (key === null) return { ok: false, kind: 'bad_signature' }

    let signatureOk = false
    try {
        signatureOk = cryptoVerify(
            'RSA-SHA256',
            Buffer.from(decoded.signingInput, 'utf8'),
            key,
            decoded.signature
        )
    } catch {
        // signatureOk stays false: a verifier failure is a bad signature.
    }
    if (!signatureOk) return { ok: false, kind: 'bad_signature' }

    if (claims.iss === undefined) return { ok: false, kind: 'missing_claim' }
    if (claims.iss !== expectations.issuer) {
        return { ok: false, kind: 'wrong_issuer' }
    }
    if (!audienceMatches(claims.aud, expectations.audiences)) {
        return { ok: false, kind: 'wrong_audience' }
    }
    if (typeof claims.sub !== 'string' || claims.sub === '') {
        return { ok: false, kind: 'missing_claim' }
    }

    const skew = expectations.clockSkewSeconds ?? 60
    const now = expectations.nowSeconds
    if (typeof claims.exp !== 'number') {
        return { ok: false, kind: 'missing_claim' }
    }
    if (now > claims.exp + skew) return { ok: false, kind: 'expired' }
    if (typeof claims.nbf === 'number' && now + skew < claims.nbf) {
        return { ok: false, kind: 'not_yet_valid' }
    }
    return { ok: true, claims }
}
