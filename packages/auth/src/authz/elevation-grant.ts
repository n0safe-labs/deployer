import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Signed JIT elevation grant (`I04` F2).
 *
 * The token is handed to node-side exec sessions, which cannot reach identity
 * to re-check the elevation. It is therefore a compact HMAC-signed capability:
 * `base64url(JSON(payload)).base64url(HMAC-SHA256(derivedKey, payloadB64))`.
 *
 * The key is derived from the platform secret with a fixed purpose label so
 * the same secret used for other signatures cannot be replayed as an
 * elevation grant. The payload field order is literal and load-bearing: the
 * node-agent verifier recomputes the signature over the exact serialized JSON.
 */
const ELEVATION_GRANT_KEY_PURPOSE = 'deployer:exec-elevation:v1'
const ELEVATION_GRANT_MAX_LIFETIME_MS = 3_600_000

export interface ElevationGrantInput {
    readonly elevationId: string
    readonly grantId: string
    readonly actorId: string
    readonly organizationId: string
    readonly permissions: readonly string[]
    readonly nodeId: string | null
    /** Epoch milliseconds. */
    readonly issuedAt: number
    /** Epoch milliseconds. */
    readonly expiresAt: number
    readonly nonce: string
}

export type ElevationGrantPayload = ElevationGrantInput & {
    readonly kind: 'exec_elevation'
}

export interface VerifyElevationGrantOptions {
    /** Epoch milliseconds; defaults to the wall clock. */
    readonly now?: number
    /** When supplied, the token must be bound to exactly this node (or null). */
    readonly nodeId?: string | null
    /** One required permission; fails closed when absent from the token. */
    readonly requiredPermission?: string
    /** Every permission in this list must be present in the token. */
    readonly requiredPermissions?: readonly string[]
    /** Allowed future clock skew for `issuedAt` (default 0). */
    readonly clockSkewMs?: number
}

function signingKeyOf(secret: string): Buffer {
    return createHmac('sha256', secret)
        .update(ELEVATION_GRANT_KEY_PURPOSE)
        .digest()
}

function signatureOf(payloadB64: string, signingKey: Buffer): string {
    return createHmac('sha256', signingKey)
        .update(payloadB64)
        .digest('base64url')
}

/** Sign an elevation grant for node-side exec sessions. */
export function signElevationGrant(
    input: ElevationGrantInput,
    secret: string
): string {
    if (typeof secret !== 'string' || secret.trim() === '') {
        throw new Error('Elevation grant secret must not be empty')
    }
    // Key order is literal: the node-agent verifier independently serializes
    // the same object and compares the HMAC over this exact payload.
    const payload: ElevationGrantPayload = {
        kind: 'exec_elevation',
        elevationId: input.elevationId,
        grantId: input.grantId,
        actorId: input.actorId,
        organizationId: input.organizationId,
        permissions: [...input.permissions],
        nodeId: input.nodeId,
        issuedAt: input.issuedAt,
        expiresAt: input.expiresAt,
        nonce: input.nonce,
    }
    const payloadB64 = Buffer.from(JSON.stringify(payload)).toString(
        'base64url'
    )
    const signingKey = signingKeyOf(secret)
    return `${payloadB64}.${signatureOf(payloadB64, signingKey)}`
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0
}

function isNonNegativeInteger(value: unknown): value is number {
    return (
        typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    )
}

function isPayload(value: unknown): value is ElevationGrantPayload {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }
    const candidate = value as Record<string, unknown>
    return (
        candidate.kind === 'exec_elevation' &&
        isNonEmptyString(candidate.elevationId) &&
        isNonEmptyString(candidate.grantId) &&
        isNonEmptyString(candidate.actorId) &&
        isNonEmptyString(candidate.organizationId) &&
        Array.isArray(candidate.permissions) &&
        candidate.permissions.every(isNonEmptyString) &&
        (candidate.nodeId === null || isNonEmptyString(candidate.nodeId)) &&
        isNonNegativeInteger(candidate.issuedAt) &&
        isNonNegativeInteger(candidate.expiresAt) &&
        isNonEmptyString(candidate.nonce)
    )
}

/**
 * Verify signature, shape, lifetime, optional node binding and required
 * permissions. Any failure is a plain `null`; callers fail closed.
 */
export function verifyElevationGrant(
    token: string,
    secret: string,
    options: VerifyElevationGrantOptions = {}
): ElevationGrantPayload | null {
    if (typeof secret !== 'string' || secret.trim() === '') return null
    const [payloadB64, signature, extra] = token.split('.')
    if (
        payloadB64 === undefined ||
        signature === undefined ||
        extra !== undefined ||
        payloadB64.length === 0 ||
        signature.length === 0
    ) {
        return null
    }

    const signingKey = signingKeyOf(secret)
    const expected = Buffer.from(signatureOf(payloadB64, signingKey))
    const actual = Buffer.from(signature)
    if (
        expected.length !== actual.length ||
        !timingSafeEqual(expected, actual)
    ) {
        return null
    }

    let decoded: unknown
    try {
        decoded = JSON.parse(
            Buffer.from(payloadB64, 'base64url').toString('utf8')
        ) as unknown
    } catch {
        return null
    }
    if (!isPayload(decoded)) return null
    if (
        decoded.expiresAt <= decoded.issuedAt ||
        decoded.expiresAt - decoded.issuedAt > ELEVATION_GRANT_MAX_LIFETIME_MS
    ) {
        return null
    }

    const now = options.now ?? Date.now()
    if (!Number.isFinite(now)) return null
    const skewMs = options.clockSkewMs ?? 0
    if (!Number.isFinite(skewMs) || skewMs < 0) return null
    // `issuedAt` is the token's not-before: a token dated in the future is not
    // valid yet. `expiresAt` is exclusive, matching the grant resolver.
    if (now < decoded.issuedAt - skewMs) return null
    if (decoded.expiresAt <= now) return null
    if (options.nodeId !== undefined && decoded.nodeId !== options.nodeId) {
        return null
    }
    const required: string[] = [
        ...(options.requiredPermission === undefined
            ? []
            : [options.requiredPermission]),
        ...(options.requiredPermissions ?? []),
    ]
    if (required.length > 0) {
        const granted = new Set(decoded.permissions)
        if (!required.every((permission) => granted.has(permission))) {
            return null
        }
    }
    return decoded
}
