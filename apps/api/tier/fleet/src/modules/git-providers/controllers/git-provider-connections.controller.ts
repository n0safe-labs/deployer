/**
 * C06 — git-provider connections.
 *
 * One controller for the credential surface: list/get read the view (never a
 * secret), create/update store a credential and immediately probe it, and the
 * repository/branch/webhook operations run through the provider client. Reads
 * and probes are operational; storing or removing a credential is a platform
 * administrator act.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { gitProvidersContract } from '@deployer/fleet-contracts/modules/git-providers/index'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Registry } from '@/core/access/fleet.resources'

import { GitProviderConnectionsService } from '../services/git-provider-connections/git-provider-connections.service'

/** Mirrors the GitHub accounts controller: the wizard needs reads for every project member. */
const CODE_READ_ROLES = ['superAdmin', 'admin', 'operator']
const CODE_ADMIN_ROLES = ['superAdmin', 'admin']

@Controller()
export class GitProviderConnectionsController {
    @Implement(gitProvidersContract.connections.list)
    list() {
        return procedure(gitProvidersContract.connections.list)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* () {
                const connections = yield* GitProviderConnectionsService
                return { connections: yield* connections.list() }
            })
    }

    @Implement(gitProvidersContract.connections.get)
    get() {
        return procedure(gitProvidersContract.connections.get)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* ({ input }) {
                const connections = yield* GitProviderConnectionsService
                return yield* connections.get(input.params.id)
            })
    }

    @Implement(gitProvidersContract.connections.create)
    create() {
        return procedure(gitProvidersContract.connections.create)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input, context }) {
                const connections = yield* GitProviderConnectionsService
                return yield* connections.create(input, context.auth.user.id)
            })
    }

    @Implement(gitProvidersContract.connections.update)
    update() {
        return procedure(gitProvidersContract.connections.update)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const connections = yield* GitProviderConnectionsService
                return yield* connections.update(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(gitProvidersContract.connections.probe)
    probe() {
        return procedure(gitProvidersContract.connections.probe)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* ({ input }) {
                const connections = yield* GitProviderConnectionsService
                return yield* connections.probe(input.params.id)
            })
    }

    @Implement(gitProvidersContract.connections.remove)
    remove() {
        return procedure(gitProvidersContract.connections.remove)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const connections = yield* GitProviderConnectionsService
                return yield* connections.remove(input.params.id)
            })
    }

    @Implement(gitProvidersContract.connections.repositories)
    repositories() {
        return procedure(gitProvidersContract.connections.repositories)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* ({ input }) {
                const connections = yield* GitProviderConnectionsService
                return yield* connections.listRepositories(
                    input.params.id,
                    input.query ?? {}
                )
            })
    }

    @Implement(gitProvidersContract.connections.branches)
    branches() {
        return procedure(gitProvidersContract.connections.branches)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* ({ input }) {
                const connections = yield* GitProviderConnectionsService
                return {
                    branches: yield* connections.listBranches(
                        input.params.id,
                        input.params.owner,
                        input.params.repository
                    ),
                }
            })
    }

    @Implement(gitProvidersContract.connections.registerWebhook)
    registerWebhook() {
        return procedure(gitProvidersContract.connections.registerWebhook)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const connections = yield* GitProviderConnectionsService
                return yield* connections.registerWebhook(
                    input.params.id,
                    input.body.repositoryFullName
                )
            })
    }
}
