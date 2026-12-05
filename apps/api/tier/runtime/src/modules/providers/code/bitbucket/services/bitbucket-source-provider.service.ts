import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type { DeploymentSourceCheckoutContext } from '@deployer/contracts-entities'
import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { RuntimeInvalid } from '../../../../../core/runtime.errors'
import { SourceGitPort } from '../../../providers.ports'
import {
    matchesSourceType,
    type CodeProviderShape,
} from '../../shared/code-provider.interface'
import {
    bitbucketSourceCheckoutContextSchema,
    type BitbucketSourceCheckoutContext,
} from '../schemas/bitbucket-source-checkout.schema'

import { BitbucketCredentials } from './bitbucket-credentials.service'

const bitbucketSourceContextSchema = z.object({
    repositoryUrl: z.string().min(1),
    branch: z.string().min(1).optional(),
    commitSha: z.string().min(1).optional(),
    pullRequestId: z.number().int().positive().optional(),
})

/** `refs/pull-requests/<id>/from|merge` → the pull request id. */
function pullRequestIdOf(ref: string): number | undefined {
    const match = /^refs\/pull-requests\/(\d+)\/(?:from|merge)$/.exec(ref)
    if (match === null) return undefined
    const id = Number(match[1])
    return Number.isInteger(id) && id > 0 ? id : undefined
}

/** The bitbucket provider over its git port and the stored workspace credential. */
export class BitbucketSourceProviderImpl implements CodeProviderShape {
    readonly sourceType = 'bitbucket'

    resolveSourceCheckout(
        input: DeploymentTriggerInput
    ): ReturnType<CodeProviderShape['resolveSourceCheckout']> {
        // `BitbucketCredentials` joins the shared `CodeProviderRequirements` union
        // in the wiring step; the cast keeps this provider in new files until
        // the Gitea/Bitbucket registrations land together.
        const resolve = Effect.gen({ self: this }, function* () {
            if (!matchesSourceType(this.sourceType, input)) {
                return null
            }
            const source = input.source
            const sourceType: string | undefined = source?.sourceType
            // `bitbucket` joins the runtime contract's source union in the wiring
            // step; until then the provider still answers a relayed trigger.
            if (source === undefined || sourceType !== 'bitbucket') {
                return null
            }

            const sourceRecord = source as unknown as Record<string, unknown>
            const parsed = bitbucketSourceContextSchema.safeParse({
                repositoryUrl: sourceRecord.repositoryUrl,
                branch:
                    typeof sourceRecord.branch === 'string'
                        ? sourceRecord.branch
                        : undefined,
                commitSha:
                    typeof sourceRecord.commitSha === 'string'
                        ? sourceRecord.commitSha
                        : undefined,
                pullRequestId:
                    typeof sourceRecord.pullRequestId === 'number'
                        ? sourceRecord.pullRequestId
                        : undefined,
            })
            if (!parsed.success) {
                return yield* new RuntimeInvalid({
                    reason: 'Bitbucket source requires source.repositoryUrl',
                })
            }

            const { repositoryUrl, branch, commitSha } = parsed.data
            const pullRequestId =
                parsed.data.pullRequestId ??
                (branch === undefined ? undefined : pullRequestIdOf(branch))

            // A private repository cannot answer an anonymous `ls-remote`, so the
            // reachability probe runs WITH the workspace credential when one
            // exists. The same call detects the default branch: no ref is guessed.
            const credentials = yield* BitbucketCredentials
            const git = yield* SourceGitPort
            const credential = yield* credentials.forRepository(repositoryUrl)
            const defaultBranch = yield* git.resolveDefaultBranch(
                repositoryUrl,
                credential ?? undefined
            )
            if (defaultBranch === null) {
                return yield* new RuntimeInvalid({
                    reason:
                        credential === null
                            ? `Bitbucket repository '${repositoryUrl}' is not accessible. If it is private, add a Bitbucket account for its workspace under Providers → Code.`
                            : `Bitbucket repository '${repositoryUrl}' is not accessible with the stored Bitbucket account credential`,
                })
            }

            const resolvedBranch =
                branch ??
                (pullRequestId !== undefined
                    ? `refs/pull-requests/${String(pullRequestId)}/from`
                    : defaultBranch)

            const checkout: BitbucketSourceCheckoutContext =
                bitbucketSourceCheckoutContextSchema.parse({
                    provider: 'bitbucket',
                    repositoryUrl,
                    branch: resolvedBranch,
                    ...(commitSha ? { commitSha } : {}),
                    ...(pullRequestId !== undefined ? { pullRequestId } : {}),
                })
            // The shared checkout union gains the `bitbucket` arm in the wiring
            // step; the one widening happens here so the provider still compiles
            // while both providers land in parallel.
            return checkout as unknown as DeploymentSourceCheckoutContext
        })
        return resolve as unknown as ReturnType<
            CodeProviderShape['resolveSourceCheckout']
        >
    }
}

export class BitbucketSourceProvider extends Context.Service<
    BitbucketSourceProvider,
    CodeProviderShape
>()('runtime/BitbucketSourceProvider') {
    static readonly live = BitbucketSourceProviderImpl
}
