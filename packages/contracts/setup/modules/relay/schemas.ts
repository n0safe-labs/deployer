import z from 'zod/v4'

import { sealedEnvelopeSchema } from '../security'

export const relaySessionStateSchema = z.enum([
    'created',
    'cli_connected',
    'claim_offered',
    'paired',
    'active',
    'implementing',
    'completed',
    'revoked',
    'expired',
])

export const relayDescribeInputSchema = z.object({
    sessionId: z.string().min(1),
})

export const relayDescribeOutputSchema = z.object({
    sessionId: z.string(),
    uiVersion: z.string(),
    protocolVersion: z.number().int().positive(),
    deploymentVersion: z.string(),
    cliPublicKey: z.string(),
    cliNonce: z.string(),
    keyMac: z.string(),
    expiresAt: z.number().int().positive(),
})

export const relayHelloInputSchema = z.object({
    sessionId: z.string().min(1),
    browserPublicKey: z.string().min(1),
    browserNonce: z.string().min(1),
    claimProof: z.string().min(1),
})

/**
 * The complete pairing-code fallback payload.
 *
 * A browser that has the short code (but not the claim fragment) still proves
 * possession of the code and binds the proof to its ephemeral E2E key and
 * nonce. The CLI verifies the code, recomputes the proof, derives the session
 * key and publishes the same sealed `paired` event as `pairing.hello`.
 */
export const relayCodeInputSchema = z.object({
    sessionId: z.string().min(1),
    code: z.string().min(1),
    browserPublicKey: z.string().min(1),
    browserNonce: z.string().min(1),
    proof: z.string().min(1),
})

export const relayAcceptedSchema = z.object({ accepted: z.boolean() })

export const relayStatusOutputSchema = z.object({
    sessionId: z.string(),
    state: relaySessionStateSchema,
    expiresAt: z.number().int().positive(),
})

export const relayCommandInputSchema = sealedEnvelopeSchema
export const relayEventSchema = sealedEnvelopeSchema

export const relayCreateSessionInputSchema = z.object({
    sessionId: z.string().min(1),
    uiVersion: z.string().min(1),
    protocolVersion: z.number().int().positive(),
    deploymentVersion: z.string().min(1),
    mode: z.enum(['first-run', 'configure']),
    idempotencyKey: z.uuid(),
    claimCommitment: z.string().optional(),
    cliPublicKey: z.string().min(1),
    cliNonce: z.string().min(1),
    keyMac: z.string().min(1),
    expiresAt: z.number().int().positive(),
})

export const relayCreateSessionOutputSchema = z.object({
    sessionId: z.string(),
    browserUrl: z.url(),
    tunnelUrl: z.url(),
    tunnelCredential: z.string().min(32),
    expiresAt: z.number().int().positive(),
})

export const relayRevokeInputSchema = z.object({
    sessionId: z.string().min(1),
})
