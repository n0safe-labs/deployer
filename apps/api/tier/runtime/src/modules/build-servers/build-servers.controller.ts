import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { buildServerContract } from '@deployer/runtime-contracts'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { BuildServers } from './build-server.service'
import { BuildServerSettings } from './build-servers.resources'

/**
 * Registering a remote build daemon is an operational act: its TLS key can
 * build arbitrary images in the operator's name. Reads need `settings:read`
 * from `platform-read`; writes and the live test need `settings:manage` from
 * `platform-admin`, on top of the platform role gate below.
 */
const BUILD_SERVER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

@Controller()
export class BuildServersController {
    @Implement(buildServerContract.get)
    get() {
        return procedure(buildServerContract.get)
            .use(requireAuth())
            .use(accessRequired(BuildServerSettings.can('read')))
            .effect(function* () {
                const buildServers = yield* BuildServers
                return yield* buildServers.get()
            })
    }

    @Implement(buildServerContract.update)
    update() {
        return procedure(buildServerContract.update)
            .use(requireAuth())
            .use(accessRequired(BuildServerSettings.can('manage')))
            .use(requirePlatformRole([...BUILD_SERVER_OPERATOR_ROLES]))
            .effect(function* ({ input, context }) {
                const buildServers = yield* BuildServers
                return yield* buildServers.update(input, context.auth.user.id)
            })
    }

    @Implement(buildServerContract.test)
    test() {
        return procedure(buildServerContract.test)
            .use(requireAuth())
            .use(accessRequired(BuildServerSettings.can('manage')))
            .use(requirePlatformRole([...BUILD_SERVER_OPERATOR_ROLES]))
            .effect(function* () {
                const buildServers = yield* BuildServers
                return yield* buildServers.test()
            })
    }

    @Implement(buildServerContract.status)
    status() {
        return procedure(buildServerContract.status)
            .use(requireAuth())
            .use(accessRequired(BuildServerSettings.can('read')))
            .effect(function* () {
                const buildServers = yield* BuildServers
                return yield* buildServers.status()
            })
    }
}
