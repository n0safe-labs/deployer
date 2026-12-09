import { Context } from 'effect'

import type { GithubDeploymentRulesRepositoryShape } from '@deployer/shared/core/modules/git/github/repositories/github-deployment-rules.repository'

/**
 * Effect view of the per-project GitHub deployment rules: the evaluation reads the
 * active ones in priority order, the settings screen reads them all and edits them.
 */
export type GithubDeploymentRulesShape = Pick<
    GithubDeploymentRulesRepositoryShape,
    | 'findActiveByProjectId'
    | 'findByProjectId'
    | 'create'
    | 'update'
    | 'delete'
    | 'recordTriggerState'
>

export class GithubDeploymentRules extends Context.Service<
    GithubDeploymentRules,
    GithubDeploymentRulesShape
>()('fleet/GithubDeploymentRules') {}
