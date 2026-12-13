/**
 * Gitea Repository Browsing Controller
 *
 * Lists the repositories a stored account can read, and their branches and
 * tags, for the create-service source picker. One call is one bounded Gitea
 * page (`limit` <= 50); `nextPage` is how the caller asks for more.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { providersContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Registry } from '@/core/access/fleet.resources'
import { FleetInvalid, FleetNotFound } from '@/core/fleet.errors'

import { GiteaAppsStore } from '../repositories/gitea-apps.repository'
import { GiteaApi } from '../services/gitea-api/gitea-api.service'

const CODE_READ_ROLES = ['superAdmin', 'admin', 'operator']

/**
 * The account a browse call reads with: the named one, else the first active
 * account. A named account that is inactive is refused rather than quietly
 * swapped for another, so the picker cannot show repositories the operator
 * thought they had disabled.
 */
const resolveAccount = (accountId: string | undefined) =>
    Effect.gen(function* () {
        const apps = yield* GiteaAppsStore
        if (accountId !== undefined && accountId !== '') {
            const account = yield* apps.findById(accountId)
            if (!account) {
                return yield* new FleetNotFound({
                    reason: `Gitea account '${accountId}' not found`,
                })
            }
            if (!account.isActive) {
                return yield* new FleetInvalid({
                    reason: `Gitea account '${account.name}' is inactive`,
                })
            }
            return account
        }
        const account = yield* apps.findFirstActive()
        if (!account) {
            return yield* new FleetInvalid({
                reason: 'No active Gitea account is configured',
            })
        }
        return account
    })

@Controller()
export class GiteaRepositoriesController {
    @Implement(providersContract.code.gitea.listRepos)
    listRepos() {
        return procedure(providersContract.code.gitea.listRepos)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* ({ input }) {
                const query = input.query ?? {}
                const account = yield* resolveAccount(query.accountId)
                const api = yield* GiteaApi
                const page = yield* api.listRepositories({
                    url: account.url,
                    accessToken: account.accessToken,
                    ...(query.page === undefined ? {} : { page: query.page }),
                    ...(query.limit === undefined
                        ? {}
                        : { limit: query.limit }),
                })
                return {
                    accountId: account.id,
                    repos: page.items,
                    page: page.page,
                    limit: page.limit,
                    nextPage: page.nextPage,
                    truncated: page.truncated,
                }
            })
    }

    @Implement(providersContract.code.gitea.listBranches)
    listBranches() {
        return procedure(providersContract.code.gitea.listBranches)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* ({ input }) {
                const query = input.query ?? {}
                const account = yield* resolveAccount(query.accountId)
                const api = yield* GiteaApi
                const page = yield* api.listBranches({
                    url: account.url,
                    accessToken: account.accessToken,
                    owner: input.params.owner,
                    repo: input.params.repo,
                    ...(query.page === undefined ? {} : { page: query.page }),
                    ...(query.limit === undefined
                        ? {}
                        : { limit: query.limit }),
                })
                return {
                    accountId: account.id,
                    owner: input.params.owner,
                    repo: input.params.repo,
                    branches: page.items,
                    page: page.page,
                    limit: page.limit,
                    nextPage: page.nextPage,
                    truncated: page.truncated,
                }
            })
    }

    @Implement(providersContract.code.gitea.listTags)
    listTags() {
        return procedure(providersContract.code.gitea.listTags)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* ({ input }) {
                const query = input.query ?? {}
                const account = yield* resolveAccount(query.accountId)
                const api = yield* GiteaApi
                const page = yield* api.listTags({
                    url: account.url,
                    accessToken: account.accessToken,
                    owner: input.params.owner,
                    repo: input.params.repo,
                    ...(query.page === undefined ? {} : { page: query.page }),
                    ...(query.limit === undefined
                        ? {}
                        : { limit: query.limit }),
                })
                return {
                    accountId: account.id,
                    owner: input.params.owner,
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
