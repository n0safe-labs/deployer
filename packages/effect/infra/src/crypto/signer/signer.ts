import { Context, Effect, Layer, Redacted } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { SignatureInvalid, type UnknownKeyId } from '../errors'
import { KeyRing, type KeyHandle, type KeyPurpose } from '../key-ring'
import { b64, unb64 } from '../secret-box'

/**
 * A signed, self-describing token: `<kid>.<base64url payload>.<base64url HMAC>`.
 *
 * The key id travels with the token, so a verifier picks the key by id instead of trying every
 * generation, and a retired generation fails with `UnknownKeyId` rather than a generic mismatch.
 * The MAC covers the kid too, so swapping it for another accepted key cannot validate.
 */
export type SignerShape = {
    /** Signs `payload` with the current generation for `purpose`. */
    readonly sign: (
        payload: string | Redacted.Redacted,
        purpose: KeyPurpose
    ) => Effect.Effect<string>
    readonly verify: (
        token: string,
        purpose: KeyPurpose
    ) => Effect.Effect<Redacted.Redacted, SignatureInvalid | UnknownKeyId>
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

const macInput = (kid: string, payload: string): Uint8Array<ArrayBuffer> =>
    encoder.encode(`${kid}.${payload}`)

const reject = (kid: string, reason: string) =>
    Effect.fail(new SignatureInvalid({ kid, reason }))

/**
 * HMAC-SHA256 signing with the key ring's key ids and generations (SEC-019).
 *
 * One derivation, one place: the signing key comes from the same HKDF root and `kid` as the
 * encryption key, only under a different info suffix, so rotating a generation rotates both.
 * Comparison happens inside WebCrypto (`subtle.verify`), the constant-time point; nothing
 * compares a MAC byte by byte here.
 */
export class Signer extends Context.Service<Signer, SignerShape>()(
    'infra/Signer'
) {
    static readonly layer: Layer.Layer<Signer, never, KeyRing> = Layer.effect(
        Signer,
        Effect.gen(function* () {
            const ring = yield* KeyRing

            const sign: SignerShape['sign'] = (payload, purpose) =>
                Effect.gen(function* () {
                    const key: KeyHandle = yield* ring
                        .current(purpose)
                        .pipe(Effect.orDie) // a ring without a current key is a boot-time defect (KeyRing.layer)
                    const body = b64(
                        encoder.encode(
                            typeof payload === 'string'
                                ? payload
                                : Redacted.value(payload)
                        )
                    )
                    const signature = yield* fromAbortable(
                        () =>
                            crypto.subtle.sign(
                                'HMAC',
                                key.signingKey,
                                macInput(key.kid, body)
                            ),
                        () =>
                            new SignatureInvalid({
                                kid: key.kid,
                                reason: 'sign failed',
                            })
                        // A derived, valid HMAC key cannot fail to sign: a failure here is a defect, not a caller error.
                    ).pipe(Effect.orDie)
                    return `${key.kid}.${body}.${b64(new Uint8Array(signature))}`
                })

            const verify: SignerShape['verify'] = (token, purpose) =>
                Effect.gen(function* () {
                    const parts = token.split('.')
                    const kid = parts[0] ?? ''
                    if (parts.length !== 3)
                        return yield* reject(kid, 'malformed token')
                    const [, body, signature] = parts as [
                        string,
                        string,
                        string,
                    ]
                    const signatureBytes = unb64(signature)
                    if (signatureBytes === undefined || body === '') {
                        return yield* reject(kid, 'malformed token')
                    }
                    const key = yield* ring.byId(kid)
                    // A key id names its purpose, so a claim key can never verify an ingress token.
                    if (key.purpose !== purpose) {
                        return yield* reject(kid, `key is not a ${purpose} key`)
                    }
                    const valid = yield* fromAbortable(
                        () =>
                            crypto.subtle.verify(
                                'HMAC',
                                key.signingKey,
                                signatureBytes,
                                macInput(kid, body)
                            ),
                        () =>
                            new SignatureInvalid({
                                kid,
                                reason: 'verify failed',
                            })
                    )
                    if (!valid) return yield* reject(kid, 'bad signature')
                    const payload = unb64(body)
                    if (payload === undefined) {
                        return yield* reject(kid, 'malformed payload')
                    }
                    return yield* Effect.try({
                        try: () => Redacted.make(decoder.decode(payload)),
                        catch: () =>
                            new SignatureInvalid({
                                kid,
                                reason: 'payload is not UTF-8',
                            }),
                    })
                })

            return Signer.of({ sign, verify })
        })
    )

    /** Test layer: a fixed, valid ring so specs never read the environment. */
    static readonly test = (
        generations?: Parameters<typeof KeyRing.test>[0]
    ): Layer.Layer<Signer> =>
        Signer.layer.pipe(Layer.provide(KeyRing.test(generations)))
}
