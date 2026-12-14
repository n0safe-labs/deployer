import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    environmentCloneManifestInputSchema,
    environmentCloneManifestOutputSchema,
} from '@deployer/project-contracts/modules/project/environments/clone-manifest'

/**
 * Environment clone at the edge (E03-B).
 *
 * The project service owns the manifest — what was copied, what was skipped,
 * and both typed refusals. This contract adds only the dashboard's path and
 * the delegated access statement; the output schema is the owner's, imported
 * so the screen renders exactly what the project service wrote.
 */
export {
    environmentCloneIncludeSchema,
    environmentCloneManifestInputSchema,
    environmentCloneManifestOutputSchema,
    environmentCloneSkippedKindSchema,
    environmentCloneSkippedSchema,
} from '@deployer/project-contracts/modules/project/environments/clone-manifest'
export type {
    EnvironmentCloneInclude,
    EnvironmentCloneManifestInput,
    EnvironmentCloneManifestOutput,
    EnvironmentCloneSkipped,
    EnvironmentCloneSkippedKind,
} from '@deployer/project-contracts/modules/project/environments/clone-manifest'

const cloneManifestOps = standard.zod(
    environmentCloneManifestOutputSchema,
    'environmentCloneManifest'
)

/** Clone one environment with include flags; answers with the manifest. */
export const bffEnvironmentCloneManifestContract = cloneManifestOps
    .create()
    .path('/projects/{projectId}/environments/{environmentId}/clone-manifest')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/${p('projectId', z.uuid())}/environments/${p('environmentId', z.uuid())}/clone-manifest`
            )
            .body(environmentCloneManifestInputSchema)
    )
    .output(environmentCloneManifestOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const environmentsCloneContract = oc.router({
    cloneManifest: bffEnvironmentCloneManifestContract,
})

export type EnvironmentsCloneContract = typeof environmentsCloneContract
