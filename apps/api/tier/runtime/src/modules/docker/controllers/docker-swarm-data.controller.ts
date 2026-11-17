import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { requireAuth, requirePlatformRole } from '@deployer/shared/core/modules/auth/orpc/middlewares'
import { dockerContract } from '@deployer/runtime-contracts'

import { SwarmDataService } from '../domains/swarm/swarm-data.service'

import { Container } from './docker.resources'

/** Writing a cluster secret is an operational act, not a read: same gate as container mutations. */
const SWARM_DATA_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

@Controller()
export class DockerSwarmDataController {
    @Implement(dockerContract.swarmData.list)
    list() {
        return procedure(dockerContract.swarmData.list)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const swarmData = yield* SwarmDataService
                return yield* swarmData.list(input.query.kind)
            })
    }

    @Implement(dockerContract.swarmData.create)
    create() {
        return procedure(dockerContract.swarmData.create)
            .use(requireAuth())
            .use(accessRequired(Container.can('write')))
            .use(requirePlatformRole(SWARM_DATA_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const swarmData = yield* SwarmDataService
                return {
                    status: 201,
                    body: yield* swarmData.create(input),
                }
            })
    }

    @Implement(dockerContract.swarmData.remove)
    remove() {
        return procedure(dockerContract.swarmData.remove)
            .use(requireAuth())
            .use(accessRequired(Container.can('write')))
            .use(requirePlatformRole(SWARM_DATA_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const swarmData = yield* SwarmDataService
                yield* swarmData.remove(input.kind, input.name)
                return {
                    status: 201,
                    body: { ok: true as const },
                }
            })
    }

    @Implement(dockerContract.swarmData.rotate)
    rotate() {
        return procedure(dockerContract.swarmData.rotate)
            .use(requireAuth())
            .use(accessRequired(Container.can('write')))
            .use(requirePlatformRole(SWARM_DATA_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const swarmData = yield* SwarmDataService
                return {
                    status: 201,
                    body: yield* swarmData.rotate(input),
                }
            })
    }

    @Implement(dockerContract.swarmData.mount)
    mount() {
        return procedure(dockerContract.swarmData.mount)
            .use(requireAuth())
            .use(accessRequired(Container.can('write')))
            .use(requirePlatformRole(SWARM_DATA_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const swarmData = yield* SwarmDataService
                return {
                    status: 201,
                    body: yield* swarmData.mount(input),
                }
            })
    }

    @Implement(dockerContract.swarmData.unmount)
    unmount() {
        return procedure(dockerContract.swarmData.unmount)
            .use(requireAuth())
            .use(accessRequired(Container.can('write')))
            .use(requirePlatformRole(SWARM_DATA_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const swarmData = yield* SwarmDataService
                return {
                    status: 201,
                    body: yield* swarmData.unmount(input),
                }
            })
    }
}
