/**
 * CodeProvider — the contract of a CODE source provider, as a shape.
 *
 * A provider is an ordinary Effect service: it yields its collaborators when a method runs, and
 * `CodeProviderRegistry` yields the provider for a source type. The requirement channel is written
 * once, as the union of what any provider may yield; a provider that reads nothing satisfies it as
 * it stands. Nothing is collected into a constructor list or a module token.
 */
import type { Effect } from 'effect'

import type { DeploymentSourceCheckoutContext } from '@deployer/contracts-entities'
import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'
import type { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'

import type {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import type { RuntimeInvalid } from '../../../../core/runtime.errors'
import type { SourceGitPort } from '../../providers.ports'
import type { BitbucketCredentials } from '../bitbucket/services/bitbucket-credentials.service'
import type { GithubCredentials } from '../github/services/github-credentials.service'
import type { GiteaCredentials } from '../gitea/services/gitea-credentials.service'
import type { GitlabCredentials } from '../gitlab/services/gitlab-credentials.service'
import type { UploadBundleRegistry } from '../upload/services/upload-bundle-registry.service'

/** Everything a CODE source provider may read from the Effect context while it resolves. */
export type CodeProviderRequirements =
    | SourceGitPort
    | BitbucketCredentials
    | GithubCredentials
    | GitlabCredentials
    | GiteaCredentials
    | GitHubService
    | RuntimeDb
    | RuntimeDatabasePort
    | UploadBundleRegistry

export type CodeProviderShape = {
    /** Dispatch key (lowercase): "github" | "gitlab" | "upload" | "custom" | ... */
    readonly sourceType: string
    /**
     * THE shared method: resolve a deployment trigger into a typed checkout context.
     * Succeeds with null when this provider does not handle the trigger.
     */
    readonly resolveSourceCheckout: (
        input: DeploymentTriggerInput
    ) => Effect.Effect<
        DeploymentSourceCheckoutContext | null,
        RuntimeInvalid,
        CodeProviderRequirements
    >
}

/** True when the trigger targets this provider type. */
export function matchesSourceType(
    sourceType: string,
    input: DeploymentTriggerInput
): boolean {
    return input.source?.sourceType.toLowerCase() === sourceType.toLowerCase()
}
