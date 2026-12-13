import { Logger } from '@nestjs/common'
import { Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'
import {
    DATABASE_SERVICE_SUPERVISOR_ID,
    makeDatabaseServiceSupervisor,
} from '@deployer/platform-supervisors'

import { EnvService } from '../../../../../config/env/env.module'
import {
    buildSupervisor,
    type SupervisorEventBusFacade,
    type SupervisorRegistration,
} from '../../../supervision/index'

import type { ManagedServicesShape } from '../../../managed-services'

export { DATABASE_SERVICE_SUPERVISOR_ID }

export type DatabaseServiceSupervisorDeps = {
    readonly engine: DockerEngineShape
    readonly env: EnvService
    readonly managed: ManagedServicesShape
    readonly bus: SupervisorEventBusFacade
}

/** Instance names from `MANAGED_DATABASE_INSTANCES` ("db-a,db-b"), trimmed and without duplicates. */
const desiredInstances = (managed: ManagedServicesShape): string[] => {
    const raw = managed.configFor('database').instances ?? ''
    return [
        ...new Set(
            raw
                .split(',')
                .map((name) => name.trim())
                .filter(Boolean)
        ),
    ]
}

/** The scaled Postgres instances' supervisor; registers only when this deployment owns them and some are configured. */
export function makeDatabaseServiceRegistration({
    engine,
    env,
    managed,
    bus,
}: DatabaseServiceSupervisorDeps): SupervisorRegistration {
    const logger = new Logger('DatabaseServiceSupervisor')
    const databaseService = makeDatabaseServiceSupervisor({
        engine,
        logger,
        config: {
            instances: () => desiredInstances(managed),
            prefix: () => env.get('DEPLOYER_PREFIX'),
            runtimeOverride: () => process.env.SUPERVISOR_RUNTIME,
            settings: () => managed.configFor('database'),
        },
    })
    return {
        supervisor: buildSupervisor(
            databaseService.spec,
            bus,
            'DatabaseServiceSupervisor'
        ),
        activate: Effect.sync(() => {
            if (desiredInstances(managed).length === 0) {
                logger.log(
                    'No database service instances configured (MANAGED_DATABASE_INSTANCES) — supervisor not registered'
                )
                return null
            }
            return {}
        }),
    }
}
