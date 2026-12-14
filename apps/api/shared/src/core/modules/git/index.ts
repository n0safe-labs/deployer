/**
 * Git Module Family
 *
 * Flat layout: core git operations live directly in this directory, and
 * provider-specific integrations live in sibling subdirectories.
 * - git.module.ts, services/ : Core git operations (clone, pull, checkout, etc.)
 * - github/ : GitHub API integration
 * - gitlab/ : GitLab API integration (future)
 * - gitea/  : Gitea API integration (future)
 *
 * Import pattern:
 *   import { GitModule, GitService } from '@deployer/shared/core/modules/git';
 *   import { GitHubModule, GitHubService } from '@deployer/shared/core/modules/git/github';
 */

// Git (core operations)
export { GitModule } from './git.module'
export { GitService } from './services/git.service'

// GitHub
export {
    GitHubModule,
    GitHubService,
    GithubDeploymentCacheRepository,
    GithubDeploymentRulesRepository,
    GithubRepositoryConfigRepository,
    getGitHubEventType,
    getGitHubDeliveryId,
} from './github'
export * from './github/types'
