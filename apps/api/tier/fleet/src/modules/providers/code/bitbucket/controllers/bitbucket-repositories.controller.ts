/**
 * Bitbucket Cloud Repository Browsing Controller
 *
 * Lists the workspaces/repositories a stored account can read, and their
 * branches and tags, for the create-service source picker. One call is one
 * bounded Bitbucket page (`limit` <= 100); `nextPage` is how the caller asks
 * for more.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { bitbucketCodeProviderContract } from '@deployer/fleet-contracts/modules/providers/code/bitbucket/contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Registry } from '@/core/access/fleet.resources'
import { FleetInvalid, FleetNotFound } from '@/core/fleet.errors'

import {
    BitbucketAppsStore,
    normalizeBitbucketWorkspace,
} from '../repositories/bitbucket-apps.repository'
import { BitbucketApi } from '../services/bitbucket-api/bitbucket-api.service'

import type { BitbucketAccountCredentials } from '../services/bitbucket-api/bitbucket-api.client'

const CODE_READ_ROLES = ['superAdmin', 'admin', 'operator']

/**
 * The account a browse call reads with: the named one, else the first active
 * account. A named account that is inactive is refused rather than quietly
 * swapped for another, so the picker cannot show repositories the operator
 * thought they had disabled.
 */
const resolveAccount = (accountId: string | undefined) =>
    Effect.gen(function* () {
        const apps = yield* BitbucketAppsStore
        if (accountId !== undefined && accountId !== '') {
            const account = yield* apps.findById(accountId)
            if (!account) {
                return yield* new FleetNotFound({
                    reason: `Bitbucket account '${accountId}' not found`,
                })
            }
            if (!account.isActive) {
                return yield* new FleetInvalid({
                    reason: `Bitbucket account '${account.name}' is inactive`,
                })
            }
            return account
        }
        const account = yield* apps.findFirstActive()
        if (!account) {
            return yield* new FleetInvalid({
                reason: 'No active Bitbucket account is configured',
            })
        }
        return account
    })

function credentialsOf(account: {
    workspace: string
    username: string | null
    authType: string
    accessToken: string
}): BitbucketAccountCredentials {
    return {
        workspace: account.workspace,
        username: account.username,
        authType: account.authType,
        accessToken: account.accessToken,
    }
}

@Controller()
export class BitbucketRepositoriesController {
    @Implement(bitbucketCodeProviderContract.listWorkspaces)
    listWorkspaces() {
        return procedure(bitbucketCodeProviderContract.listWorkspaces)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* ({ input }) {
                const query = input.query ?? {}
                const account = yield* resolveAccount(query.accountId)
                const api = yield* BitbucketApi
                const page = yield* api.listWorkspaces({
                    account: credentialsOf(account),
                    ...(query.page === undefined ? {} : { page: query.page }),
                    ...(query.limit === undefined
                        ? {}
                        : { limit: query.limit }),
                })
                return {
                    accountId: account.id,
                    workspaces: page.items,
                    page: page.page,
                    limit: page.limit,
                    nextPage: page.nextPage,
                    truncated: page.truncated,
                }
            })
    }

    @Implement(bitbucketCodeProviderContract.listRepos)
    listRepos() {
        return procedure(bitbucketCodeProviderContract.listRepos)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* ({ input }) {
                const query = input.query ?? {}
                const account = yield* resolveAccount(query.accountId)
                const workspace =
                    query.workspace === undefined ||
                    query.workspace.trim() === ''
                        ? account.workspace
                        : normalizeBitbucketWorkspace(query.workspace)
                const api = yield* BitbucketApi
                const page = yield* api.listRepositories({
                    account: credentialsOf(account),
                    workspace,
                    ...(query.page === undefined ? {} : { page: query.page }),
                    ...(query.limit === undefined
                        ? {}
                        : { limit: query.limit }),
                })
                return {
                    accountId: account.id,
                    workspace,
                    repos: page.items,
                    page: page.page,
                    limit: page.limit,
                    nextPage: page.nextPage,
                    truncated: page.truncated,
                }
            })
    }

    @Implement(bitbucketCodeProviderContract.listBranches)
    listBranches() {
        return procedure(bitbucketCodeProviderContract.listBranches)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* ({ input }) {
                const query = input.query ?? {}
                const account = yield* resolveAccount(query.accountId)
                const workspace = normalizeBitbucketWorkspace(
                    input.params.workspace
                )
                const api = yield* BitbucketApi
                const page = yield* api.listBranches({
                    account: credentialsOf(account),
                    workspace,
                    repo: input.params.repo,
                    ...(query.page === undefined ? {} : { page: query.page }),
                    ...(query.limit === undefined
                        ? {}
                        : { limit: query.limit }),
                })
                return {
                    accountId: account.id,
                    workspace,
                    repo: input.params.repo,
                    branches: page.items,
                    page: page.page,
                    limit: page.limit,
                    nextPage: page.nextPage,
                    truncated: page.truncated,
                }
            })
    }

    @Implement(bitbucketCodeProviderContract.listTags)
    listTags() {
        return procedure(bitbucketCodeProviderContract.listTags)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* ({ input }) {
                const query = input.query ?? {}
                const account = yield* resolveAccount(query.accountId)
                const workspace = normalizeBitbucketWorkspace(
                    input.params.workspace
                )
                const api = yield* BitbucketApi
                const page = yield* api.listTags({
                    account: credentialsOf(account),
                    workspace,
                    repo: input.params.repo,
                    ...(query.page === undefined ? {} : { page: query.page }),
                    ...(query.limit === undefined
                        ? {}
                        : { limit: query.limit }),
                })
                return {
                    accountId: account.id,
                    workspace,
                    repo: input.params.repo,
                    tags: page.items,
                    page: page.page,
                    limit: page.limit,
                    nextPage: page.nextPage,
                    truncated: page.truncated,
                }
            })
    }
}
