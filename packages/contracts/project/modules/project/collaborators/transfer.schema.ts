import z from 'zod/v4'

import { projectRoleSchema } from '@deployer/contracts-entities'

/**
 * Ownership-transfer wire shapes (E02).
 *
 * A transfer is an offer (`projectTransferOfferSchema`), not an immediate
 * hand-over: the owner proposes, the target accepts. The preview is frozen
 * on the offer row at proposal time, so the accepted preview is exactly
 * what the target was shown.
 */

/**
 * Why a transfer cannot proceed (or be accepted). `canTransfer` is false
 * and `refusal` is set when the preview is computed; `warnings` never
 * block, they only inform.
 */
export const projectTransferRefusalCodeSchema = z.enum([
    'NOT_OWNER',
    'TARGET_NOT_MEMBER',
    'TARGET_ROLE_TOO_LOW',
    'PROJECT_ARCHIVED',
    'TRANSFER_PENDING',
])
export type ProjectTransferRefusalCode = z.output<
    typeof projectTransferRefusalCodeSchema
>

/** Capability names gained/lost in the hand-over, by person. */
export const projectTransferCapabilityChangeSchema = z.object({
    gains: z.array(z.string()),
    loses: z.array(z.string()),
})

/**
 * What the hand-over does to each party, the plan quota and billing
 * attribution — computed before any offer exists and frozen on the offer
 * when one is made. The target must be a `maintainer` to take ownership
 * (`requiredRole`), so a lower role is a `TARGET_ROLE_TOO_LOW` refusal,
 * not a silent promotion.
 */
export const projectTransferPreviewSchema = z.object({
    projectId: z.uuid(),
    projectName: z.string(),
    archived: z.boolean(),
    from: z.object({
        userId: z.string(),
        role: projectRoleSchema,
        becomes: projectRoleSchema,
        capabilities: projectTransferCapabilityChangeSchema,
    }),
    to: z.object({
        userId: z.string(),
        role: projectRoleSchema.nullable(),
        becomes: projectRoleSchema,
        requiredRole: z.literal('maintainer'),
        capabilities: projectTransferCapabilityChangeSchema,
    }),
    quota: z.object({
        planId: z.string(),
        seatsUsed: z.number(),
        seatsLimit: z.number(),
        note: z.string(),
    }),
    billing: z.object({
        attributionFrom: z.string(),
        attributionTo: z.string(),
        note: z.string(),
    }),
    canTransfer: z.boolean(),
    refusal: z
        .object({
            code: projectTransferRefusalCodeSchema,
            message: z.string(),
        })
        .nullable(),
    warnings: z.array(z.string()),
})
export type ProjectTransferPreview = z.output<
    typeof projectTransferPreviewSchema
>

/** The `project_transfer_offer.status` lifecycle. */
export const projectTransferOfferStatusSchema = z.enum([
    'pending',
    'accepted',
    'declined',
    'cancelled',
    'expired',
])
export type ProjectTransferOfferStatus = z.output<
    typeof projectTransferOfferStatusSchema
>

/** One transfer offer, with the preview frozen at proposal time. */
export const projectTransferOfferSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    fromUserId: z.string(),
    toUserId: z.string(),
    status: projectTransferOfferStatusSchema,
    preview: projectTransferPreviewSchema,
    createdAt: z.string(),
    expiresAt: z.string(),
    resolvedAt: z.string().nullable(),
})
export type ProjectTransferOffer = z.output<typeof projectTransferOfferSchema>

/** The hand-over an accepted offer performed. */
export const projectTransferResultSchema = z.object({
    projectId: z.uuid(),
    previousOwnerId: z.string(),
    ownerId: z.string(),
})
export type ProjectTransferResult = z.output<typeof projectTransferResultSchema>
