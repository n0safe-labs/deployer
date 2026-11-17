import { Context, Effect } from 'effect'
import z from 'zod/v4'

import { gitlabSourceCheckoutContextSchema } from '@deployer/contracts-entities'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { RuntimeInvalid } from '../../../../../core/runtime.errors'
import { SourceGitPort } from '../../../providers.ports'
import {
    matchesSourceType,
    type CodeProviderShape,
} from '../../shared/code-provider.interface'

const gitlabSourceContextSchema = z.object({
    repositoryUrl: z.string().min(1),
    branch: z.string().min(1).optional(),
    commitSha: z.string().min(1).optional(),
    mergeRequestIid: z.number().int().positive().optional(),
})

/** The gitlab provider over its git port. */
export class GitlabSourceProviderImpl implements CodeProviderShape {
    readonly sourceType = 'gitlab'

    constructor(private readonly git: SourceGitPort['Service']) {}

    resolveSourceCheckout(
        input: DeploymentTriggerInput
    ): ReturnType<CodeProviderShape['resolveSourceCheckout']> {
        return Effect.gen({ self: this }, function* () {
            if (!matchesSourceType(this.sourceType, input)) {
                return null
            }
            const source = input.source
            if (source?.sourceType !== 'gitlab') {
                return null
            }

            const parsed = gitlabSourceContextSchema.safeParse({
                repositoryUrl: source.repositoryUrl,
                branch: source.branch,
                commitSha: source.commitSha,
                mergeRequestIid: source.mergeRequestIid,
            })
            if (!parsed.success) {
                return yield* new RuntimeInvalid({
                    reason: 'GitLab source requires source.repositoryUrl',
                })
            }

            const { repositoryUrl, branch, commitSha, mergeRequestIid } =
                parsed.data
            // GitLab merge-request pipelines target `refs/merge-requests/<iid>/head`.
            const resolvedBranch =
                branch ??
                (mergeRequestIid
                    ? `refs/merge-requests/${String(mergeRequestIid)}/head`
                    : 'main')

            const isValidRepository =
                yield* this.git.validateRepository(repositoryUrl)
            if (!isValidRepository) {
                return yield* new RuntimeInvalid({
                    reason: `GitLab repository '${repositoryUrl}' is not accessible`,
                })
            }

            return gitlabSourceCheckoutContextSchema.parse({
                provider: 'gitlab',
                repositoryUrl,
                branch: resolvedBranch,
                ...(commitSha ? { commitSha } : {}),
                ...(mergeRequestIid ? { mergeRequestIid } : {}),
            })
        })
    }
}

export class GitlabSourceProvider extends Context.Service<
    GitlabSourceProvider,
    CodeProviderShape
>()('runtime/GitlabSourceProvider') {
    static readonly live = GitlabSourceProviderImpl
}
