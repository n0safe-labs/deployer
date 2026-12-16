import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { dockerContract } from '@deployer/runtime-contracts'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { DockerNetworkOpsService } from '../domains/networks/docker-networks-ops.service'

import { Container } from './docker.resources'

/** Network mutations are an operational act: a viewer keeps the reads, never the controls. */
const DOCKER_NETWORK_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

@Controller()
export class DockerNetworksController {
    @Implement(dockerContract.networks.create)
    create() {
        return procedure(dockerContract.networks.create)
            .use(requireAuth())
            .use(accessRequired(Container.can('write')))
            .use(requirePlatformRole(DOCKER_NETWORK_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ops = yield* DockerNetworkOpsService
                return {
                    status: 201,
                    body: yield* ops.create(input),
                }
            })
    }

    @Implement(dockerContract.networks.remove)
    remove() {
        return procedure(dockerContract.networks.remove)
            .use(requireAuth())
            .use(accessRequired(Container.can('write')))
            .use(requirePlatformRole(DOCKER_NETWORK_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ops = yield* DockerNetworkOpsService
                yield* ops.remove(input)
                return { status: 201, body: { ok: true as const } }
            })
    }

    @Implement(dockerContract.networks.connect)
    connect() {
        return procedure(dockerContract.networks.connect)
            .use(requireAuth())
            .use(accessRequired(Container.can('write')))
            .use(requirePlatformRole(DOCKER_NETWORK_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ops = yield* DockerNetworkOpsService
                yield* ops.connect(input)
                return { status: 201, body: { ok: true as const } }
            })
    }

    @Implement(dockerContract.networks.disconnect)
    disconnect() {
        return procedure(dockerContract.networks.disconnect)
            .use(requireAuth())
            .use(accessRequired(Container.can('write')))
            .use(requirePlatformRole(DOCKER_NETWORK_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ops = yield* DockerNetworkOpsService
                yield* ops.disconnect(input)
                return { status: 201, body: { ok: true as const } }
            })
    }
}
