import z from 'zod/v4'

/**
 * Payloads sealed inside the outer `SealedEnvelope`.
 *
 * The relay never sees these; the CLI opens a request, dispatches it to the
 * orchestrator's `setupSessionContract`, and seals the response/events back.
 */
export const innerRequestSchema = z.object({
    type: z.literal('request'),
    requestId: z.string().min(1),
    /** Logical inner procedure, e.g. `session.snapshot`. */
    procedure: z.string().min(1),
    input: z.unknown(),
})
export type InnerRequest = z.output<typeof innerRequestSchema>

export const innerResponseSchema = z.object({
    type: z.literal('response'),
    requestId: z.string().min(1),
    ok: z.boolean(),
    output: z.unknown().optional(),
    error: z
        .object({
            code: z.string(),
            message: z.string(),
        })
        .optional(),
})
export type InnerResponse = z.output<typeof innerResponseSchema>

export const innerEventSchema = z.object({
    type: z.literal('event'),
    event: z.unknown(),
})
export type InnerEvent = z.output<typeof innerEventSchema>

export const innerPairedSchema = z.object({
    type: z.literal('paired'),
    sessionId: z.string(),
})
export type InnerPaired = z.output<typeof innerPairedSchema>

export const innerPayloadSchema = z.union([
    innerRequestSchema,
    innerResponseSchema,
    innerEventSchema,
    innerPairedSchema,
])
export type InnerPayload = z.output<typeof innerPayloadSchema>
