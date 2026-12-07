import z from 'zod/v4'

/**
 * The outer, relay-visible envelope. The relay validates these fields and
 * routes by `sessionId`; it never decrypts `ciphertext` or sees the inner
 * `setupSessionContract` procedure name.
 */
export const setupEnvelopeKindSchema = z.enum([
    'session.describe',
    'session.hello',
    'session.code',
    'session.paired',
    'session.command',
    'session.event',
    'session.snapshot',
    'session.state',
    'session.complete',
    'session.revoke',
])

export const sealedEnvelopeSchema = z.object({
    sessionId: z.string().min(1),
    kind: setupEnvelopeKindSchema,
    sequence: z.number().int().nonnegative(),
    expiresAt: z.number().int().positive(),
    nonce: z.string().min(1),
    ciphertext: z.string().min(1),
})
export type SealedEnvelope = z.output<typeof sealedEnvelopeSchema>

/** The cryptographic algorithms accepted for sealed form fields. */
export const sealedSecretAlgorithmSchema = z.enum([
    'cli-prompt',
    'x25519-hkdf-sha256-aes-256-gcm',
])
export type SealedSecretAlgorithm = z.output<typeof sealedSecretAlgorithmSchema>

/**
 * A secret that is either prompted on the CLI terminal or sealed to the CLI's
 * ephemeral X25519 key. The relay never sees plaintext.
 */
export const sealedSecretSchema = z.discriminatedUnion('algorithm', [
    z.object({
        algorithm: z.literal('cli-prompt'),
        field: z.string().min(1),
    }),
    z.object({
        algorithm: z.literal('x25519-hkdf-sha256-aes-256-gcm'),
        field: z.string().min(1),
        version: z.literal(1),
        keyId: z.string().min(1),
        ephemeralPublicKey: z.string().min(1),
        nonce: z.string().min(1),
        ciphertext: z.string().min(1),
        aad: z.string().min(1),
    }),
])
export type SealedSecret = z.output<typeof sealedSecretSchema>
