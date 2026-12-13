import { Context, type Effect } from 'effect'

import type { ManagedWebSupervisorState } from '@deployer/orchestrator-contracts'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import type { HostnameService } from '@deployer/shared/core/modules/platform-ingress/services/hostname/hostname.service'
import type { PlatformConfigServiceShape } from '@deployer/shared/core/modules/platform-ingress/services/platform-config.service'
import type { TraefikConfigRefresherShape } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'

/**
 * What the managed-web service depends on, as Effect ports over Promise-based Nest providers
 * (registered in the module with `useExisting`).
 */
export class PlatformEnvPort extends Context.Service<
    PlatformEnvPort,
    EnvService
>()('fleet/PlatformEnvPort') {}
export class PlatformHostnamesPort extends Context.Service<
    PlatformHostnamesPort,
    HostnameService
>()('fleet/PlatformHostnamesPort') {}
export class PlatformConfigPort extends Context.Service<
    PlatformConfigPort,
    PlatformConfigServiceShape
>()('fleet/PlatformConfigPort') {}
/**
 * The managed-web supervisor, as the ORCHESTRATOR sees it. Fleet owns the
 * console state and the tunnel; the orchestrator is the supervisor host, so
 * fleet asks it for the process state and for the converge action.
 */
export type ManagedWebSupervisorShape = {
    readonly state: () => Effect.Effect<ManagedWebSupervisorState, unknown>
    readonly converge: () => Effect.Effect<ManagedWebSupervisorState, unknown>
}
export class ManagedWebSupervisorPort extends Context.Service<
    ManagedWebSupervisorPort,
    ManagedWebSupervisorShape
>()('fleet/ManagedWebSupervisorPort') {}
export class PlatformRefresherPort extends Context.Service<
    PlatformRefresherPort,
    TraefikConfigRefresherShape
>()('fleet/PlatformRefresherPort') {}
