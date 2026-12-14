import { Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'
import {
    makeManagedWebSupervisor,
    PLATFORM_MANAGED_WEB_SUPERVISOR_ID,
} from '@deployer/platform-supervisors'

import { EnvService } from '../../../../../config/env/env.module'
import { HostnameService } from '../../../platform-ingress/services/hostname/hostname.service'
import {
    MANAGED_WEB_CONTAINER_BASE_NAME,
    platformTraefikContainerName,
} from '../../../platform-ingress/services/platform-names'
import {
    buildSupervisor,
    type SupervisorEventBusFacade,
    type SupervisorRegistration,
} from '../../../supervision/index'

import type { AppInstanceServiceShape } from '../../../platform-ingress/services/app-instance.service'
import type { PlatformConfigServiceShape } from '../../../platform-ingress/services/platform-config.service'

export { PLATFORM_MANAGED_WEB_SUPERVISOR_ID }

export type ManagedWebSupervisorDeps = {
    readonly engine: DockerEngineShape
    readonly env: EnvService
    readonly hostnameService: HostnameService
    readonly platformConfig: PlatformConfigServiceShape
    readonly appInstances: AppInstanceServiceShape
    readonly bus: SupervisorEventBusFacade
}

/**
 * The managed web (dashboard) supervisor. What it does (run the console as one swarm service while the
 * platform flag is on, check it is routed) is `@deployer/platform-supervisors`; this supplies the engine,
 * the environment, the hostnames, the flag and the app-instance service.
 */
export function makeManagedWebRegistration({
    engine,
    env,
    hostnameService,
    platformConfig,
    appInstances,
    bus,
}: ManagedWebSupervisorDeps): SupervisorRegistration {
    const managedWeb = makeManagedWebSupervisor({
        engine,
        config: {
            serviceName: () => {
                const prefix = env.get('DEPLOYER_PREFIX')
                return prefix === ''
                    ? MANAGED_WEB_CONTAINER_BASE_NAME
                    : `${MANAGED_WEB_CONTAINER_BASE_NAME}-${prefix}`
            },
            prefix: () => env.get('DEPLOYER_PREFIX'),
            image: () => env.get('MANAGED_WEB_APP_IMAGE'),
            // The LIVE environment first: `AuthModule` publishes the node's
            // platform secret there at boot (`process.env.AUTH_SECRET`), and this
            // accessor is synchronous, so the `EnvService` snapshot taken before
            // that would answer undefined on a first install. A configured value
            // still wins, because the module only sets it when it is absent.
            authSecret: () => {
                const live = process.env.AUTH_SECRET?.trim() ?? ''
                if (live !== '') return live
                const fromEnv = env.get('AUTH_SECRET')?.trim() ?? ''
                return fromEnv === '' ? undefined : fromEnv
            },
            apiPort: () => env.get('API_PORT'),
            ingressHost: () =>
                platformTraefikContainerName(env.get('DEPLOYER_PREFIX')),
            runtimeOverride: () => process.env.SUPERVISOR_RUNTIME,
            external: () => env.get('MANAGED_WEB_APP_EXTERNAL'),
            hostnames: {
                webHostname: () => hostnameService.webHostname(),
                webOrigin: () => hostnameService.webOrigin(),
                apiOrigin: () => hostnameService.apiOrigin(),
            },
            flagEnabled: platformConfig.isManagedWebAppEnabled(),
            appInstances: {
                mint: (label) =>
                    appInstances.create({ label, kind: 'managed' }),
                // Teardown kills trust immediately; a lookup that fails means there is nothing to revoke.
                revokeManaged: appInstances.findManaged().pipe(
                    Effect.catch(() => Effect.succeed(null)),
                    Effect.flatMap((managed) =>
                        managed === null
                            ? Effect.void
                            : appInstances
                                  .revoke(managed.id)
                                  .pipe(Effect.asVoid)
                    )
                ),
            },
        },
    })
    return {
        supervisor: buildSupervisor(
            managedWeb.spec,
            bus,
            'ManagedWebSupervisor'
        ),
        activate: Effect.succeed({}),
    }
}
