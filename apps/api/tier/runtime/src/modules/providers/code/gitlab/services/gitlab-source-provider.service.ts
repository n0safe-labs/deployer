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
import { GitlabCredentials } from './gitlab-credentials.service'

const gitlabSourceContextSchema = z.object({
    repositoryUrl: z.string().min(1),
    branch: z.string().min(1).optional(),
    commitSha: z.string().min(1).optional(),
    mergeRequestIid: z.number().int().positive().optional(),
})

/** The gitlab provider over its git port and the stored account token. */
export class GitlabSourceProviderImpl implements CodeProviderShape {
    readonly sourceType = 'gitlab'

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

            // A private repository cannot answer an anonymous `ls-remote`, so reachability is
            // proven WITH the account token when one exists (a default-branch read is the same
            // probe `ls-remote` performs). A public one keeps the plain check.
            const credentials = yield* GitlabCredentials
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
                            ? `GitLab repository '${repositoryUrl}' is not accessible. If it is private, add a GitLab account for its host under Providers → Code.`
                            : `GitLab repository '${repositoryUrl}' is not accessible with the stored GitLab account token`,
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
