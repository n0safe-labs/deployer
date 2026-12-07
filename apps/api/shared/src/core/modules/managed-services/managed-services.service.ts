import { Logger } from '@nestjs/common'
import { Context } from 'effect'

import {
    splitManagedEnv,
    type ManagedServiceName,
    type ManagedServicesEnv,
} from '@deployer/env'

import type { EnvService } from '../../../config/env/env.module'

/**
 * Who owns a managed platform process.
 *
 * `deployment` is compose/operator ownership (`MANAGED_<SERVICE>_ENABLED=true`);
 * `platform` is the swarm path. A discriminated union, not a boolean, so every
 * selection site is exhaustive and readable.
 */
export type ManagedRuntime = 'deployment' | 'platform'

/** The flat env variable behind each managed service. */
export const MANAGED_SERVICE_ENV_VAR = {
    globalDb: 'MANAGED_GLOBAL_DB_ENABLED',
    redis: 'MANAGED_REDIS_ENABLED',
    localDb: 'MANAGED_LOCAL_DB_ENABLED',
    traefik: 'MANAGED_TRAEFIK_ENABLED',
    database: 'MANAGED_DATABASE_ENABLED',
} as const satisfies Record<ManagedServiceName, string>

export type ManagedServicesShape = {
    /** The owner of one managed process. */
    readonly runtimeFor: (service: ManagedServiceName) => ManagedRuntime
    /** True when the deployment owns the process. */
    readonly isDeployment: (service: ManagedServiceName) => boolean
    /** The split `MANAGED_<SERVICE>_*` block, so callers never re-parse env. */
    readonly configFor: <K extends ManagedServiceName>(
        service: K
    ) => ManagedServicesEnv[K]
    /** The env variable that decided this service's runtime. */
    readonly envVarFor: (service: ManagedServiceName) => string
    /** True when compose owns ingress, Redis and the local SQLite file. */
    readonly isFullyManaged: () => boolean
}

/**
 * The one place the flat `MANAGED_*` flags are parsed.
 *
 * A `Context.Service` like the rest of the platform services, so it is a typed
 * Effect tag in consumers and a normal provider in the Nest module. It holds no
 * Effect state beyond the parsed config, so its methods are synchronous.
 */
export class ManagedServices extends Context.Service<
    ManagedServices,
    ManagedServicesShape
>()('shared/ManagedServices') {
    static readonly live = class ManagedServicesImpl implements ManagedServicesShape {
        private readonly logger = new Logger('ManagedServices')
        private readonly managed: ManagedServicesEnv

        constructor(env: EnvService) {
            this.managed = splitManagedEnv(env)
            this.logger.log(
                `managed services: ${(
                    Object.keys(MANAGED_SERVICE_ENV_VAR) as ManagedServiceName[]
                )
                    .map((service) => `${service}=${this.runtimeFor(service)}`)
                    .join(', ')}`
            )
        }

        runtimeFor(service: ManagedServiceName): ManagedRuntime {
            return this.managed[service].enabled ? 'deployment' : 'platform'
        }

        isDeployment(service: ManagedServiceName): boolean {
            return this.managed[service].enabled
        }

        configFor<K extends ManagedServiceName>(
            service: K
        ): ManagedServicesEnv[K] {
            return this.managed[service]
        }

        envVarFor(service: ManagedServiceName): string {
            return MANAGED_SERVICE_ENV_VAR[service]
        }

        isFullyManaged(): boolean {
            return (['traefik', 'redis', 'localDb'] as const).every((service) =>
                this.isDeployment(service)
            )
        }
    }
}
