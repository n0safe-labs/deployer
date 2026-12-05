import { Context, Effect } from 'effect'
import z from 'zod/v4'

import { giteaSourceCheckoutContextSchema } from '@deployer/contracts-entities'
import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { RuntimeInvalid } from '../../../../../core/runtime.errors'
import { SourceGitPort } from '../../../providers.ports'
import {
    matchesSourceType,
    type CodeProviderShape,
} from '../../shared/code-provider.interface'

import { GiteaCredentials } from './gitea-credentials.service'

const giteaSourceContextSchema = z.object({
    repositoryUrl: z.string().min(1),
    branch: z.string().min(1).optional(),
    commitSha: z.string().min(1).optional(),
    pullRequestNumber: z.number().int().positive().optional(),
})

/** The gitea provider over its git port and the stored account token. */
export class GiteaSourceProviderImpl implements CodeProviderShape {
    readonly sourceType = 'gitea'

    resolveSourceCheckout(
        input: DeploymentTriggerInput
    ): ReturnType<CodeProviderShape['resolveSourceCheckout']> {
        return Effect.gen({ self: this }, function* () {
            if (!matchesSourceType(this.sourceType, input)) {
                return null
            }
            const source = input.source
            if (source?.sourceType !== 'gitea') {
                return null
            }

            const parsed = giteaSourceContextSchema.safeParse({
                repositoryUrl: source.repositoryUrl,
                branch: source.branch,
                commitSha: source.commitSha,
                pullRequestNumber: source.pullRequestNumber,
            })
            if (!parsed.success) {
                return yield* new RuntimeInvalid({
                    reason: 'Gitea source requires source.repositoryUrl',
                })
            }

            const { repositoryUrl, branch, commitSha, pullRequestNumber } =
                parsed.data
            // Gitea exposes a pull request's head as `refs/pull/<number>/head`.
            const resolvedBranch =
                branch ??
                (pullRequestNumber
                    ? `refs/pull/${String(pullRequestNumber)}/head`
                    : 'main')

            // A private repository cannot answer an anonymous `ls-remote`, so reachability is
            // proven WITH the account token when one exists (a default-branch read is the same
            // probe `ls-remote` performs). A public one keeps the plain check.
            const credentials = yield* GiteaCredentials
            const git = yield* SourceGitPort
            const credential = yield* credentials.forRepository(repositoryUrl)
            const isValidRepository =
                credential === null
                    ? yield* git.validateRepository(repositoryUrl)
                    : (yield* git.resolveDefaultBranch(
                          repositoryUrl,
                          credential
                      )) !== null
            if (!isValidRepository) {
                return yield* new RuntimeInvalid({
                    reason:
                        credential === null
                            ? `Gitea repository '${repositoryUrl}' is not accessible. If it is private, add a Gitea account for its host under Providers → Code.`
                            : `Gitea repository '${repositoryUrl}' is not accessible with the stored Gitea account token`,
                })
            }

            return giteaSourceCheckoutContextSchema.parse({
                provider: 'gitea',
                repositoryUrl,
                branch: resolvedBranch,
                ...(commitSha ? { commitSha } : {}),
                ...(pullRequestNumber ? { pullRequestNumber } : {}),
            })
        })
    }
}

export class GiteaSourceProvider extends Context.Service<
    GiteaSourceProvider,
    CodeProviderShape
>()('runtime/GiteaSourceProvider') {
    static readonly live = GiteaSourceProviderImpl
}
