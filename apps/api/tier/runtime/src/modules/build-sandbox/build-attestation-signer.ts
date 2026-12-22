import { Effect } from 'effect'

import { BuildAttestationInvalid } from './build-sandbox.errors'
import {
    signBuildAttestation,
    verifyBuildAttestation,
    type BuildAttestationExpected,
    type BuildAttestationStatement,
    type BuildAttestationVerificationInput,
    type SignedBuildAttestation,
} from './build-sandbox.rules'

import type { BuildAttestationSignerShape } from './build-sandbox.ports'

export type Ed25519BuildAttestationSignerOptions = {
    readonly signerKeyId: string
    readonly privateKeyPem: string
    readonly publicKeyPem?: string
}

function attestationFailure(cause: unknown): BuildAttestationInvalid {
    if (cause instanceof BuildAttestationInvalid) return cause
    return new BuildAttestationInvalid({
        code: 'attestation_signer_failed',
        reason:
            cause instanceof Error && cause.message.length > 0
                ? cause.message.slice(0, 500)
                : 'The Ed25519 attestation signer failed',
    })
}

/** Real Ed25519 signer/verifier over the canonical build attestation statement. */
export class Ed25519BuildAttestationSigner implements BuildAttestationSignerShape {
    constructor(
        private readonly options: Ed25519BuildAttestationSignerOptions
    ) {}

    sign(
        statement: BuildAttestationStatement
    ): Effect.Effect<SignedBuildAttestation, BuildAttestationInvalid> {
        const options = this.options
        return Effect.try({
            try: () =>
                signBuildAttestation(statement, {
                    signerKeyId: options.signerKeyId,
                    privateKeyPem: options.privateKeyPem,
                    ...(options.publicKeyPem === undefined
                        ? {}
                        : { publicKeyPem: options.publicKeyPem }),
                }),
            catch: attestationFailure,
        })
    }

    verify(
        input: BuildAttestationVerificationInput,
        expected?: BuildAttestationExpected
    ): Effect.Effect<BuildAttestationStatement, BuildAttestationInvalid> {
        return Effect.try({
            try: () => verifyBuildAttestation(input, expected),
            catch: attestationFailure,
        })
    }
}
