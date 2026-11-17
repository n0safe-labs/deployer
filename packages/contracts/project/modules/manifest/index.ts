import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    manifestApplyContract,
    manifestApplyInputSchema,
    type ManifestApplyInput,
} from './apply'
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

export * from './schemas'
export * from './plan'
export * from './apply'
export * from './generate'
export * from './drift'

/**
 * The declarative-config surface of a project (`FEAT-087`, `PROJ-053`).
 *
 * Plan has no effects. Apply is idempotent, ordered, and refuses a `planHash`
 * it did not compute. Generate adopts existing state. Drift reports field names
 * only. The repo file is the source (`DEC-FEAT-4`), so a managed project's UI
 * writes are refused by the services, not by this router.
 */
export const manifestContract = oc
    .meta(openapi({ tags: ['Manifest'], prefix: '/projects' }))
    .router({
        plan: manifestPlanContract,
        apply: manifestApplyContract,
        generate: manifestGenerateContract,
        drift: manifestDriftContract,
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
}

export type { ManifestPlanInput, ManifestApplyInput, ManifestGenerateQuery }
