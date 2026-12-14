import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    projectTransferOfferSchema,
    projectTransferPreviewSchema,
    projectTransferResultSchema,
} from './transfer.schema'

const projectTransferOfferOps = standard.zod(
    projectTransferOfferSchema,
    'projectTransferOffer'
)
const projectTransferPreviewOps = standard.zod(
    projectTransferPreviewSchema,
    'projectTransferPreview'
)

/**
 * `POST /projects/{id}/transfer` — propose an ownership transfer.
 *
 * Owner-only (the service enforces it): the caller must already own the
 * project, and the target must already be a collaborator of at least
 * `maintainer` rank. This creates a PENDING OFFER with the preview frozen
 * on it — ownership does not move here. It moves only when the target
 * accepts (`projectTransferAcceptContract`), at which point the target's
 * membership row is kept as `owner` so the team table agrees with
 * `ownerId`, and the previous owner becomes `maintainer`: a hand-over is
 * not an eviction.
 */
export const projectTransferOwnershipContract = projectTransferOfferOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/transfer`)
            .body(
                z.object({
                    userId: z.string().min(1),
                    note: z.string().max(500).optional(),
                })
            )
    )
    .output(projectTransferOfferSchema)
    .errors((e) => [
        // 404 for an unknown project or target; 409 when the target is not
        // a member, is below maintainer rank, or an offer is already
        // pending; 403 when the caller is not the owner.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/**
 * `GET /projects/{id}/transfer/preview?userId=…` — what a transfer to this
 * member would do, without creating anything: role/capability changes for
 * both parties, the quota and billing notes, and — when it cannot proceed
 * — `canTransfer: false` with the refusal code.
 */
export const projectTransferPreviewContract = projectTransferPreviewOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/transfer/preview`)
            .query(z.object({ userId: z.string().min(1) }))
    )
    .output(projectTransferPreviewSchema)
    .errors((e) => [
        // 404 for an unknown project or target; 403 when the caller is not
        // a member who may view the preview.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/**
 * `GET /projects/{id}/transfer` — the project's pending offer, if any
 * (`offer: null` when none is live). Resolved offers are not returned
 * here; they stay on the row as the audit trail.
 */
export const projectTransferOfferGetContract = projectTransferOfferOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/transfer`))
    .output(z.object({ offer: projectTransferOfferSchema.nullable() }))
    .errors((e) => [
        // 404 for an unknown project; 403 when the caller is neither the
        // owner nor the offer's target.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/**
 * `POST /projects/transfers/{transferId}/accept` — the TARGET accepts.
 * The service re-checks the preview's refusal conditions at accept time
 * (membership, rank, archive state, expiry) and only then moves
 * ownership, in the same transaction as the membership rows.
 */
export const projectTransferAcceptContract = projectTransferOfferOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/transfers/${p('transferId', z.uuid())}/accept`)
            .body(z.object({}))
    )
    .output(projectTransferResultSchema)
    .errors((e) => [
        // 404 for an unknown offer; 409 when no longer pending or the
        // preview's conditions no longer hold; 403 when the caller is not
        // the offer's target.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/**
 * `POST /projects/transfers/{transferId}/decline` — the TARGET declines.
 * Ownership stays put; the offer resolves as `declined`.
 */
export const projectTransferDeclineContract = projectTransferOfferOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/transfers/${p('transferId', z.uuid())}/decline`)
            .body(z.object({}))
    )
    .output(z.object({ success: z.literal(true), message: z.string() }))
    .errors((e) => [
        // 404 for an unknown offer; 409 when no longer pending; 403 when
        // the caller is not the offer's target.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/**
 * `DELETE /projects/{id}/transfer` — the OWNER cancels the project's
 * pending offer. The project id in the path is the authority (there is at
 * most one pending offer per project); the offer resolves as `cancelled`.
 */
export const projectTransferCancelContract = projectTransferOfferOps
    .delete({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/transfer`))
    .output(z.object({ success: z.literal(true), message: z.string() }))
    .errors((e) => [
        // 404 for an unknown project or no pending offer; 403 when the
        // caller is not the owner.
        ...standardDomainErrorContracts(e),
    ])
    .build()
