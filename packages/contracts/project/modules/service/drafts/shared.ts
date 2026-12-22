import * as z from 'zod'

import {
    serviceDraftSetupSchema,
    serviceDraftViewShape,
} from '@deployer/contracts-entities/entities/service/index'
import {
    standardDomainErrorContracts,
    standardDomainErrorPayloadSchema,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

export { serviceDraftSetupSchema, serviceDraftViewShape }

export const draftConflictDataSchema = standardDomainErrorPayloadSchema.extend({
    code: z.literal('draft_conflict'),
    draftId: z.string(),
    currentRevision: z.number().int().nullable(),
    reason: z.string(),
})
export type DraftConflictData = z.output<typeof draftConflictDataSchema>

export const draftNotReadyDataSchema = standardDomainErrorPayloadSchema.extend({
    code: z.literal('draft_not_ready'),
    draftId: z.string(),
    unmet: z.array(z.string()),
    reason: z.string(),
})
export type DraftNotReadyData = z.output<typeof draftNotReadyDataSchema>

/** Standard domain errors plus the stable 409 `DRAFT_CONFLICT` shape. */
export function draftDomainErrorContracts(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return [
        ...standardDomainErrorContracts(e),
        e()
            .code('DRAFT_CONFLICT')
            .message('Draft changed or is no longer a draft')
            .status(409)
            .data(draftConflictDataSchema),
        e()
            .code('DRAFT_NOT_READY')
            .message('Draft setup is not finished')
            .status(409)
            .data(draftNotReadyDataSchema),
    ] as const
}

export const serviceDraftListQuerySchema = z.object({
    projectId: z.uuid().optional(),
    groupId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
})
export type ServiceDraftListQuery = z.output<typeof serviceDraftListQuerySchema>

export const serviceDraftListOutputSchema = z.object({
    items: z.array(serviceDraftViewShape),
    total: z.number().int().nonnegative(),
})
export type ServiceDraftListOutput = z.output<
    typeof serviceDraftListOutputSchema
>

export const serviceDraftPublishBodySchema = z.object({
    expectedRevision: z.number().int().min(1),
})
export type ServiceDraftPublishBody = z.output<
    typeof serviceDraftPublishBodySchema
>

export const serviceDraftDiscardQuerySchema = z.object({
    expectedRevision: z.coerce.number().int().min(1),
})

export const serviceDraftDiscardOutputSchema = z.object({
    success: z.boolean(),
})

export const serviceDraftAdoptLegacyBodySchema = z.object({
    serviceId: z.uuid(),
    expectedRevision: z.number().int().min(1),
    setup: serviceDraftSetupSchema,
})
export type ServiceDraftAdoptLegacyBody = z.output<
    typeof serviceDraftAdoptLegacyBodySchema
>
