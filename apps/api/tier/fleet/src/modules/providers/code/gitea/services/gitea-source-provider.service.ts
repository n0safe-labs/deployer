import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { attemptSync } from '@deployer/shared/core/utils/effects'
import { FleetInvalid } from '@/core/fleet.errors'
import { Git } from '@/core/ports/git.port'

import { giteaSourceCheckoutContextSchema } from '../../../base/source-provider.interface'

import type { CodeProvider } from '../../shared/code-provider.interface'

const giteaSourceContextSchema = z.object({
    repositoryUrl: z.string().min(1),
    branch: z.string().min(1).optional(),
    commitSha: z.string().min(1).optional(),
    pullRequestNumber: z.number().int().positive().optional(),
})

/** The provider for a Gitea repository: validates it is reachable, then names the ref to check out. */
export type GiteaSourceProviderServiceShape = CodeProvider

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class GiteaSourceProviderService extends Context.Service<
    GiteaSourceProviderService,
    GiteaSourceProviderServiceShape
>()('fleet/GiteaSourceProviderService') {
    static readonly live = class GiteaSourceProviderServiceImpl implements GiteaSourceProviderServiceShape {
        resolveSourceCheckout(
            input: DeploymentTriggerInput
        ): ReturnType<
            GiteaSourceProviderServiceShape['resolveSourceCheckout']
        > {
            return Effect.gen(function* () {
                const source = input.source
                if (source?.sourceType !== 'gitea') return null

                const parsed = giteaSourceContextSchema.safeParse({
                    repositoryUrl: source.repositoryUrl,
                    branch: source.branch,
                    commitSha: source.commitSha,
                    pullRequestNumber: source.pullRequestNumber,
                })
                if (!parsed.success) {
                    return yield* new FleetInvalid({
                        reason: 'Gitea source requires source.repositoryUrl',
                    })
                }

                const { repositoryUrl, branch, commitSha, pullRequestNumber } =
                    parsed.data
                // Gitea exposes a pull request's head as `refs/pull/<number>/head`,
                // GitHub-compatible and present on the base repository.
                const resolvedBranch =
                    branch ??
                    (pullRequestNumber
                        ? `refs/pull/${String(pullRequestNumber)}/head`
                        : 'main')

                const git = yield* Git
                const isValidRepository =
                    yield* git.validateRepository(repositoryUrl)
                if (!isValidRepository) {
                    return yield* new FleetInvalid({
                        reason: `Gitea repository '${repositoryUrl}' is not accessible. If it is private, add a Gitea account for its host under Providers → Code.`,
                    })
                }

                return yield* attemptSync(() =>
                    giteaSourceCheckoutContextSchema.parse({
                        provider: 'gitea',
                        repositoryUrl,
                        branch: resolvedBranch,
                        ...(commitSha ? { commitSha } : {}),
                        ...(pullRequestNumber ? { pullRequestNumber } : {}),
                    })
                )
            })
        }
    }
}
