import { Context, Effect } from 'effect'
import z from 'zod/v4'

import { githubSourceCheckoutContextSchema } from '@deployer/contracts-entities'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { RuntimeInvalid } from '../../../../../core/runtime.errors'
import { SourceGitPort } from '../../../providers.ports'
import {
    matchesSourceType,
    type CodeProviderShape,
} from '../../shared/code-provider.interface'

const githubSourceContextSchema = z.object({
    repositoryUrl: z.string().min(1),
    branch: z.string().min(1).optional(),
    commitSha: z.string().min(1).optional(),
    pullRequestNumber: z.number().int().positive().optional(),
})

/** The github provider over its git port. */
export class GithubSourceProviderImpl implements CodeProviderShape {
    readonly sourceType = 'github'

    constructor(private readonly git: SourceGitPort['Service']) {}

    resolveSourceCheckout(
        input: DeploymentTriggerInput
    ): ReturnType<CodeProviderShape['resolveSourceCheckout']> {
        return Effect.gen({ self: this }, function* () {
            if (!matchesSourceType(this.sourceType, input)) {
                return null
            }
            const source = input.source
            if (source?.sourceType !== 'github') {
                return null
            }

            const parsed = githubSourceContextSchema.safeParse({
                repositoryUrl: source.repositoryUrl,
                branch: source.branch,
                commitSha: source.commitSha,
                pullRequestNumber: source.pullRequestNumber,
            })
            if (!parsed.success) {
                return yield* new RuntimeInvalid({
                    reason: 'GitHub source requires source.repositoryUrl',
                })
            }

            const { repositoryUrl, branch, commitSha, pullRequestNumber } =
                parsed.data
            const resolvedBranch =
                branch ??
                (pullRequestNumber
                    ? `refs/pull/${String(pullRequestNumber)}/head`
                    : 'main')

            const isValidRepository =
                yield* this.git.validateRepository(repositoryUrl)
            if (!isValidRepository) {
                return yield* new RuntimeInvalid({
                    reason: `GitHub repository '${repositoryUrl}' is not accessible`,
                })
            }

            return githubSourceCheckoutContextSchema.parse({
                provider: 'github',
                repositoryUrl,
                branch: resolvedBranch,
                ...(commitSha ? { commitSha } : {}),
                ...(pullRequestNumber ? { pullRequestNumber } : {}),
            })
        })
    }
}

export class GithubSourceProvider extends Context.Service<
    GithubSourceProvider,
    CodeProviderShape
>()('runtime/GithubSourceProvider') {
    static readonly live = GithubSourceProviderImpl
}
