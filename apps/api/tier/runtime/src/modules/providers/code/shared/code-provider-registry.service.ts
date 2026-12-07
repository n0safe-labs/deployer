import { Context, Effect } from 'effect'

import type { DeploymentSourceCheckoutContext } from '@deployer/contracts-entities'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { BitbucketSourceProvider } from '../bitbucket/services/bitbucket-source-provider.service'
import { CustomSourceProvider } from '../custom/services/custom-source-provider.service'
import { GiteaSourceProvider } from '../gitea/services/gitea-source-provider.service'
import { GithubSourceProvider } from '../github/services/github-source-provider.service'
import { GitlabSourceProvider } from '../gitlab/services/gitlab-source-provider.service'
import { UploadSourceProvider } from '../upload/services/upload-source-provider.service'

import type { CodeProviderRequirements } from './code-provider.interface'
import type { RuntimeInvalid } from '../../../../core/runtime.errors'

/** The provider TAGS, in dispatch order. A provider is yielded when its method runs. */
const REGISTERED_PROVIDERS = [
    { sourceType: 'github', provider: GithubSourceProvider },
    { sourceType: 'gitlab', provider: GitlabSourceProvider },
    { sourceType: 'gitea', provider: GiteaSourceProvider },
    { sourceType: 'bitbucket', provider: BitbucketSourceProvider },
    { sourceType: 'upload', provider: UploadSourceProvider },
    { sourceType: 'custom', provider: CustomSourceProvider },
] as const

/** What a registry method leaves open: the provider tag it yields, and what that provider reads. */
export type CodeProviderRegistryRequirements =
    | CodeProviderRequirements
    | GithubSourceProvider
    | GitlabSourceProvider
    | GiteaSourceProvider
    | BitbucketSourceProvider
    | UploadSourceProvider
    | CustomSourceProvider

export type CodeProviderRegistryShape = ServiceLifecycleShape & {
    /** Registered provider types (e.g. ["github", "gitlab", "gitea", "upload", "custom"]). */
    readonly listProviderTypes: () => Effect.Effect<string[]>
    /** Shared dispatch: null when no provider handles the source type. */
    readonly resolveSourceCheckout: (
        input: DeploymentTriggerInput
    ) => Effect.Effect<
        DeploymentSourceCheckoutContext | null,
        RuntimeInvalid,
        CodeProviderRegistryRequirements
    >
}

/**
 * The registry over the provider tags; a new source type is one more entry in
 * `REGISTERED_PROVIDERS` and nothing else changes.
 *
 * The collection is a list of TAGS, not of built shapes: each provider yields its collaborators when
 * a method runs, so the registry holds the tag and yields it at dispatch time.
 */
export class CodeProviderRegistry extends Context.Service<
    CodeProviderRegistry,
    CodeProviderRegistryShape
>()('runtime/CodeProviderRegistry') {
    static readonly live = class CodeProviderRegistryImpl implements CodeProviderRegistryShape {
        listProviderTypes(): ReturnType<
            CodeProviderRegistryShape['listProviderTypes']
        > {
            return Effect.succeed(
                REGISTERED_PROVIDERS.map((entry) => entry.sourceType)
            )
        }

        resolveSourceCheckout(
            input: DeploymentTriggerInput
        ): ReturnType<CodeProviderRegistryShape['resolveSourceCheckout']> {
            return Effect.gen(function* () {
                const sourceType = input.source?.sourceType.toLowerCase()
                const registered = REGISTERED_PROVIDERS.find(
                    (entry) => entry.sourceType === sourceType
                )
                if (registered === undefined) return null
                return yield* (yield* registered.provider).resolveSourceCheckout(
                    input
                )
            })
        }

        onModuleInit(): Effect.Effect<void, unknown> {
            return Effect.logInfo(
                `Code provider registry initialized: ${REGISTERED_PROVIDERS.map((entry) => entry.sourceType).join(', ')}`
            )
        }
    }
}
