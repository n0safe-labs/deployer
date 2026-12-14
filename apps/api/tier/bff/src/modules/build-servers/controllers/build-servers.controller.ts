import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { BuildServersService } from '../services/build-servers.service'

/** The daemon's TLS key can build arbitrary images in the operator's name. */
const BUILD_SERVER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

const READ_DELEGATED =
    'the runtime owns the sealed build-server configuration and the live probe; the BFF forwards the credentials'

const WRITE_DELEGATED =
    'the runtime owns the stored TLS material, the registry refusal and the probe; the BFF forwards the credentials and re-checks the platform role'

const contract = bffContract.buildServers

/**
 * `/settings/build-servers` — the remote Docker daemon builds run on.
 *
 * Reads are authenticated; saving the configuration and testing the connection
 * require a platform operator role on both sides of the boundary.
 */
@Controller()
export class BuildServersController {
    @Implement(contract.get)
    get() {
        return procedure(contract.get)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const buildServers = yield* BuildServersService
                return yield* buildServers.get()
            })
    }

    @Implement(contract.update)
    update() {
        return procedure(contract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...BUILD_SERVER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const buildServers = yield* BuildServersService
                return yield* buildServers.update(input)
            })
    }

    @Implement(contract.test)
    test() {
        return procedure(contract.test)
            .use(requireAuth())
            .use(requirePlatformRole([...BUILD_SERVER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* () {
                const buildServers = yield* BuildServersService
                return yield* buildServers.test()
            })
    }

    @Implement(contract.status)
    status() {
        return procedure(contract.status)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const buildServers = yield* BuildServersService
                return yield* buildServers.status()
            })
    }
}
