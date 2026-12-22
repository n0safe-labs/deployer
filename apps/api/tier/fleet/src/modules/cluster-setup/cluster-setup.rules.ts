import {
    createHash,
    createPrivateKey,
    createPublicKey,
    generateKeyPairSync,
    sign,
    verify,
} from 'node:crypto'

import {
    signedJoinCodePayloadSchema,
    type ClusterDatabaseMode,
    type ClusterJoinRoleCap,
    type SignedJoinCodePayload,
} from '@deployer/fleet-contracts/modules/cluster-setup/schemas'

/**
 * Pure rules for cluster setup v2 signed join codes and spec hashing.
 *
 * Token format:
 * `v1.<base64url(JSON.stringify(payload))>.<base64url(ed25519 signature)>`
 * where the Ed25519 signature covers the UTF-8 bytes of `v1.<payloadB64Url>`.
 * The public JWK is embedded in the payload (for local preview verification);
 * the server's capability table remains the one-time/revocation authority.
 */

export const JOIN_CODE_TOKEN_VERSION = 'v1'
export const DEFAULT_JOIN_CODE_TTL_MS = 900_000
export const MAX_JOIN_CODE_TTL_MS = 3_600_000

export type JoinCodeFailureReasonCode =
    'join_code_malformed' | 'join_code_signature_invalid' | 'join_code_expired'

export type JoinCodeVerificationResult =
    | { readonly ok: true; readonly payload: SignedJoinCodePayload }
    | { readonly ok: false; readonly reasonCode: JoinCodeFailureReasonCode }

export type ClusterSpecHashInput = {
    readonly clusterId: string
    readonly name: string
    readonly founderAddrs: readonly string[]
    readonly databaseMode: ClusterDatabaseMode
    readonly dashboardEnabled: boolean
    readonly rolePolicy: { readonly allowManagerJoins: boolean }
}

const BASE64URL = /^[A-Za-z0-9_-]+$/

const canonicalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonicalize)
    if (value !== null && typeof value === 'object') {
        const record = value as Record<string, unknown>
        return Object.fromEntries(
            Object.keys(record)
                .sort()
                .map((key) => [key, canonicalize(record[key])])
        )
    }
    return value
}

/** Deterministic JSON (sorted object keys) used for spec hashing. */
export function canonicalJson(value: unknown): string {
    return JSON.stringify(canonicalize(value))
}

/** SHA-256 hex of the canonical cluster spec (clusterId + spec fields). */
export function specHashOf(spec: ClusterSpecHashInput): string {
    const canonical = {
        clusterId: spec.clusterId,
        name: spec.name,
        founderAddrs: [...spec.founderAddrs],
        databaseMode: spec.databaseMode,
        dashboardEnabled: spec.dashboardEnabled,
        rolePolicy: {
            allowManagerJoins: spec.rolePolicy.allowManagerJoins,
        },
    }
    return createHash('sha256')
        .update(Buffer.from(canonicalJson(canonical), 'utf8'))
        .digest('hex')
}

/** SHA-256 hex of the raw join code; the only token form persisted. */
export function hashJoinCode(code: string): string {
    return createHash('sha256').update(Buffer.from(code, 'utf8')).digest('hex')
}

export function generateSigningKeyPair(): {
    readonly publicKeyJwk: Record<string, unknown>
    readonly privateKeyPem: string
} {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const jwk = publicKey.export({ format: 'jwk' })
    return {
        publicKeyJwk: { ...jwk },
        privateKeyPem: privateKey
            .export({ type: 'pkcs8', format: 'pem' })
            .toString(),
    }
}

/** Signs a join-code payload into the v1 token string. */
export function signJoinCode(
    payload: SignedJoinCodePayload,
    privateKeyPem: string
): string {
    const payloadB64Url = Buffer.from(JSON.stringify(payload), 'utf8').toString(
        'base64url'
    )
    const signingInput = `${JOIN_CODE_TOKEN_VERSION}.${payloadB64Url}`
    const signature = sign(
        null,
        Buffer.from(signingInput, 'utf8'),
        createPrivateKey(privateKeyPem)
    )
    return `${signingInput}.${signature.toString('base64url')}`
}

/** Verifies token structure, schema, signature against the embedded JWK, then expiry. */
export function verifyJoinCode(
    code: string,
    options: { readonly now?: Date } = {}
): JoinCodeVerificationResult {
    const parts = code.split('.')
    if (parts.length !== 3) {
        return { ok: false, reasonCode: 'join_code_malformed' }
    }
    const [version, payloadB64Url, signatureB64Url] = parts
    if (
        version !== JOIN_CODE_TOKEN_VERSION ||
        payloadB64Url === undefined ||
        signatureB64Url === undefined ||
        !BASE64URL.test(payloadB64Url) ||
        !BASE64URL.test(signatureB64Url)
    ) {
        return { ok: false, reasonCode: 'join_code_malformed' }
    }

    let decodedPayload: unknown
    try {
        const payloadJson = Buffer.from(payloadB64Url, 'base64url').toString(
            'utf8'
        )
        decodedPayload = JSON.parse(payloadJson)
    } catch {
        return { ok: false, reasonCode: 'join_code_malformed' }
    }

    const parsed = signedJoinCodePayloadSchema.safeParse(decodedPayload)
    if (!parsed.success) {
        return { ok: false, reasonCode: 'join_code_malformed' }
    }
    const payload = parsed.data
    const issuedAtMs = Date.parse(payload.issuedAt)
    const expiresAtMs = Date.parse(payload.expiresAt)
    if (
        Number.isNaN(issuedAtMs) ||
        Number.isNaN(expiresAtMs) ||
        expiresAtMs <= issuedAtMs
    ) {
        return { ok: false, reasonCode: 'join_code_malformed' }
    }

    let signatureValid = false
    try {
        const publicKey = createPublicKey({
            key: payload.publicKeyJwk as never,
            format: 'jwk',
        })
        const signature = Buffer.from(signatureB64Url, 'base64url')
        signatureValid =
            signature.length === 64 &&
            verify(
                null,
                Buffer.from(
                    `${JOIN_CODE_TOKEN_VERSION}.${payloadB64Url}`,
                    'utf8'
                ),
                publicKey,
                signature
            )
    } catch {
        signatureValid = false
    }
    if (!signatureValid) {
        return { ok: false, reasonCode: 'join_code_signature_invalid' }
    }

    const nowMs = (options.now ?? new Date()).getTime()
    if (nowMs >= expiresAtMs) {
        return { ok: false, reasonCode: 'join_code_expired' }
    }
    return { ok: true, payload }
}

/** Signs the canonical spec hash; the signature covers the ASCII hash bytes. */
export function signSpecRevision(
    specHash: string,
    privateKeyPem: string
): string {
    const signature = sign(
        null,
        Buffer.from(specHash, 'utf8'),
        createPrivateKey(privateKeyPem)
    )
    return signature.toString('base64url')
}

/** Verifies a spec revision signature against a public JWK. */
export function verifySpecRevision(
    specHash: string,
    signature: string,
    publicKeyJwk: Record<string, unknown>
): boolean {
    try {
        const publicKey = createPublicKey({
            key: publicKeyJwk as never,
            format: 'jwk',
        })
        return verify(
            null,
            Buffer.from(specHash, 'utf8'),
            publicKey,
            Buffer.from(signature, 'base64url')
        )
    } catch {
        return false
    }
}

/** Manager joins require the spec's role policy to allow them; workers always pass. */
export function roleCapAllowedByPolicy(
    roleCap: ClusterJoinRoleCap,
    rolePolicy: { readonly allowManagerJoins: boolean }
): boolean {
    return roleCap === 'worker' || rolePolicy.allowManagerJoins
}

export function isValidJoinCodeTtl(ttlMs: number): boolean {
    return Number.isInteger(ttlMs) && ttlMs > 0 && ttlMs <= MAX_JOIN_CODE_TTL_MS
}
