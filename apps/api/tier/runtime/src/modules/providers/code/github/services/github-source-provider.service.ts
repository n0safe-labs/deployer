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
import { GithubCredentials } from './github-credentials.service'

const githubSourceContextSchema = z.object({
    repositoryUrl: z.string().min(1),
    branch: z.string().min(1).optional(),
    commitSha: z.string().min(1).optional(),
    pullRequestNumber: z.number().int().positive().optional(),
})

/** The github provider over its git port and the App/PAT credential stored for the service. */
export class GithubSourceProviderImpl implements CodeProviderShape {
    readonly sourceType = 'github'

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

            // DEPLOY-028: a private repository cannot answer an anonymous `ls-remote`, so the probe
            // runs WITH the service's App installation token / PAT when it has one. The same call
            // detects the default branch (DEPLOY-029), so no ref is ever guessed as "main".
            const credentials = yield* GithubCredentials
            const git = yield* SourceGitPort
            const credential = yield* credentials.forService(input.serviceId)
            const defaultBranch = yield* git.resolveDefaultBranch(
                repositoryUrl,
                credential ?? undefined
            )
            if (defaultBranch === null) {
                return yield* new RuntimeInvalid({
                    reason:
                        credential === null
                            ? `GitHub repository '${repositoryUrl}' is not accessible. If it is private, connect a GitHub App (or a PAT) and select it on the service.`
                            : `GitHub repository '${repositoryUrl}' is not accessible with the selected GitHub App credential`,
                })
            }

            const resolvedBranch =
                branch ??
                (pullRequestNumber
                    ? `refs/pull/${String(pullRequestNumber)}/head`
                    : defaultBranch)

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
