import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    environmentMatrixClearOverrideInputSchema,
    environmentMatrixSetDefaultInputSchema,
    environmentMatrixSetOverrideInputSchema,
    environmentMatrixViewSchema,
} from '@deployer/project-contracts/modules/project/environments/matrix'

/**
 * Environment override matrix (E03-C) — the dashboard's view of one project
 * default per key with per-environment overrides.
 *
 * The schemas are the PROJECT service's own (imported from its module
 * subpath): the BFF adds only the browser-facing full paths, so the screen
 * can only render what the owner actually answers — every cell's
 * inherit-vs-stored state, effective display and masked secret included.
 * A secret value never crosses this surface: the view masks it, and a
 * write body carries only a NEW value the operator just typed.
 *
 * Every exported contract is prefixed `bffEnvironmentMatrix…`: the BFF
 * barrel re-exports every module with `export *`.
 */

export type {
    EnvironmentMatrixCell,
    EnvironmentMatrixClearOverrideInput,
    EnvironmentMatrixEnvironment,
    EnvironmentMatrixKind,
    EnvironmentMatrixReplicaBounds,
    EnvironmentMatrixRow,
    EnvironmentMatrixSetDefaultInput,
    EnvironmentMatrixSetOverrideInput,
    EnvironmentMatrixValue,
    EnvironmentMatrixView,
} from '@deployer/project-contracts/modules/project/environments/matrix'

const environmentMatrixParamsSchema = z.object({ projectId: z.uuid() })

const environmentMatrixOps = standard.zod(
    environmentMatrixViewSchema,
    'environmentMatrix'
)

/** GET /projects/{projectId}/environments/matrix — the whole matrix. */
export const bffEnvironmentMatrixGetContract = environmentMatrixOps
    .read()
    .path('/projects/{projectId}/environments/matrix')
    .input((b) => b.params(environmentMatrixParamsSchema))
    .output(environmentMatrixViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /projects/{projectId}/environments/matrix/defaults — project default. */
export const bffEnvironmentMatrixSetDefaultContract = environmentMatrixOps
    .create()
    .path('/projects/{projectId}/environments/matrix/defaults')
    .input((b) =>
        b
            .params(environmentMatrixParamsSchema)
            .body(environmentMatrixSetDefaultInputSchema)
    )
    .output(environmentMatrixViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /projects/{projectId}/environments/matrix/overrides — store override. */
export const bffEnvironmentMatrixSetOverrideContract = environmentMatrixOps
    .create()
    .path('/projects/{projectId}/environments/matrix/overrides')
    .input((b) =>
        b
            .params(environmentMatrixParamsSchema)
            .body(environmentMatrixSetOverrideInputSchema)
    )
    .output(environmentMatrixViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /projects/{projectId}/environments/matrix/overrides/clear — inherit. */
export const bffEnvironmentMatrixClearOverrideContract = environmentMatrixOps
    .create()
    .path('/projects/{projectId}/environments/matrix/overrides/clear')
    .input((b) =>
        b
            .params(environmentMatrixParamsSchema)
            .body(environmentMatrixClearOverrideInputSchema)
    )
    .output(environmentMatrixViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffEnvironmentsMatrixContract = oc.router({
    get: bffEnvironmentMatrixGetContract,
    setDefault: bffEnvironmentMatrixSetDefaultContract,
    setOverride: bffEnvironmentMatrixSetOverrideContract,
    clearOverride: bffEnvironmentMatrixClearOverrideContract,
})

export type EnvironmentsMatrixContract = typeof bffEnvironmentsMatrixContract
