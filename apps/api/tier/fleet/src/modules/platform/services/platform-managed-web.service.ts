import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'
import { ServiceUnavailableError } from '@n0safe-labs/errors'

import {
    type ManagedWebAccess,
    type ManagedWebPublicState,
    type ManagedWebState,
} from '@deployer/fleet-contracts'
import { platformTraefikContainerName } from '@deployer/shared/core/modules/platform-ingress/services/platform-names'

import {
    CloudflareAppService,
    type CloudflareAppServiceShape,
} from '@/modules/providers/dns/cloudflare/services/cloudflare-app/cloudflare-app.service'
import {
    CloudflareTunnelService,
    type CloudflareTunnelServiceShape,
} from '@/modules/providers/dns/cloudflare/services/cloudflare-tunnel/cloudflare-tunnel.service'

import { FleetInvalid } from '../../../core/fleet.errors'
import {
    PlatformConfigPort,
    PlatformEnvPort,
    PlatformHostnamesPort,
    PlatformRefresherPort,
    ManagedWebSupervisorPort,
} from '../platform.ports'

/**
 * PlatformManagedWebService — the SINGLE shared implementation behind the
 * managed web app console. Both visuals of the one console URL
 * (`/manage/web-app`) delegate here:
 *
 *   - the API HTML console (PlatformConsoleController — the FALLBACK visual,
 *     served by Traefik when the web app is stopped),
 *   - the beautiful web page (ORPC ops — the visual served when the web app
 *     is running).
 *
 * Everything public terminates at the platform Traefik; the web app's OWN
 * surface (custom origin + dedicated tunnel) is routed to the web container
 * by Traefik, and this service is what makes that state converge (Traefik
 * config refresh + managed-web container reconcile).
 */

/**
 * A use case fails with `FleetInvalid` of its own, a `ServiceUnavailableError` when the tunnel's
 * ingress cannot be configured (after rolling the tunnel back), or whatever a platform collaborator
 * refused with (left as thrown; the `.effect()` boundary lets it through for the host to translate).
 */
export type PlatformManagedWebServiceShape = {
    /** Full console state — the shared data model of both visuals. */
    readonly state: () => Effect.Effect<
        ManagedWebState,
        unknown,
        PlatformManagedWebRequirements
    >
    /** Anonymous-safe subset of `state()` — no reach points cross the public boundary. */
    readonly publicState: () => Effect.Effect<
        ManagedWebPublicState,
        unknown,
        PlatformManagedWebRequirements
    >
    /** Admin-only reach points of `state()`. */
    readonly access: () => Effect.Effect<
        ManagedWebAccess,
        unknown,
        PlatformManagedWebRequirements
    >
    /** Flip the flag and converge — Traefik re-writes the console route so the single URL switches visual. */
    readonly toggle: () => Effect.Effect<
        ManagedWebState,
        unknown,
        PlatformManagedWebRequirements
    >
    /** Force a restart (also records enabled). */
    readonly restart: () => Effect.Effect<
        ManagedWebState,
        unknown,
        PlatformManagedWebRequirements
    >
    /** Set (or clear with null) the custom public origin. */
    readonly setOrigin: (
        origin: string | null
    ) => Effect.Effect<ManagedWebState, unknown, PlatformManagedWebRequirements>
    /**
     * Provision the web app's OWN Cloudflare tunnel: create tunnel + CNAME on the provider, point its
     * ingress at the platform TRAEFIK (web:80) — Traefik routes `Host(hostname) → web` — persist the
     * identity and restart the app so its public origin becomes the tunnel hostname.
     */
    readonly enableTunnel: (
        hostname: string
    ) => Effect.Effect<ManagedWebState, unknown, PlatformManagedWebRequirements>
    /** Remove the web tunnel: delete tunnel + CNAME and restart the app. */
    readonly disableTunnel: () => Effect.Effect<
        ManagedWebState,
        unknown,
        PlatformManagedWebRequirements
    >
}

/** Everything a use case reads from the Effect context while it runs. */
type PlatformManagedWebRequirements =
    | PlatformEnvPort
    | PlatformHostnamesPort
    | PlatformConfigPort
    | ManagedWebSupervisorPort
    | CloudflareTunnelService
    | CloudflareAppService
    | RequirementsOf<CloudflareTunnelServiceShape>
    | RequirementsOf<CloudflareAppServiceShape>
    | PlatformRefresherPort

const describe = (error: unknown) =>
    error instanceof Error ? error.message : String(error)

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class PlatformManagedWebService extends Context.Service<
    PlatformManagedWebService,
    PlatformManagedWebServiceShape
>()('fleet/PlatformManagedWebService') {
    static readonly live = class PlatformManagedWebServiceImpl implements PlatformManagedWebServiceShape {
        /** Converge after a config change: refresh live Traefik routes + ask the orchestrator to reconcile. */
        private converge(): Effect.Effect<
            void,
            unknown,
            PlatformManagedWebRequirements
        > {
            return Effect.gen(function* () {
                const ingressRefresher = yield* PlatformRefresherPort
                ingressRefresher.refresh()
                const supervisor = yield* ManagedWebSupervisorPort
                yield* supervisor.converge()
            })
        }

        /**
         * Pick the Cloudflare app that owns tunnel creation. Explicit env
         * override wins; otherwise the first tunnel-capable Cloudflare app
         * (same surface as the node's global tunnel flow).
         */
        private resolveTunnelProvider(): Effect.Effect<
            { providerId: string },
            unknown,
            PlatformManagedWebRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const cloudflareApps = yield* CloudflareAppService
                const apps = yield* cloudflareApps.listTunnelCapableApps()
                const first = apps[0]
                if (first === undefined) {
                    return yield* new FleetInvalid({
                        reason: 'no Cloudflare app is configured for tunnels — add one in Providers → DNS → Cloudflare first',
                    })
                }
                return { providerId: first.id }
            })
        }

        /** Best-effort rollback of a tunnel that cannot be used: its failure is not worth reporting. */
        private rollback(
            providerId: string,
            tunnelId: string,
            options?: { hostname: string }
        ): Effect.Effect<void, never, PlatformManagedWebRequirements> {
            return Effect.gen({ self: this }, function* () {
                const tunnelService = yield* CloudflareTunnelService
                yield* tunnelService
                    .deleteTunnel(providerId, tunnelId, options)
                    .pipe(Effect.ignore)
            })
        }

        state(): Effect.Effect<
            ManagedWebState,
            unknown,
            PlatformManagedWebRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const env = yield* PlatformEnvPort
                const hostnameService = yield* PlatformHostnamesPort
                const platformConfig = yield* PlatformConfigPort
                const supervisor = yield* ManagedWebSupervisorPort
                const supervisorState = yield* supervisor.state()

                return {
                    enabled: yield* platformConfig.isManagedWebAppEnabled(),
                    external: env.get('MANAGED_WEB_APP_EXTERNAL'),
                    webHostname: hostnameService.webHostname(),
                    customOrigin: yield* platformConfig.getManagedWebOrigin(),
                    tunnel: yield* platformConfig.getManagedWebTunnel(),
                    supervisorState: supervisorState.state,
                    healthy: supervisorState.healthy,
                    detail: supervisorState.detail,
                } satisfies ManagedWebState
            })
        }

        /** Anonymous-safe subset of `state()` — no reach points cross the public boundary. */
        publicState(): Effect.Effect<
            ManagedWebPublicState,
            unknown,
            PlatformManagedWebRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const full = yield* this.state()
                return {
                    enabled: full.enabled,
                    external: full.external,
                    supervisorState: full.supervisorState,
                    healthy: full.healthy,
                } satisfies ManagedWebPublicState
            })
        }

        /** Admin-only reach points of `state()`. */
        access(): Effect.Effect<
            ManagedWebAccess,
            unknown,
            PlatformManagedWebRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const full = yield* this.state()
                return {
                    webHostname: full.webHostname,
                    customOrigin: full.customOrigin,
                    tunnel: full.tunnel,
                    detail: full.detail,
                } satisfies ManagedWebAccess
            })
        }

        /** Flip the flag and converge — Traefik re-writes the console route so the single URL switches visual. */
        toggle(): Effect.Effect<
            ManagedWebState,
            unknown,
            PlatformManagedWebRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const platformConfig = yield* PlatformConfigPort
                const current = yield* platformConfig.isManagedWebAppEnabled()
                yield* platformConfig.setManagedWebAppEnabled(!current)
                yield* this.converge()
                return yield* this.state()
            })
        }

        /** Force a restart (also records enabled). */
        restart(): Effect.Effect<
            ManagedWebState,
            unknown,
            PlatformManagedWebRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const platformConfig = yield* PlatformConfigPort
                yield* platformConfig.setManagedWebAppEnabled(true)
                yield* this.converge()
                return yield* this.state()
            })
        }

        /** Set (or clear with null) the custom public origin. */
        setOrigin(
            origin: string | null
        ): Effect.Effect<
            ManagedWebState,
            unknown,
            PlatformManagedWebRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const platformConfig = yield* PlatformConfigPort
                yield* platformConfig.setManagedWebOrigin(origin)
                yield* this.converge()
                yield* Effect.logInfo(
                    `Managed web origin set to ${origin ?? '<platform default>'}`
                )
                return yield* this.state()
            })
        }

        /**
         * Provision the web app's OWN Cloudflare tunnel: create tunnel + CNAME
         * on the provider, point its ingress at the platform TRAEFIK (web:80) —
         * Traefik routes `Host(hostname) → web` — persist the identity and
         * restart the app so its public origin becomes the tunnel hostname.
         */
        enableTunnel(
            hostname: string
        ): Effect.Effect<
            ManagedWebState,
            unknown,
            PlatformManagedWebRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const platformConfig = yield* PlatformConfigPort
                const tunnelService = yield* CloudflareTunnelService
                const provider = yield* this.resolveTunnelProvider()
                const name = `deployer-web-${hostname
                    .replace(/[^a-z0-9]+/gi, '-')
                    .replace(/^-+|-+$/g, '')
                    .slice(0, 32)}`
                const created = yield* tunnelService.createTunnel(
                    provider.providerId,
                    { name, hostname }
                )
                const tunnelHostname = created.hostname
                if (tunnelHostname === null) {
                    // No zone matched → no CNAME. Roll back the freshly created tunnel.
                    yield* this.rollback(provider.providerId, created.tunnel.id)
                    return yield* new FleetInvalid({
                        reason: `could not resolve "${hostname}" to a zone on the Cloudflare account — the tunnel was rolled back`,
                    })
                }

                // Ingress → the platform TRAEFIK (web:80): cloudflared delivers to Traefik, which routes the
                // hostname to the web container.
                const service = `http://${platformTraefikContainerName(process.env.DEPLOYER_PREFIX)}:80`
                yield* tunnelService
                    .configureIngress(
                        provider.providerId,
                        created.tunnel.id,
                        tunnelHostname,
                        service
                    )
                    .pipe(
                        Effect.catch((err) =>
                            // Ingress is what makes the tunnel usable — roll the whole thing back and surface the failure.
                            this.rollback(
                                provider.providerId,
                                created.tunnel.id,
                                { hostname: tunnelHostname }
                            ).pipe(
                                Effect.andThen(
                                    Effect.fail(
                                        new ServiceUnavailableError(
                                            `ingress configuration failed (${describe(err)}) — tunnel rolled back`
                                        )
                                    )
                                )
                            )
                        )
                    )

                yield* platformConfig.setManagedWebTunnel({
                    tunnelId: created.tunnel.id,
                    hostname: tunnelHostname,
                    providerId: provider.providerId,
                })
                yield* this.converge()
                yield* Effect.logInfo(
                    `Managed web tunnel provisioned: ${tunnelHostname} → ${service}`
                )
                return yield* this.state()
            })
        }

        /** Remove the web tunnel: delete tunnel + CNAME and restart the app. */
        disableTunnel(): Effect.Effect<
            ManagedWebState,
            unknown,
            PlatformManagedWebRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const platformConfig = yield* PlatformConfigPort
                const tunnel = yield* platformConfig.getManagedWebTunnel()
                if (tunnel !== null) {
                    const tunnelService = yield* CloudflareTunnelService
                    yield* tunnelService
                        .deleteTunnel(tunnel.providerId, tunnel.tunnelId, {
                            hostname: tunnel.hostname,
                        })
                        .pipe(
                            Effect.catch((err) =>
                                Effect.logWarning(
                                    `Web tunnel removal best-effort failed (${tunnel.tunnelId}): ${describe(err)}`
                                )
                            )
                        )
                    yield* platformConfig.clearManagedWebTunnel()
                    yield* this.converge()
                    yield* Effect.logInfo(
                        `Managed web tunnel removed: ${tunnel.hostname}`
                    )
                }
                return yield* this.state()
            })
        }
    }
}
