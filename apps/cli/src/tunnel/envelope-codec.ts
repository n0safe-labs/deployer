/**
 * The CLI-side view of the setup E2E envelope.
 *
 * This is deliberately a thin wrapper: the algorithms and the inner payload
 * schemas live in `@deployer/setup-e2e`, which the browser artifact also
 * imports. The CLI must not grow a second crypto or wire implementation.
 */
import { timingSafeEqual } from 'node:crypto'

import type { SealedEnvelope } from '@deployer/setup-contracts'
import {
    claimProofInput,
    codeProofInput,
    deriveSessionKey,
    envelopeAad,
    fingerprint,
    generateX25519KeyPair,
    hmacSha256Base64Url,
    innerPayloadSchema,
    keyMacInput,
    normalizePairingCode,
    openJson,
    sealJson,
    type InnerPayload,
    type X25519KeyPair,
} from '@deployer/setup-e2e'

export {
    claimProofInput,
    codeProofInput,
    deriveSessionKey,
    envelopeAad,
    fingerprint,
    generateX25519KeyPair,
    hmacSha256Base64Url,
    keyMacInput,
    normalizePairingCode,
    openJson,
    sealJson,
}
export type { InnerPayload, X25519KeyPair }

/** The outer fields the AEAD binds; the payload never sees them as mutable. */
export type EnvelopeMeta = Pick<
    SealedEnvelope,
    'sessionId' | 'kind' | 'sequence' | 'expiresAt'
>

export function aadFor(meta: EnvelopeMeta): string {
    return envelopeAad(meta)
}

/**
 * Open one sealed inner payload under the session key.
 *
 * The AAD is reconstructed from the outer envelope, so a relay that changes
 * `sessionId`, `kind`, `sequence` or `expiresAt` only produces an AEAD failure.
 */
export async function openEnvelope(
    key: CryptoKey,
    envelope: SealedEnvelope
): Promise<InnerPayload> {
    const payload = await openJson(key, envelope, aadFor(envelope))
    return innerPayloadSchema.parse(payload)
}

/**
 * Seal one inner payload with the metadata the receiver will authenticate.
 * The returned envelope is the only shape that crosses the relay.
 */
export async function sealEnvelope(
    key: CryptoKey,
    meta: EnvelopeMeta,
    payload: InnerPayload
): Promise<SealedEnvelope> {
    const sealed = await sealJson(key, payload, aadFor(meta))
    return {
        sessionId: meta.sessionId,
        kind: meta.kind,
        sequence: meta.sequence,
        expiresAt: meta.expiresAt,
        nonce: sealed.nonce,
        ciphertext: sealed.ciphertext,
    }
}

/** Constant-time comparison for base64url HMAC strings. */
export function constantTimeEqual(left: string, right: string): boolean {
    const a = Buffer.from(left)
    const b = Buffer.from(right)
    if (a.length !== b.length) return false
    return timingSafeEqual(a, b)
}

/** Envelope expiry with the documented 60 s clock-skew allowance. */
export function isEnvelopeExpired(
    envelope: Pick<SealedEnvelope, 'expiresAt'>,
    now = Date.now(),
    skewMs = 60_000
): boolean {
    return envelope.expiresAt < now - skewMs
}
