import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Node-agent local last-good ingress cache (I07 F4).
 *
 * The cache is a node-local durable copy of the last valid ingress config so a
 * partitioned node can keep serving its last-known routes. This contract
 * exposes only the validated ingress document and its metadata: no secret, raw
 * credential, certificate private key or auth header is accepted or returned.
 */

export const LAST_GOOD_INGRESS_SCHEMA_VERSION = 1 as const
export const LAST_GOOD_INGRESS_DEFAULT_LANE = 'default' as const
export const LAST_GOOD_INGRESS_MAX_CONTENT_BYTES = 262_144
export const LAST_GOOD_INGRESS_REASON_MAX = 1000

const SENSITIVE_CONTENT_KEY =
    /(password|passwd|secret|token|private[-_]?key|api[-_]?key|credential|authorization|cookie)/i

function hasSensitiveKey(value: unknown, depth = 0): boolean {
    if (depth > 32) return true
    if (Array.isArray(value)) {
        return value.some((entry) => hasSensitiveKey(entry, depth + 1))
    }
    if (value !== null && typeof value === 'object') {
        for (const [key, entry] of Object.entries(
            value as Record<string, unknown>
        )) {
            if (SENSITIVE_CONTENT_KEY.test(key)) return true
            if (hasSensitiveKey(entry, depth + 1)) return true
        }
    }
    return false
}

function serializedBytes(value: unknown): number | null {
    try {
        const text: unknown =
            typeof value === 'string' ? value : JSON.stringify(value)
        return typeof text === 'string'
            ? Buffer.byteLength(text, 'utf8')
            : null
    } catch {
        return null
    }
}

export const lastGoodIngressLaneSchema = z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-z0-9][a-z0-9._-]*$/)
export type LastGoodIngressLane = z.output<typeof lastGoodIngressLaneSchema>

const contentStringSchema = z
    .string()
    .refine((value) => value.trim().length > 0, {
        message: 'Last-good ingress content must not be blank.',
    })
    .refine(
        (value) =>
            Buffer.byteLength(value, 'utf8') <=
            LAST_GOOD_INGRESS_MAX_CONTENT_BYTES,
        { message: 'Last-good ingress content exceeds 256 KiB.' }
    )

const contentObjectSchema = z
    .record(z.string(), z.unknown())
    .refine((value) => Object.keys(value).length > 0, {
        message: 'Last-good ingress content must not be empty.',
    })

export const lastGoodIngressContentSchema = z
    .union([contentStringSchema, contentObjectSchema])
    .refine((value) => !hasSensitiveKey(value), {
        message:
            'Last-good ingress content must not contain raw credentials or secrets.',
    })
    .refine((value) => {
        const bytes = serializedBytes(value)
        return bytes !== null && bytes <= LAST_GOOD_INGRESS_MAX_CONTENT_BYTES
    }, 'Last-good ingress content must be serializable and below 256 KiB.')
export type LastGoodIngressContent = z.output<
    typeof lastGoodIngressContentSchema
>

export const lastGoodIngressHashSchema = z.string().regex(/^[0-9a-f]{64}$/)
export type LastGoodIngressHash = z.output<typeof lastGoodIngressHashSchema>

export const lastGoodIngressSavedAtSchema = z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER)

export const lastGoodIngressEntrySchema = z.strictObject({
    lane: lastGoodIngressLaneSchema,
    schemaVersion: z.number().int().min(1).max(100),
    content: lastGoodIngressContentSchema,
    contentHash: lastGoodIngressHashSchema,
    savedAt: lastGoodIngressSavedAtSchema,
    source: z.string().trim().min(1).max(120),
    generation: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
})
export type LastGoodIngressEntry = z.output<typeof lastGoodIngressEntrySchema>

export const lastGoodIngressPresenceSchema = z.enum([
    'present',
    'absent',
    'corrupt',
])
export type LastGoodIngressPresence = z.output<
    typeof lastGoodIngressPresenceSchema
>

export const lastGoodIngressStatusSchema = z
    .strictObject({
        lane: lastGoodIngressLaneSchema,
        presence: lastGoodIngressPresenceSchema,
        schemaVersion: z.number().int().min(1).max(100).nullable(),
        contentHash: lastGoodIngressHashSchema.nullable(),
        savedAt: lastGoodIngressSavedAtSchema.nullable(),
        source: z.string().trim().min(1).max(120).nullable(),
        generation: z
            .number()
            .int()
            .nonnegative()
            .max(Number.MAX_SAFE_INTEGER)
            .nullable(),
        reason: z
            .string()
            .trim()
            .min(1)
            .max(LAST_GOOD_INGRESS_REASON_MAX)
            .nullable(),
    })
    .superRefine((value, context) => {
        if (value.presence === 'present') {
            if (
                value.schemaVersion === null ||
                value.contentHash === null ||
                value.savedAt === null ||
                value.source === null ||
                value.generation === null
            ) {
                context.addIssue({
                    code: 'custom',
                    path: ['presence'],
                    message:
                        'present last-good ingress requires complete metadata',
                })
            }
            if (value.reason !== null) {
                context.addIssue({
                    code: 'custom',
                    path: ['reason'],
                    message:
                        'present last-good ingress must not carry a failure reason',
                })
            }
            return
        }
        if (
            value.schemaVersion !== null ||
            value.contentHash !== null ||
            value.savedAt !== null ||
            value.source !== null ||
            value.generation !== null
        ) {
            context.addIssue({
                code: 'custom',
                path: ['presence'],
                message:
                    'absent or corrupt last-good ingress must not carry cached metadata',
            })
        }
        if (value.reason === null) {
            context.addIssue({
                code: 'custom',
                path: ['reason'],
                message:
                    'absent or corrupt last-good ingress requires a reason',
            })
        }
    })
export type LastGoodIngressStatus = z.output<typeof lastGoodIngressStatusSchema>

export const lastGoodIngressReadOutputSchema = z
    .strictObject({
        status: lastGoodIngressStatusSchema,
        entry: lastGoodIngressEntrySchema,
    })
    .superRefine((value, context) => {
        if (value.status.presence !== 'present') {
            context.addIssue({
                code: 'custom',
                path: ['status', 'presence'],
                message: 'a readable last-good entry must be present',
            })
            return
        }
        if (
            value.entry.lane !== value.status.lane ||
            value.entry.schemaVersion !== value.status.schemaVersion ||
            value.entry.contentHash !== value.status.contentHash ||
            value.entry.savedAt !== value.status.savedAt ||
            value.entry.source !== value.status.source ||
            value.entry.generation !== value.status.generation
        ) {
            context.addIssue({
                code: 'custom',
                path: ['entry'],
                message: 'entry metadata must match the status',
            })
        }
    })
export type LastGoodIngressReadOutput = z.output<
    typeof lastGoodIngressReadOutputSchema
>

export const lastGoodIngressLaneQuerySchema = z.strictObject({
    lane: lastGoodIngressLaneSchema.optional(),
})
export type LastGoodIngressLaneQuery = z.output<
    typeof lastGoodIngressLaneQuerySchema
>

const statusOps = standard.zod(
    lastGoodIngressStatusSchema,
    'lastGoodIngressStatus'
)
const readOps = standard.zod(
    lastGoodIngressReadOutputSchema,
    'lastGoodIngressRead'
)

export const lastGoodIngressStatusContract = statusOps
    .read()
    .path('/last-good-ingress/status')
    .input((b) => b.query(lastGoodIngressLaneQuerySchema))
    .output(lastGoodIngressStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const lastGoodIngressReadContract = readOps
    .read()
    .path('/last-good-ingress')
    .input((b) => b.query(lastGoodIngressLaneQuerySchema))
    .output(lastGoodIngressReadOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const lastGoodIngressContract = oc.router({
    status: lastGoodIngressStatusContract,
    read: lastGoodIngressReadContract,
})

export type LastGoodIngressContract = typeof lastGoodIngressContract
