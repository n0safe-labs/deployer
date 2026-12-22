// Public surface of @deployer/project-contracts.
//
// Owned by the project service: the service serves these procedures and
// nothing else, so the contract cannot drift from the implementation. The BFF
// composes this into its public router.

export * from './modules/activity'
export * from './modules/comments'
export * from './modules/config-repo'
export * from './modules/declarative'
export * from './modules/domain'
export * from './modules/group'
export * from './modules/group-access'
export * from './modules/manifest'
export * from './modules/project'
export * from './modules/service'
export * from './modules/template'
export * from './modules/config-history'

import { oc } from '@orpc/contract'

import { activityContract } from './modules/activity'
import { commentsContract } from './modules/comments'
import { configRepoContract } from './modules/config-repo'
import { declarativeContract } from './modules/declarative'
import { domainContract } from './modules/domain'
import { groupContract } from './modules/group'
import { groupAccessContract } from './modules/group-access'
import { manifestContract } from './modules/manifest'
import { projectContract } from './modules/project'
import { serviceContract } from './modules/service'
import { projectTimeMachineContract } from './modules/config-history'

/**
 * The WHOLE project service, as one contract.
 *
 * ── WHY THIS EXISTS BESIDE THE PER-DOMAIN ROUTERS ───────────────────────────
 * A per-domain router (`userContract`, `analyticsContract`, …) is what the service
 * IMPLEMENTS. This is what a CLIENT binds: naming one contract for a service means a
 * caller cannot pair the wrong domain with the wrong service, and `BaseClient` can
 * hoist every procedure to the root from it.
 *
 * The keys are the namespaces the platform already uses, so a nested path
 * (`project.user.findById`) stays valid and matches the HTTP route.
 */
type ProjectServiceContractShape = {
    activity: typeof activityContract
    comments: typeof commentsContract
    configRepo: typeof configRepoContract
    declarative: typeof declarativeContract
    domain: typeof domainContract
    group: typeof groupContract
    groupAccess: typeof groupAccessContract
    manifest: typeof manifestContract
    project: typeof projectContract
    service: typeof serviceContract
    configHistory: typeof projectTimeMachineContract
}

export const projectServiceContract: ProjectServiceContractShape = oc.router({
    activity: activityContract,
    comments: commentsContract,
    configRepo: configRepoContract,
    declarative: declarativeContract,
    domain: domainContract,
    group: groupContract,
    groupAccess: groupAccessContract,
    manifest: manifestContract,
    project: projectContract,
    service: serviceContract,
    configHistory: projectTimeMachineContract,
})

export type ProjectServiceContract = ProjectServiceContractShape
