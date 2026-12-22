import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import * as z from 'zod'

import { standard } from '@deployer/orpc-utils'
import {
    draftDomainErrorContracts,
    serviceDraftAdoptLegacyBodySchema,
    serviceDraftDiscardOutputSchema,
    serviceDraftDiscardQuerySchema,
    serviceDraftListOutputSchema,
    serviceDraftListQuerySchema,
    serviceDraftPublishBodySchema,
    serviceDraftUpdateInputSchema,
    serviceDraftViewShape,
    type ServiceDraftAdoptLegacyBody,
    type ServiceDraftListOutput,
    type ServiceDraftListQuery,
    type ServiceDraftPublishBody,
    type ServiceDraftUpdateInput,
} from '@deployer/project-contracts'

const bffServiceDraftOps = standard.zod(
    serviceDraftViewShape,
    'bffServiceDraft'
)

export const bffServiceDraftsListContract = bffServiceDraftOps
    .list()
    .path('/services/drafts')
    .summary('List server-persisted service drafts')
    .input((b) => b.query(serviceDraftListQuerySchema))
    .output(serviceDraftListOutputSchema)
    .errors((e) => [...draftDomainErrorContracts(e)])
    .build()

export const bffServiceDraftUpdateContract = bffServiceDraftOps
    .patch({ idFieldName: 'draftId', idSchema: z.uuid() })
    .summary('Update a draft service with an expected revision')
    .input((b) =>
        b
            .params((p) => p`/services/drafts/${p('draftId', z.uuid())}`)
            .body(serviceDraftUpdateInputSchema)
    )
    .output(serviceDraftViewShape)
    .errors((e) => [...draftDomainErrorContracts(e)])
    .build()

export const bffServiceDraftPublishContract = bffServiceDraftOps
    .create({ bodySchema: serviceDraftPublishBodySchema })
    .summary('Publish a draft service atomically at an expected revision')
    .input((b) =>
        b
            .params(
                (p) => p`/services/drafts/${p('draftId', z.uuid())}/publish`
            )
            .body(serviceDraftPublishBodySchema)
    )
    .output(serviceDraftViewShape)
    .errors((e) => [...draftDomainErrorContracts(e)])
    .build()

export const bffServiceDraftDiscardContract = bffServiceDraftOps
    .delete({ idFieldName: 'draftId', idSchema: z.uuid() })
    .summary('Discard a draft service atomically at an expected revision')
    .input((b) =>
        b
            .params((p) => p`/services/drafts/${p('draftId', z.uuid())}`)
            .query(serviceDraftDiscardQuerySchema)
    )
    .output(serviceDraftDiscardOutputSchema)
    .errors((e) => [...draftDomainErrorContracts(e)])
    .build()

export const bffServiceDraftAdoptLegacyContract = bffServiceDraftOps
    .create({ bodySchema: serviceDraftAdoptLegacyBodySchema })
    .summary(
        'Convert a legacy active service carrying a browser draft into a persisted draft'
    )
    .path('/services/drafts/adopt-legacy')
    .input(serviceDraftAdoptLegacyBodySchema)
    .output(serviceDraftViewShape)
    .errors((e) => [...draftDomainErrorContracts(e)])
    .build()

export const bffServiceDraftsContract = oc
    .meta(openapi({ tags: ['Service Drafts'] }))
    .router({
        list: bffServiceDraftsListContract,
        update: bffServiceDraftUpdateContract,
        publish: bffServiceDraftPublishContract,
        discard: bffServiceDraftDiscardContract,
        adoptLegacy: bffServiceDraftAdoptLegacyContract,
    })

export type {
    ServiceDraftAdoptLegacyBody,
    ServiceDraftListOutput,
    ServiceDraftListQuery,
    ServiceDraftPublishBody,
    ServiceDraftUpdateInput,
}
