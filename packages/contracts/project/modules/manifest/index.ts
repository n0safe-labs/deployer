import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    manifestApplyContract,
    manifestApplyInputSchema,
    type ManifestApplyInput,
} from './apply'
import {
    serviceComposeReviewApplyContract,
    serviceComposeReviewPlanContract,
    serviceComposeReviewReadContract,
} from './compose-review.contract'
import { manifestDriftContract } from './drift'
import {
    manifestGenerateContract,
    manifestGenerateQuerySchema,
    type ManifestGenerateQuery,
} from './generate'
import {
    manifestPlanContract,
    manifestPlanInputSchema,
    type ManifestPlanInput,
} from './plan'
import {
    serviceReleasePolicyReadContract,
    serviceReleasePolicyWriteContract,
} from './release-policy.contract'

export * from './schemas'
export * from './plan'
export * from './apply'
export * from './generate'
export * from './drift'
export * from './release-policy/release-policy'
export * from './release-policy.contract'
export * from './compose-review.contract'

/**
 * The declarative-config surface of a project (`FEAT-087`, `PROJ-053`).
 *
 * Plan has no effects. Apply is idempotent, ordered, and refuses a `planHash`
 * it did not compute. Generate adopts existing state. Drift reports field names
 * only. The repo file is the source (`DEC-FEAT-4`), so a managed project's UI
 * writes are refused by the services, not by this router.
 *
 * `releasePolicy` is the one write the UI owns for a `release:` block: it is
 * the server model the manifest prints and the runtime reads, not a second copy.
 */
export const manifestContract = oc
    .meta(openapi({ tags: ['Manifest'], prefix: '/projects' }))
    .router({
        plan: manifestPlanContract,
        apply: manifestApplyContract,
        generate: manifestGenerateContract,
        drift: manifestDriftContract,
        releasePolicy: oc.router({
            read: serviceReleasePolicyReadContract,
            write: serviceReleasePolicyWriteContract,
        }),
        composeReview: oc.router({
            get: serviceComposeReviewReadContract,
            plan: serviceComposeReviewPlanContract,
            apply: serviceComposeReviewApplyContract,
        }),
    })

export type ManifestContract = typeof manifestContract

export {
    manifestPlanContract,
    manifestPlanInputSchema,
    manifestApplyContract,
    manifestApplyInputSchema,
    manifestGenerateContract,
    manifestGenerateQuerySchema,
    manifestDriftContract,
    serviceReleasePolicyReadContract,
    serviceReleasePolicyWriteContract,
    serviceComposeReviewReadContract,
    serviceComposeReviewPlanContract,
    serviceComposeReviewApplyContract,
}

export type { ManifestPlanInput, ManifestApplyInput, ManifestGenerateQuery }
