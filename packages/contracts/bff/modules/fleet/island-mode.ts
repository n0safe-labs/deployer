import z from 'zod/v4'

import {
    ISLAND_SWARM_MUTATIONS,
    islandLastGoodIngressFreshnessSchema,
    islandLastGoodIngressPresenceSchema,
    islandStateSchema,
} from '@deployer/fleet-contracts/modules/island-mode/schemas'

/**
 * BFF screen model for fleet island mode (I07 F4).
 *
 * The BFF never renders `connected` for a missing or `unknown` status: health
 * is a pure function of the fleet status, and the model refuses internally
 * inconsistent healthy payloads. Every UI string is carried as a copy key so
 * the dashboard owns wording and translation; reasons and manual paths are
 * verbatim operator text.
 */

export const bffIslandModeToneSchema = z.enum([
    'success',
    'warning',
    'danger',
    'neutral',
])
export type BffIslandModeTone = z.output<typeof bffIslandModeToneSchema>

export const bffIslandModeCountsSchema = z.strictObject({
    rosterPeerCount: z.number().int().nonnegative().max(512),
    reachablePeerCount: z.number().int().nonnegative().max(512),
    quorumRequired: z.number().int().nonnegative().max(512).nullable(),
    stalePeerCount: z.number().int().nonnegative().max(512),
    summaryKey: z.string().trim().min(1).max(160),
})
export type BffIslandModeCounts = z.output<typeof bffIslandModeCountsSchema>

export const bffIslandModeBannerSchema = z.strictObject({
    titleKey: z.string().trim().min(1).max(160),
    reason: z.string().trim().min(1).max(1000),
    manualPath: z.string().trim().min(1).max(1000).nullable(),
})
export type BffIslandModeBanner = z.output<typeof bffIslandModeBannerSchema>

export const bffIslandModeBlockedMutationNoticeSchema = z.strictObject({
    mutation: z.enum(ISLAND_SWARM_MUTATIONS),
    labelKey: z.string().trim().min(1).max(160),
    reason: z.string().trim().min(1).max(1000),
    dependency: z.string().trim().min(1).max(200),
    manualPath: z.string().trim().min(1).max(1000),
})
export type BffIslandModeBlockedMutationNotice = z.output<
    typeof bffIslandModeBlockedMutationNoticeSchema
>

export const bffIslandModeLastGoodIngressSchema = z
    .strictObject({
        lane: z.string().trim().min(1).max(128),
        presence: islandLastGoodIngressPresenceSchema,
        freshness: islandLastGoodIngressFreshnessSchema,
        savedAt: z.number().int().nonnegative().nullable(),
        ageMs: z.number().int().nonnegative().nullable(),
        ageLabelKey: z.string().trim().min(1).max(160),
        freshnessLabelKey: z.string().trim().min(1).max(160),
        statusLabelKey: z.string().trim().min(1).max(160),
        usable: z.boolean(),
        reason: z.string().trim().min(1).max(1000).nullable(),
    })
    .superRefine((value, context) => {
        if (value.presence !== 'present') {
            if (value.freshness !== 'unknown') {
                context.addIssue({
                    code: 'custom',
                    path: ['freshness'],
                    message:
                        'absent or corrupt last-good ingress must have unknown freshness',
                })
            }
            if (value.usable) {
                context.addIssue({
                    code: 'custom',
                    path: ['usable'],
                    message:
                        'absent or corrupt last-good ingress is never usable',
                })
            }
        }
        if (value.freshness === 'unknown' && value.usable) {
            context.addIssue({
                code: 'custom',
                path: ['usable'],
                message:
                    'unknown freshness last-good ingress is never presented as usable',
            })
        }
        if (value.freshness === 'fresh') {
            if (value.presence !== 'present') {
                context.addIssue({
                    code: 'custom',
                    path: ['freshness'],
                    message: 'fresh requires a present last-good entry',
                })
            }
            if (value.savedAt === null || value.ageMs === null) {
                context.addIssue({
                    code: 'custom',
                    path: ['savedAt'],
                    message:
                        'fresh last-good ingress requires savedAt and ageMs',
                })
            }
        }
    })
export type BffIslandModeLastGoodIngress = z.output<
    typeof bffIslandModeLastGoodIngressSchema
>

export const bffIslandModeRefusalSchema = z.strictObject({
    code: z.literal('ISLAND_MODE_REFUSED'),
    mutation: z.enum(ISLAND_SWARM_MUTATIONS),
    state: islandStateSchema,
    dependency: z.string().trim().min(1).max(200),
    reason: z.string().trim().min(1).max(1000),
    manualPath: z.string().trim().min(1).max(1000),
    bannerKey: z.string().trim().min(1).max(160),
})
export type BffIslandModeRefusal = z.output<typeof bffIslandModeRefusalSchema>

export const bffIslandModeStatusSchema = z
    .strictObject({
        state: islandStateSchema,
        stateLabelKey: z.string().trim().min(1).max(160),
        healthy: z.boolean(),
        tone: bffIslandModeToneSchema,
        partitionLabelKey: z.string().trim().min(1).max(160),
        counts: bffIslandModeCountsSchema,
        banner: bffIslandModeBannerSchema.nullable(),
        blockedMutations: z
            .array(z.enum(ISLAND_SWARM_MUTATIONS))
            .max(ISLAND_SWARM_MUTATIONS.length),
        blockedMutationNotices: z
            .array(bffIslandModeBlockedMutationNoticeSchema)
            .max(ISLAND_SWARM_MUTATIONS.length),
        lastGoodIngress: bffIslandModeLastGoodIngressSchema,
        refusal: bffIslandModeRefusalSchema.nullable(),
        observedAt: z.iso.datetime().nullable(),
    })
    .superRefine((value, context) => {
        if (value.healthy !== (value.state === 'connected')) {
            context.addIssue({
                code: 'custom',
                path: ['healthy'],
                message: 'only the connected state is healthy',
            })
        }
        if (value.state === 'connected') {
            if (
                value.blockedMutations.length > 0 ||
                value.blockedMutationNotices.length > 0 ||
                value.banner !== null ||
                value.counts.rosterPeerCount === 0 ||
                value.counts.reachablePeerCount !==
                    value.counts.rosterPeerCount ||
                value.counts.stalePeerCount !== 0
            ) {
                context.addIssue({
                    code: 'custom',
                    path: ['state'],
                    message:
                        'connected cannot carry a refusal, blocked mutations or stale peers',
                })
            }
        }
        if (value.state !== 'connected' && value.banner === null) {
            context.addIssue({
                code: 'custom',
                path: ['banner'],
                message: 'non-connected states carry a refusal banner',
            })
        }
        if (value.state === 'unknown' && value.tone !== 'neutral') {
            context.addIssue({
                code: 'custom',
                path: ['tone'],
                message: 'unknown state is neutral, never healthy',
            })
        }
    })
export type BffIslandModeStatus = z.output<typeof bffIslandModeStatusSchema>
