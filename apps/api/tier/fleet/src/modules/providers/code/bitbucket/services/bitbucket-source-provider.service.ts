import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { attemptSync } from '@/core/effects'
import { FleetInvalid } from '@/core/fleet.errors'
import { Git } from '@/core/ports/git.port'

import type { DeploymentSourceCheckoutContext } from '../../../base/source-provider.interface'
import type { CodeProvider } from '../../shared/code-provider.interface'

const bitbucketSourceContextSchema = z.object({
    repositoryUrl: z.string().min(1),
    branch: z.string().min(1).optional(),
    commitSha: z.string().min(1).optional(),
    pullRequestId: z.number().int().positive().optional(),
})

/** Fleets's own checkout view of a Bitbucket Cloud repository. */
const bitbucketSourceCheckoutContextSchema = z.object({
    provider: z.literal('bitbucket'),
    repositoryUrl: z.string().min(1),
    branch: z.string().min(1),
    commitSha: z.string().min(1).optional(),
    pullRequestId: z.number().int().positive().optional(),
})

/**
 * The provider for a Bitbucket Cloud repository: validates it is reachable,
 * then names the ref to check out. A pull request trigger passes
 * `refs/pull-requests/<id>/from` as the branch, so the ref is used verbatim.
 */
export type BitbucketSourceProviderServiceShape = CodeProvider

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class BitbucketSourceProviderService extends Context.Service<
    BitbucketSourceProviderService,
    BitbucketSourceProviderServiceShape
>()('fleet/BitbucketSourceProviderService') {
    static readonly live = class BitbucketSourceProviderServiceImpl implements BitbucketSourceProviderServiceShape {
        resolveSourceCheckout(
            input: DeploymentTriggerInput
        ): ReturnType<
            BitbucketSourceProviderServiceShape['resolveSourceCheckout']
        > {
            return Effect.gen(function* () {
                const source = input.source
                const sourceType: string | undefined = source?.sourceType
                // `bitbucket` joins the runtime contract's source union in the wiring
                // step; until then the provider still answers for a relayed trigger.
                if (source === undefined || sourceType !== 'bitbucket') {
                    return null
                }
                const sourceRecord = source as unknown as Record<
                    string,
                    unknown
                >
                const sourceBranch =
                    typeof sourceRecord.branch === 'string'
                        ? sourceRecord.branch
                        : undefined
                const sourceCommitSha =
                    typeof sourceRecord.commitSha === 'string'
                        ? sourceRecord.commitSha
                        : undefined
                const sourcePullRequestId =
                    typeof sourceRecord.pullRequestId === 'number' &&
                    Number.isInteger(sourceRecord.pullRequestId) &&
                    sourceRecord.pullRequestId > 0
                        ? sourceRecord.pullRequestId
                        : undefined

                const parsed = bitbucketSourceContextSchema.safeParse({
                    repositoryUrl: sourceRecord.repositoryUrl,
                    branch: sourceBranch,
                    commitSha: sourceCommitSha,
                    pullRequestId: sourcePullRequestId,
                })
                if (!parsed.success) {
                    return yield* new FleetInvalid({
                        reason: 'Bitbucket source requires source.repositoryUrl',
                    })
                }

                const { repositoryUrl, branch, commitSha, pullRequestId } =
                    parsed.data
                // A Bitbucket pull request head is `refs/pull-requests/<id>/from`.
                const resolvedBranch =
                    branch ??
                    (pullRequestId !== undefined
                        ? `refs/pull-requests/${String(pullRequestId)}/from`
                        : 'main')

                const git = yield* Git
                const isValidRepository =
                    yield* git.validateRepository(repositoryUrl)
                if (!isValidRepository) {
                    return yield* new FleetInvalid({
                        reason: `Bitbucket repository '${repositoryUrl}' is not accessible`,
                    })
                }

                return yield* attemptSync(
                    () =>
                        bitbucketSourceCheckoutContextSchema.parse({
                            provider: 'bitbucket',
                            repositoryUrl,
                            branch: resolvedBranch,
                            ...(commitSha ? { commitSha } : {}),
                            ...(pullRequestId !== undefined
                                ? { pullRequestId }
                                : {}),
                        }) as unknown as DeploymentSourceCheckoutContext
                )
            })
        }
    }
}
