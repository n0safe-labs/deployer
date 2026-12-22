import * as z from 'zod'

import {
    serviceDraftSetupSchema,
    serviceDraftViewShape,
} from '@deployer/contracts-entities/entities/service/index'
import { standard } from '@deployer/orpc-utils'
import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { serviceUpdateInputSchema } from '../crud/update'

import {
    draftDomainErrorContracts,
    serviceDraftAdoptLegacyBodySchema,
    serviceDraftDiscardOutputSchema,
    serviceDraftDiscardQuerySchema,
    serviceDraftListOutputSchema,
    serviceDraftListQuerySchema,
    serviceDraftPublishBodySchema,
    type ServiceDraftAdoptLegacyBody,
    type ServiceDraftListOutput,
    type ServiceDraftListQuery,
    type ServiceDraftPublishBody,
} from './shared'

export * from './shared'

const serviceDraftOps = standard.zod(serviceDraftViewShape, 'serviceDraft')

export const serviceDraftUpdateInputSchema = serviceUpdateInputSchema
    .omit({ id: true })
    .partial()
    .extend({
        expectedRevision: z.number().int().min(1),
        setup: serviceDraftSetupSchema.nullable().optional(),
    })
export type ServiceDraftUpdateInput = z.output<
    typeof serviceDraftUpdateInputSchema
>

export const serviceDraftsListContract = serviceDraftOps
    .list()
    .path('/drafts')
    .summary('List server-persisted service drafts')
    .input((b) => b.query(serviceDraftListQuerySchema))
    .output(serviceDraftListOutputSchema)
    .errors((e) => [...draftDomainErrorContracts(e)])
    .build()

export const serviceDraftUpdateContract = serviceDraftOps
    .patch({ idFieldName: 'draftId', idSchema: z.uuid() })
    .summary('Update a draft service with an expected revision')
    .input((b) =>
        b
            .params((p) => p`/drafts/${p('draftId', z.uuid())}`)
            .body(serviceDraftUpdateInputSchema)
    )
    .output(serviceDraftViewShape)
    .errors((e) => [...draftDomainErrorContracts(e)])
    .build()

export const serviceDraftPublishContract = serviceDraftOps
    .create({ bodySchema: serviceDraftPublishBodySchema })
    .summary('Publish a draft service atomically at an expected revision')
    .input((b) =>
        b
            .params((p) => p`/drafts/${p('draftId', z.uuid())}/publish`)
            .body(serviceDraftPublishBodySchema)
    )
    .output(serviceDraftViewShape)
    .errors((e) => [...draftDomainErrorContracts(e)])
    .build()

export const serviceDraftDiscardContract = serviceDraftOps
    .delete({ idFieldName: 'draftId', idSchema: z.uuid() })
    .summary('Discard a draft service atomically at an expected revision')
    .input((b) =>
        b
            .params((p) => p`/drafts/${p('draftId', z.uuid())}`)
            .query(serviceDraftDiscardQuerySchema)
    )
    .output(serviceDraftDiscardOutputSchema)
    .errors((e) => [...draftDomainErrorContracts(e)])
    .build()

export const serviceDraftAdoptLegacyContract = serviceDraftOps
    .create({ bodySchema: serviceDraftAdoptLegacyBodySchema })
    .summary(
        'Convert a legacy active service carrying a browser draft into a persisted draft'
    )
    .path('/drafts/adopt-legacy')
    .input(serviceDraftAdoptLegacyBodySchema)
    .output(serviceDraftViewShape)
    .errors((e) => [...draftDomainErrorContracts(e)])
    .build()

export const serviceDraftsContract = oc
    .meta(openapi({ tags: ['Service Drafts'] }))
    .router({
        list: serviceDraftsListContract,
        update: serviceDraftUpdateContract,
        publish: serviceDraftPublishContract,
        discard: serviceDraftDiscardContract,
        adoptLegacy: serviceDraftAdoptLegacyContract,
    })

export type {
    ServiceDraftListOutput,
    ServiceDraftListQuery,
    ServiceDraftPublishBody,
    ServiceDraftAdoptLegacyBody,
}
