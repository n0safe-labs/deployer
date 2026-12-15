import z from 'zod/v4'

import { VECTOR_CATEGORIES } from './constants'

const repeatBodySchema = z
    .object({
        repeat: z
            .object({
                char: z.string().min(1),
                bytes: z.number().int().positive(),
            })
            .strict()
            .refine(
                (value) => {
                    const width = Buffer.byteLength(value.char, 'utf8')
                    return width > 0 && value.bytes % width === 0
                },
                {
                    message:
                        'repeat.bytes must be divisible by the UTF-8 byte length of repeat.char',
                }
            ),
    })
    .strict()

const requestSchema = z
    .object({
        method: z
            .string()
            .regex(
                /^[A-Z]+$/,
                'request.method must be an uppercase HTTP method'
            ),
        path: z
            .string()
            .regex(
                /^\/api\/v1\/[^\s]*$/,
                'request.path must start with /api/v1/'
            ),
        headers: z.record(
            z
                .string()
                .regex(
                    /^[a-z0-9-]+$/,
                    'request header names must be lower-case'
                ),
            z.string()
        ),
        body: z.union([z.null(), z.string(), repeatBodySchema]).optional(),
        socket: z.enum(['live', 'missing', 'refused', 'half-close']).optional(),
    })
    .strict()

const sseFrameExpectSchema = z
    .object({
        event: z.string(),
        id: z.string().optional(),
        data: z.unknown().optional(),
    })
    .strict()

const sseExpectSchema = z
    .object({
        frames: z.array(sseFrameExpectSchema),
        minComments: z.number().int().nonnegative().optional(),
    })
    .strict()

const expectSchema = z
    .object({
        // `0` is the explicit sentinel for a transport-level failure (no HTTP
        // response); 1xx-5xx are HTTP statuses.
        status: z
            .union([z.literal(0), z.number().int().min(100).max(599)])
            .optional(),
        headers: z
            .record(
                z
                    .string()
                    .regex(
                        /^[a-z0-9-]+$/,
                        'expect header names must be lower-case'
                    ),
                z.string()
            )
            .optional(),
        json: z.unknown().optional(),
        bodyContains: z.string().optional(),
        errorCode: z.string().min(1).optional(),
        sse: sseExpectSchema.optional(),
    })
    .strict()
    .refine(
        (value) =>
            value.status !== undefined ||
            value.headers !== undefined ||
            value.json !== undefined ||
            value.bodyContains !== undefined ||
            value.errorCode !== undefined ||
            value.sse !== undefined,
        { message: 'expect must assert at least one field' }
    )

export const vectorRequirementSchema = z.enum([
    'live-socket',
    'fake-agent',
    'none',
])

export const vectorSchema = z
    .object({
        name: z.string().min(1),
        category: z.enum(VECTOR_CATEGORIES),
        request: requestSchema,
        expect: expectSchema,
        requires: vectorRequirementSchema.optional(),
    })
    .strict()

export type VectorRepeatBody = z.infer<typeof repeatBodySchema>
export type VectorRequest = z.infer<typeof requestSchema>
export type VectorExpect = z.infer<typeof expectSchema>
export type VectorSseFrameExpect = z.infer<typeof sseFrameExpectSchema>
export type VectorSseExpect = z.infer<typeof sseExpectSchema>
export type VectorRequirement = z.infer<typeof vectorRequirementSchema>
export type VectorDocument = z.infer<typeof vectorSchema>

export type VectorValidationIssue = {
    readonly code: 'invalid-vector-schema'
    readonly message: string
    readonly path: string
}

export type VectorValidationResult =
    | { readonly ok: true; readonly vector: VectorDocument }
    | { readonly ok: false; readonly issues: readonly VectorValidationIssue[] }

/** Validate one parsed vector object with strict field/category checks. */
export function validateVector(value: unknown): VectorValidationResult {
    const result = vectorSchema.safeParse(value)
    if (result.success) return { ok: true, vector: result.data }
    return {
        ok: false,
        issues: result.error.issues.map((issue) => ({
            code: 'invalid-vector-schema' as const,
            message: issue.message,
            path: issue.path.map(String).join('.') || '(root)',
        })),
    }
}
