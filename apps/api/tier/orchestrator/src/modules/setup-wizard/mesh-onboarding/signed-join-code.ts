import { createPublicKey, verify } from 'node:crypto'

import {
    setupSignedJoinCodePayloadSchema,
    type SetupJoinCodePreview,
    type SetupSignedJoinCodePayload,
} from '@deployer/contracts-entities'

/**
 * Decodes a Setup v2 signed join code locally.
 *
 * Format: `v1.<base64url(JSON payload)>.<base64url(ed25519 signature)>`. The
 * signature covers the UTF-8 bytes of `v1.<payloadBase64Url>` — the token's
 * header prefix plus its payload segment, so tampering with either is caught.
 * No network or node-door call happens here: a bad code is an answer, not an
 * outage.
 */
const SIGNED_JOIN_CODE_VERSION = 'v1'
const BASE64URL_SEGMENT = /^[A-Za-z0-9_-]+$/

export type SignedJoinCodeFailureCode = Exclude<
    NonNullable<SetupJoinCodePreview['reasonCode']>,
    'join_code_not_found' | 'join_code_used' | 'join_code_revoked'
>

export type DecodeSignedJoinCodeResult =
    | { readonly ok: true; readonly payload: SetupSignedJoinCodePayload }
    | { readonly ok: false; readonly reasonCode: SignedJoinCodeFailureCode }

export type SignedJoinCodeOptions = {
    readonly now?: Date
}

const malformed = (): DecodeSignedJoinCodeResult => ({
    ok: false,
    reasonCode: 'join_code_malformed',
})

/**
 * Validate the token envelope, payload schema, signature and expiry, in that
 * order. The signature is checked before expiry so a tampered/forged code is
 * reported as a signature failure even if its payload claims an old date.
 */
export function decodeSignedJoinCode(
    code: string,
    options: SignedJoinCodeOptions = {}
): DecodeSignedJoinCodeResult {
    if (typeof code !== 'string' || code.length === 0) return malformed()
    const segments = code.split('.')
    if (segments.length !== 3) return malformed()
    const [version, payloadSegment, signatureSegment] = segments
    if (
        version !== SIGNED_JOIN_CODE_VERSION ||
        payloadSegment === undefined ||
        signatureSegment === undefined ||
        !BASE64URL_SEGMENT.test(payloadSegment) ||
        !BASE64URL_SEGMENT.test(signatureSegment)
    ) {
        return malformed()
    }

    let parsed: unknown
    try {
        parsed = JSON.parse(
            Buffer.from(payloadSegment, 'base64url').toString('utf8')
        )
    } catch {
        return malformed()
    }

    const payload = setupSignedJoinCodePayloadSchema.safeParse(parsed)
    if (!payload.success) return malformed()
    if (payload.data.v !== 1 || payload.data.kind !== 'deployer.join') {
        return malformed()
    }

    let signatureValid = false
    try {
        const publicKey = createPublicKey({
            key: payload.data.publicKeyJwk as never,
            format: 'jwk',
        })
        signatureValid = verify(
            null,
            Buffer.from(
                `${SIGNED_JOIN_CODE_VERSION}.${payloadSegment}`,
                'utf8'
            ),
            publicKey,
            Buffer.from(signatureSegment, 'base64url')
        )
    } catch {
        signatureValid = false
    }
    if (!signatureValid) {
        return { ok: false, reasonCode: 'join_code_signature_invalid' }
    }

    const expiresAt = Date.parse(payload.data.expiresAt)
    if (Number.isNaN(expiresAt)) return malformed()
    const now = options.now ?? new Date()
    if (expiresAt <= now.getTime()) {
        return { ok: false, reasonCode: 'join_code_expired' }
    }

    return { ok: true, payload: payload.data }
}

/** The wizard-facing preview: never throws, never mutates, never calls the door. */
export function previewSignedJoinCode(
    code: string,
    options: SignedJoinCodeOptions = {}
): SetupJoinCodePreview {
    const decoded = decodeSignedJoinCode(code, options)
    if (!decoded.ok) {
        return {
            valid: false,
            reasonCode: decoded.reasonCode,
            preview: null,
        }
    }
    const payload = decoded.payload
    return {
        valid: true,
        reasonCode: null,
        preview: {
            clusterId: payload.clusterId,
            clusterName: payload.clusterName,
            specRevision: payload.specRevision,
            founderAddrs: [...payload.founderAddrs],
            roleCap: payload.roleCap,
            expiresAt: payload.expiresAt,
            databaseMode: payload.databaseMode,
            dashboardEnabled: payload.dashboardEnabled,
        },
    }
}
