import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { previewsBffContract } from '@deployer/bff-contracts/modules/previews'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { GitConnectionsService } from '../services/git-connections.service'

const DELEGATED =
    'fleet decides who may read or change a git provider connection, probe it, read its repositories and register its webhook; the BFF forwards the caller credentials'

/**
 * Git-provider connections for Settings → Integrations → Git.
 *
 * Every procedure is delegated. Fleet checks the caller's platform role and
 * owns the credential rules; this controller binds the contract and forwards
 * the input, so a refusal reaches the person unchanged.
 */
@Controller()
export class GitConnectionsController {
    @Implement(previewsBffContract.connections.list)
    list() {
        return procedure(previewsBffContract.connections.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const connections = yield* GitConnectionsService
                return yield* connections.list()
            })
    }

    @Implement(previewsBffContract.connections.get)
    get() {
        return procedure(previewsBffContract.connections.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const connections = yield* GitConnectionsService
                return yield* connections.get(input.params.id)
            })
    }

    @Implement(previewsBffContract.connections.create)
    create() {
        return procedure(previewsBffContract.connections.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const connections = yield* GitConnectionsService
                return yield* connections.create(input)
            })
    }

    @Implement(previewsBffContract.connections.update)
    update() {
        return procedure(previewsBffContract.connections.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const connections = yield* GitConnectionsService
                return yield* connections.update(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(previewsBffContract.connections.probe)
    probe() {
        return procedure(previewsBffContract.connections.probe)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const connections = yield* GitConnectionsService
                return yield* connections.probe(input.params.id)
            })
    }

    @Implement(previewsBffContract.connections.remove)
    remove() {
        return procedure(previewsBffContract.connections.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const connections = yield* GitConnectionsService
                return yield* connections.remove(input.params.id, input.body)
            })
    }

    @Implement(previewsBffContract.connections.repositories)
    repositories() {
        return procedure(previewsBffContract.connections.repositories)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const connections = yield* GitConnectionsService
                return yield* connections.repositories(
                    input.params.id,
                    input.query ?? {}
                )
            })
    }

    @Implement(previewsBffContract.connections.branches)
    branches() {
        return procedure(previewsBffContract.connections.branches)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const connections = yield* GitConnectionsService
                return yield* connections.branches(
                    input.params.id,
                    input.params.owner,
                    input.params.repository
                )
            })
    }

    @Implement(previewsBffContract.connections.registerWebhook)
    registerWebhook() {
        return procedure(previewsBffContract.connections.registerWebhook)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const connections = yield* GitConnectionsService
                return yield* connections.registerWebhook(
                    input.params.id,
                    input.body
                )
            })
    }
}
