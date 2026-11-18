import { Context, type Effect } from 'effect'

/**
 * The one Traefik-side intent domain code may trigger: re-derive a service's routes from its current
 * domain mappings and write them to the ingress.
 *
 * A port, not the service: the domain module must not reach the Traefik config builder, the sync
 * service or the filesystem. `R` is empty because the implementation is a Nest provider wired at the
 * module boundary (`useExisting`), not a layer the caller builds.
 */
export type DomainRouteSyncShape = {
    readonly syncServiceRoutes: (
        serviceId: string,
        options?: { port?: number; healthCheckPath?: string | null }
    ) => Effect.Effect<
        { readonly success: boolean; readonly reason?: string },
        { readonly message: string },
        never
    >
}

export class DomainRouteSync extends Context.Service<
    DomainRouteSync,
    DomainRouteSyncShape
>()('shared/DomainRouteSync') {}
