import { Logger } from '@nestjs/common'
import { Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'
import {
    makeRedisSupervisor,
    PLATFORM_REDIS_SUPERVISOR_ID,
    type RedisSupervisor,
} from '@deployer/platform-supervisors'

import { EnvService } from '../../../../../config/env/env.module'
import {
    buildSupervisor,
    type SupervisorEventBusFacade,
    type SupervisorRegistration,
} from '../../../supervision/index'

import type { ManagedServicesShape } from '../../../managed-services'

export { PLATFORM_REDIS_SUPERVISOR_ID }

export type RedisSupervisorDeps = {
    readonly engine: DockerEngineShape
    readonly env: EnvService
    readonly managed: ManagedServicesShape
    readonly bus: SupervisorEventBusFacade
}

/**
 * The platform Redis supervisor. What it does (wire a compose-managed Redis to the overlay, or run one
 * replicated swarm service) is `@deployer/platform-supervisors`; this supplies the engine and the
 * environment, and always registers: managed links networks, swarm reconciles the service.
 */
export function makeRedisRegistration({
    engine,
    env,
    managed,
    bus,
}: RedisSupervisorDeps): {
    readonly registration: SupervisorRegistration
    readonly redis: RedisSupervisor
} {
    const logger = new Logger('RedisSupervisor')
    const redis = makeRedisSupervisor({
        engine,
        logger,
        config: {
            prefix: () => env.get('DEPLOYER_PREFIX'),
            image: () => env.get('DEPLOYER_REDIS_IMAGE'),
            password: () => env.get('DEPLOYER_REDIS_PASSWORD'),
            managed: () => managed.configFor('redis'),
            runtimeOverride: () => process.env.SUPERVISOR_RUNTIME,
        },
    })
    return {
        redis,
        registration: {
            supervisor: buildSupervisor(redis.spec, bus, 'RedisSupervisor'),
            activate: Effect.sync(() => {
                const { runtime, reason } = redis.resolveRuntime()
                logger.log(
                    `Redis supervisor registering — runtime=${runtime} (${reason})`
                )
                return {}
            }),
        },
    }
}
