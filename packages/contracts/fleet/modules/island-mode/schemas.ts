import z from 'zod/v4'

/**
 * I07 F4 — partition-tolerant island mode and last-good ingress config.
 *
 * State is evidence-based: `unknown` is the absence of a readable roster, never
 * a synonym for healthy. Last-good ingress status carries explicit presence and
 * freshness; missing or corrupt cache entries are `unknown` freshness and are
 * never presented as fresh. No secret or raw credential belongs in the cached
 * ingress document.
 */

export const ISLAND_MODE_SCHEMA_VERSION = 1 as const
export const ISLAND_MODE_DEFAULT_LANE = 'default' as const
export const ISLAND_LAST_GOOD_MAX_CONTENT_BYTES = 262_144
export const ISLAND_MODE_REASON_MAX = 1000
export const ISLAND_MODE_MANUAL_PATH_MAX = 1000
export const ISLAND_MODE_REFUSED_CODE = 'ISLAND_MODE_REFUSED' as const
export const ISLAND_MODE_REFUSED_STATUS = 424

export const ISLAND_MODE_QUORUM_DEPENDENCY = 'swarm-quorum' as const
export const ISLAND_MODE_ROSTER_DEPENDENCY = 'swarm-roster' as const
export const ISLAND_LAST_GOOD_DEPENDENCY = 'last-good-ingress' as const

export const ISLAND_MODE_MANUAL_PATH =
    'Wait for the swarm roster to report reachable peers and quorum, then retry the Swarm mutation; while partitioned use local read-only diagnostics.' as const

export const ISLAND_LAST_GOOD_MANUAL_PATH =
    'Restore the last-good ingress configuration from the fleet snapshot or the platform ingress snapshots, re-publish ingress, then retry.' as const

export const ISLAND_SWARM_MUTATIONS = [
    'join',
    'leave',
    'promote',
    'demote',
    'label',
    'remove',
    'service_scale',
    'service_update',
    'config_apply',
    'evacuate',
] as const
export type IslandSwarmMutation = (typeof ISLAND_SWARM_MUTATIONS)[number]

export const ISLAND_QUORUM_SENSITIVE_MUTATIONS = [
    'join',
    'leave',
    'promote',
    'demote',
    'remove',
    'config_apply',
    'evacuate',
] as const
export type IslandQuorumSensitiveMutation =
    (typeof ISLAND_QUORUM_SENSITIVE_MUTATIONS)[number]

export const ISLAND_DEGRADED_ALLOWED_MUTATIONS = [
    'label',
    'service_scale',
    'service_update',
] as const
export type IslandDegradedAllowedMutation =
    (typeof ISLAND_DEGRADED_ALLOWED_MUTATIONS)[number]

export const islandStateSchema = z.enum([
    'connected',
    'degraded',
    'islanded',
    'unknown',
])
export type IslandState = z.output<typeof islandStateSchema>

export const islandPersistedStateSchema = z.enum([
    'connected',
    'degraded',
    'islanded',
])
export type IslandPersistedState = z.output<typeof islandPersistedStateSchema>

export const islandPartitionClassSchema = z.enum([
    'none',
    'partial',
    'quorum_lost',
    'isolated',
    'unknown',
])
export type IslandPartitionClass = z.output<typeof islandPartitionClassSchema>

export const swarmMutationSchema = z.enum(ISLAND_SWARM_MUTATIONS)
export type SwarmMutation = z.output<typeof swarmMutationSchema>

export const islandLastGoodIngressFreshnessSchema = z.enum([
    'fresh',
    'stale',
    'expired',
    'unknown',
])
export type IslandLastGoodIngressFreshness = z.output<
    typeof islandLastGoodIngressFreshnessSchema
>

export const islandLastGoodIngressPresenceSchema = z.enum([
    'present',
    'absent',
    'corrupt',
])
export type IslandLastGoodIngressPresence = z.output<
    typeof islandLastGoodIngressPresenceSchema
>

const hashSchema = z.string().regex(/^[0-9a-f]{64}$/)
const laneSchema = z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-z0-9][a-z0-9._-]*$/)
const nodeIdSchema = z.string().trim().min(1).max(200)
const reasonSchema = z.string().trim().min(1).max(ISLAND_MODE_REASON_MAX)
const nonNegativeIntSchema = z.number().int().nonnegative()
const maxSafeInt = Number.MAX_SAFE_INTEGER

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

const lastGoodStringContentSchema = z
    .string()
    .refine((value) => value.trim().length > 0, {
        message: 'Ingress configuration must not be blank.',
    })
    .refine(
        (value) =>
            Buffer.byteLength(value, 'utf8') <=
            ISLAND_LAST_GOOD_MAX_CONTENT_BYTES,
        {
            message: 'Ingress configuration exceeds the 256 KiB limit.',
        }
    )

const lastGoodObjectContentSchema = z
    .record(z.string(), z.unknown())
    .refine((value) => Object.keys(value).length > 0, {
        message: 'Ingress configuration must not be empty.',
    })

export const islandLastGoodIngressContentSchema = z
    .union([lastGoodStringContentSchema, lastGoodObjectContentSchema])
    .refine((value) => !hasSensitiveKey(value), {
        message:
            'Ingress configuration must not contain raw credentials or secrets.',
    })
    .refine((value) => {
        const bytes = serializedBytes(value)
        return bytes !== null && bytes <= ISLAND_LAST_GOOD_MAX_CONTENT_BYTES
    }, 'Ingress configuration must be serializable and below 256 KiB.')
export type IslandLastGoodIngressContent = z.output<
    typeof islandLastGoodIngressContentSchema
>

export const islandLastGoodIngressStatusSchema = z
    .strictObject({
        lane: laneSchema,
        presence: islandLastGoodIngressPresenceSchema,
        freshness: islandLastGoodIngressFreshnessSchema,
        savedAt: nonNegativeIntSchema.nullable(),
        contentHash: hashSchema.nullable(),
        source: z.string().trim().min(1).max(120).nullable(),
        generation: nonNegativeIntSchema.nullable(),
        reason: reasonSchema.nullable(),
    })
    .superRefine((value, context) => {
        if (value.presence === 'present') {
            if (value.savedAt === null) {
                context.addIssue({
                    code: 'custom',
                    path: ['savedAt'],
                    message: 'present last-good ingress requires savedAt',
                })
            }
            if (value.contentHash === null) {
                context.addIssue({
                    code: 'custom',
                    path: ['contentHash'],
                    message: 'present last-good ingress requires contentHash',
                })
            }
            return
        }
        if (value.freshness !== 'unknown') {
            context.addIssue({
                code: 'custom',
                path: ['freshness'],
                message: 'absent or corrupt last-good ingress must be unknown',
            })
        }
        if (value.savedAt !== null || value.contentHash !== null) {
            context.addIssue({
                code: 'custom',
                path: ['presence'],
                message:
                    'absent or corrupt last-good ingress must not carry cached metadata',
            })
        }
    })
export type IslandLastGoodIngressStatus = z.output<
    typeof islandLastGoodIngressStatusSchema
>

export const islandLastGoodIngressDocumentSchema = z.strictObject({
    lane: laneSchema,
    schemaVersion: z.number().int().min(1).max(100),
    content: islandLastGoodIngressContentSchema,
    contentHash: hashSchema,
    savedAt: z.number().int().nonnegative().max(maxSafeInt),
    source: z.string().trim().min(1).max(120),
    generation: z.number().int().nonnegative().max(maxSafeInt),
})
export type IslandLastGoodIngressDocument = z.output<
    typeof islandLastGoodIngressDocumentSchema
>

export const islandLastGoodIngressCacheInputSchema = z.strictObject({
    lane: laneSchema.optional(),
    schemaVersion: z.number().int().min(1).max(100).optional(),
    content: islandLastGoodIngressContentSchema,
    contentHash: hashSchema.optional(),
    savedAt: z.number().int().nonnegative().max(maxSafeInt).optional(),
    source: z.string().trim().min(1).max(120).optional(),
    generation: z.number().int().nonnegative().max(maxSafeInt).optional(),
})
export type IslandLastGoodIngressCacheInput = z.output<
    typeof islandLastGoodIngressCacheInputSchema
>

export const islandLastGoodIngressReadSchema = z
    .strictObject({
        status: islandLastGoodIngressStatusSchema,
        document: islandLastGoodIngressDocumentSchema,
        freshness: islandLastGoodIngressFreshnessSchema,
    })
    .superRefine((value, context) => {
        if (value.status.presence !== 'present') {
            context.addIssue({
                code: 'custom',
                path: ['status', 'presence'],
                message: 'a readable last-good ingress must be present',
            })
            return
        }
        if (value.freshness !== value.status.freshness) {
            context.addIssue({
                code: 'custom',
                path: ['freshness'],
                message: 'freshness must match the status freshness',
            })
        }
        if (
            value.document.lane !== value.status.lane ||
            value.document.contentHash !== value.status.contentHash ||
            value.document.savedAt !== value.status.savedAt
        ) {
            context.addIssue({
                code: 'custom',
                path: ['document'],
                message: 'document metadata must match the status entry',
            })
        }
    })
export type IslandLastGoodIngressRead = z.output<
    typeof islandLastGoodIngressReadSchema
>

export const islandModeTransitionSchema = z.strictObject({
    id: z.uuid(),
    organizationId: z.string().trim().min(1).max(64),
    nodeId: nodeIdSchema,
    state: islandPersistedStateSchema,
    previousState: islandPersistedStateSchema.nullable(),
    rosterPeerCount: nonNegativeIntSchema,
    reachablePeerCount: nonNegativeIntSchema,
    quorumRequired: nonNegativeIntSchema.nullable(),
    reason: reasonSchema,
    details: z.record(z.string(), z.unknown()),
    observedAt: z.iso.datetime(),
    createdAt: z.iso.datetime(),
})
export type IslandModeTransition = z.output<typeof islandModeTransitionSchema>

export const islandSwarmMutationRefusalSchema = z.strictObject({
    code: z.literal(ISLAND_MODE_REFUSED_CODE),
    mutation: swarmMutationSchema,
    state: islandStateSchema,
    dependency: z.string().trim().min(1).max(200),
    reason: reasonSchema,
    manualPath: z.string().trim().min(1).max(ISLAND_MODE_MANUAL_PATH_MAX),
})
export type IslandSwarmMutationRefusal = z.output<
    typeof islandSwarmMutationRefusalSchema
>

export const islandSwarmMutationGuardResultSchema = z.union([
    z.strictObject({ allowed: z.literal(true) }),
    z.strictObject({
        allowed: z.literal(false),
        refusal: islandSwarmMutationRefusalSchema,
    }),
])
export type IslandSwarmMutationGuardResult = z.output<
    typeof islandSwarmMutationGuardResultSchema
>

export const islandModeRefusalSummarySchema = z.strictObject({
    code: z.literal(ISLAND_MODE_REFUSED_CODE),
    dependency: z.string().trim().min(1).max(200),
    reason: reasonSchema,
    manualPath: z.string().trim().min(1).max(ISLAND_MODE_MANUAL_PATH_MAX),
    blockedMutationCount: nonNegativeIntSchema,
})
export type IslandModeRefusalSummary = z.output<
    typeof islandModeRefusalSummarySchema
>

export const islandModeStatusViewSchema = z
    .strictObject({
        nodeId: nodeIdSchema,
        state: islandStateSchema,
        partition: islandPartitionClassSchema,
        rosterPeerCount: nonNegativeIntSchema.max(512),
        reachablePeerCount: nonNegativeIntSchema.max(512),
        quorumRequired: nonNegativeIntSchema.max(512).nullable(),
        stalePeers: z.array(z.string().trim().min(1).max(200)).max(512),
        reason: reasonSchema,
        observedAt: z.iso.datetime(),
        blockedMutations: z
            .array(swarmMutationSchema)
            .max(ISLAND_SWARM_MUTATIONS.length),
        refusalSummary: islandModeRefusalSummarySchema.nullable(),
        lastGoodIngress: islandLastGoodIngressStatusSchema,
        latestTransition: islandModeTransitionSchema.nullable(),
    })
    .superRefine((value, context) => {
        if (value.reachablePeerCount > value.rosterPeerCount) {
            context.addIssue({
                code: 'custom',
                path: ['reachablePeerCount'],
                message: 'reachable peers cannot exceed the roster size',
            })
        }
        if (value.state === 'unknown') {
            if (value.reachablePeerCount !== 0) {
                context.addIssue({
                    code: 'custom',
                    path: ['state'],
                    message: 'unknown state cannot report reachable peers',
                })
            }
        } else if (value.rosterPeerCount === 0) {
            context.addIssue({
                code: 'custom',
                path: ['rosterPeerCount'],
                message: 'known state requires a non-empty roster',
            })
        }
        if (
            value.state === 'connected' &&
            (value.reachablePeerCount !== value.rosterPeerCount ||
                value.stalePeers.length > 0)
        ) {
            context.addIssue({
                code: 'custom',
                path: ['state'],
                message:
                    'connected requires every roster peer to be reachable and fresh',
            })
        }
        if (
            value.state === 'degraded' &&
            value.reachablePeerCount === value.rosterPeerCount &&
            value.stalePeers.length === 0
        ) {
            context.addIssue({
                code: 'custom',
                path: ['state'],
                message: 'degraded requires at least one missing or stale peer',
            })
        }
        if (
            value.state === 'islanded' &&
            value.reachablePeerCount === value.rosterPeerCount &&
            value.rosterPeerCount > 0 &&
            (value.quorumRequired === null ||
                value.quorumRequired <= value.rosterPeerCount)
        ) {
            context.addIssue({
                code: 'custom',
                path: ['state'],
                message: 'islanded cannot have every roster peer reachable',
            })
        }
    })
export type IslandModeStatusView = z.output<typeof islandModeStatusViewSchema>

export const islandModeNodeParamsSchema = z.strictObject({
    nodeId: nodeIdSchema,
})
export type IslandModeNodeParams = z.output<typeof islandModeNodeParamsSchema>

export const islandModeSwarmGuardInputSchema = z.strictObject({
    mutation: swarmMutationSchema,
})
export type IslandModeSwarmGuardInput = z.output<
    typeof islandModeSwarmGuardInputSchema
>

export const islandLastGoodIngressQuerySchema = z.strictObject({
    lane: laneSchema.optional(),
})
export type IslandLastGoodIngressQuery = z.output<
    typeof islandLastGoodIngressQuerySchema
>
