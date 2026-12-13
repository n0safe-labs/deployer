import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { declarativeApplyContract } from './apply'
import { declarativeDriftContract } from './drift'
import {
    declarativeEnvironmentCloneContract,
    declarativeEnvironmentPauseContract,
} from './environments'
import { declarativeHistoryContract } from './history'
import {
    declarativeMatrixCopyContract,
    declarativeMatrixPreviewContract,
    declarativeMatrixReadContract,
    declarativeMatrixSaveContract,
} from './matrix'
import { declarativePlanContract } from './plan'
import {
    declarativeSecretCreateContract,
    declarativeSecretListContract,
    declarativeSecretRemoveContract,
} from './secrets'

export * from './schemas'
export * from './diagnostics'
export * from './model'
export * from './plan'
export * from './apply'
export * from './drift'
export * from './history'
export * from './secrets'
export * from './matrix'
export * from './environments'

/**
 * The declarative-config surface of a project.
 *
 * Plan has no effects; apply is idempotent and refuses a plan hash it did not
 * compute; drift reports field names only; history is the durable log. The
 * secret registry and the environment matrix are pointers and shapes — a value
 * never crosses these procedures except as a write-only `value` field.
 *
 * The document body is `z.unknown()` at the plan/apply boundary so an invalid
 * file comes back as typed diagnostics instead of a generic transport 400.
 */
export const declarativeContract = oc
    .meta(openapi({ tags: ['Declarative'], prefix: '/projects' }))
    .router({
        plan: declarativePlanContract,
        apply: declarativeApplyContract,
        drift: declarativeDriftContract,
        history: declarativeHistoryContract,
        secrets: oc.router({
            list: declarativeSecretListContract,
            create: declarativeSecretCreateContract,
            remove: declarativeSecretRemoveContract,
        }),
        matrix: oc.router({
            read: declarativeMatrixReadContract,
            preview: declarativeMatrixPreviewContract,
            save: declarativeMatrixSaveContract,
            copy: declarativeMatrixCopyContract,
        }),
        environments: oc.router({
            clone: declarativeEnvironmentCloneContract,
            pause: declarativeEnvironmentPauseContract,
        }),
    })

export type DeclarativeContract = typeof declarativeContract

export {
    declarativeApplyContract,
    declarativeDriftContract,
    declarativeHistoryContract,
    declarativeMatrixCopyContract,
    declarativeMatrixPreviewContract,
    declarativeMatrixReadContract,
    declarativeMatrixSaveContract,
    declarativePlanContract,
    declarativeSecretCreateContract,
    declarativeSecretListContract,
    declarativeSecretRemoveContract,
    declarativeEnvironmentCloneContract,
    declarativeEnvironmentPauseContract,
}
