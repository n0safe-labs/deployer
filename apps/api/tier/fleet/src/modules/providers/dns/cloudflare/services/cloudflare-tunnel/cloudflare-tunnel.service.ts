/**
 * Cloudflare Tunnel Service — tunnel management on a Cloudflare provider app.
 *
 * All operations require the provider app to be active AND have the
 * `tunnelManagement` feature enabled (checked at runtime). The Cloudflare
 * account id is resolved at runtime (never from env vars).
 *
 * The read operations answer `{ error }` instead of failing; the write operations fail with a
 * `FleetUpstreamFailed` (a 502) carrying Cloudflare's reason.
 */
import { Context, Effect, Schedule } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { attempt } from '@deployer/shared/core/utils/effects'

import {
    FleetInvalid,
    FleetNotFound,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

import { DEPLOYER_DNS_COMMENT } from '../../../../../../shared/dns/dns-provider.interface'
import {
    CloudflareAppService,
    type CloudflareAppServiceShape,
} from '../cloudflare-app/cloudflare-app.service'
import {
    CloudflareDnsProviderService,
    type CloudflareDnsProviderServiceShape,
} from '../cloudflare-dns-provider/cloudflare-dns-provider.service'
import {
    toCloudflareErrorMessage,
    toTunnelConnectionShape,
    toTunnelShape,
    type TunnelConnectionShape,
    type TunnelShape,
    connectionShapesOf,
} from '../cloudflare.helpers'

import type { Cloudflare } from 'cloudflare'
import type { ConfigurationUpdateParams } from 'cloudflare/resources/zero-trust/tunnels/cloudflared/configurations'
import type { Client } from 'cloudflare/resources/zero-trust/tunnels/cloudflared/connections'

/**
 * Cloudflare's ingress rules, as the API defines them — deliberately NOT the
 * SDK's `Config.Ingress`.
 *
 * The SDK declares `hostname` as REQUIRED on every rule. Cloudflare requires the
 * opposite for the FINAL rule: it must carry no hostname and no path, otherwise
 * the entire configuration is refused with
 *
 *   400 code 1056 — "The last ingress rule must match all URLs
 *                     (i.e. it should not have a hostname or path filter)"
 *
 * so a payload shaped to satisfy the SDK's type can never be accepted. `hostname`
 * is optional here because that is what the endpoint actually takes.
 */
type CloudflareIngressRule = {
    hostname?: string
    path?: string
    service: string
}

/**
 * Terminator for every ingress list: a request that matched no rule above gets a
 * 404 from Cloudflare, rather than falling through to an unintended origin.
 */
const INGRESS_CATCH_ALL: CloudflareIngressRule = { service: 'http_status:404' }

/**
 * A tunnel token is a credential, so the management surface may report that one
 * EXISTS, never its value (NET-002). Only the last four characters survive —
 * enough for an operator to tell two tokens apart, useless as a secret.
 */
const maskTunnelToken = (token: unknown): string | null => {
    const value = typeof token === 'string' ? token.trim() : ''
    return value === '' ? null : `****${value.slice(-4)}`
}

/** What a method here reads from the context: the app service (and its own collaborators) and the DNS provider. */
type TunnelRequirements =
    | CloudflareAppService
    | CloudflareDnsProviderService
    | RequirementsOf<CloudflareAppServiceShape>

/** App view with the tunnelManagement feature gate applied. */
const requireTunnelApp = (
    apps: CloudflareAppServiceShape,
    providerId: string
) =>
    Effect.gen(function* () {
        const app = yield* apps.getAppView(providerId)
        if (!app)
            return yield* new FleetNotFound({
                reason: `DNS provider not found: ${providerId}`,
            })
        if (!app.isActive)
            return yield* new FleetInvalid({
                reason: `DNS provider is inactive: ${providerId}`,
            })
        if (!app.features.tunnelManagement) {
            return yield* new FleetInvalid({
                reason: `Tunnel management is not enabled on "${app.name}". Enable it in the Cloudflare app configuration first.`,
            })
        }
        return app
    })

/** The app, an authenticated client and the account the tunnel lives on. */
const clientFor = (apps: CloudflareAppServiceShape, providerId: string) =>
    Effect.gen(function* () {
        const app = yield* requireTunnelApp(apps, providerId)
        const client = yield* apps.buildClient(providerId)
        const accountId = yield* apps.getOrResolveAccountId(providerId)
        return { app, client, accountId }
    })

/**
 * A tunnel's live connections, with the read's own outcome.
 *
 * A failed connections read is reported (`error`), not folded into an empty list: "no connector is
 * connected" and "we could not ask" are different diagnoses, and only one of them is the operator's.
 */
const fetchConnections = (
    client: Cloudflare,
    accountId: string,
    tunnelId: string
): Effect.Effect<{
    connections: TunnelConnectionShape[]
    error: string | null
}> =>
    attempt(() =>
        client.zeroTrust.tunnels.cloudflared.connections.get(tunnelId, {
            account_id: accountId,
        })
    ).pipe(
        Effect.map((page) => ({
            connections: page.result.map((c: Client) =>
                toTunnelConnectionShape(c)
            ),
            error: null as string | null,
        })),
        Effect.catch((error) => {
            const reason =
                error instanceof Error ? error.message : String(error)
            return Effect.logWarning(
                `cloudflareFetchTunnelConnections failed for tunnel ${tunnelId}: ${reason}`
            ).pipe(
                Effect.as({
                    connections: [] as TunnelConnectionShape[],
                    error: reason,
                })
            )
        })
    )

/**
 * The tunnel's configured ingress rules, with the read's own outcome. A tunnel created a moment
 * ago answers 404/1055 ("configuration not found") which is the empty case, not an error; any
 * other refusal is reported beside the empty array so the screen says "could not read" instead of
 * drawing "no routes".
 */
const fetchTunnelRoutes = (
    client: Cloudflare,
    accountId: string,
    tunnelId: string
): Effect.Effect<{
    routes: { hostname: string | null; path: string | null; service: string }[]
    error: string | null
}> =>
    attempt(() =>
        client.zeroTrust.tunnels.cloudflared.configurations.get(tunnelId, {
            account_id: accountId,
        })
    ).pipe(
        Effect.map((current) => ({
            routes: (
                (current.config?.ingress ??
                    []) as readonly CloudflareIngressRule[]
            ).map((rule) => ({
                hostname: rule.hostname ?? null,
                path: rule.path ?? null,
                service: typeof rule.service === 'string' ? rule.service : '',
            })),
            error: null as string | null,
        })),
        Effect.catch((error) => {
            if (isNotFound(error)) {
                return Effect.succeed({
                    routes: [] as {
                        hostname: string | null
                        path: string | null
                        service: string
                    }[],
                    error: null as string | null,
                })
            }
            const reason =
                error instanceof Error ? error.message : String(error)
            return Effect.logWarning(
                `cloudflareFetchTunnelRoutes failed for tunnel ${tunnelId}: ${reason}`
            ).pipe(
                Effect.as({
                    routes: [] as {
                        hostname: string | null
                        path: string | null
                        service: string
                    }[],
                    error: reason,
                })
            )
        })
    )

const TUNNEL_TRAFFIC = {
    available: false as const,
    detail: 'Cloudflare tunnel API exposes connection health, not traffic byte counters.',
}

/**
 * The live tunnel with this name, or `null`.
 *
 * Cloudflare enforces tunnel names per account (error 1013 — "You already
 * have a tunnel with this name"). That check runs BEFORE any local bookkeeping
 * we do, so a run that created the tunnel and then failed later — a refused
 * ingress, a crash — leaves an orphan the next attempt collides with, while
 * our stored `tunnelId` is still empty and the guard upstream looks satisfied.
 * Reusing by name makes provisioning idempotent instead of wedging the node.
 */
const findTunnelByName = (
    client: Cloudflare,
    accountId: string,
    name: string
) =>
    attempt(() =>
        client.zeroTrust.tunnels.cloudflared.list({
            account_id: accountId,
            is_deleted: false,
            name,
            per_page: 100,
        })
    ).pipe(
        Effect.map((page) => {
            const match = page.result.find(
                (candidate) => candidate.name === name && candidate.id
            )
            return match?.id ? { id: match.id } : null
        })
    )

/**
 * Read the tunnel's current ingress, replace the rule for `hostname`, and put
 * the catch-all back at the end.
 *
 * @returns how many OTHER hostname rules were preserved, for the caller to log.
 */
const applyIngressRules = (
    client: Cloudflare,
    accountId: string,
    tunnelId: string,
    hostname: string,
    service: string,
    previousHostname: string | null
) =>
    Effect.gen(function* () {
        // Read the CURRENT rules so this call replaces the rule for `hostname`
        // only. Writing a freshly-built array dropped every other hostname routed
        // through the same tunnel, and the damage was silent: the next request for
        // a dropped hostname answered 1033 "unable to resolve" while the tunnel
        // and its CNAME both still looked healthy.
        //
        // A tunnel created a moment ago has NO configuration yet: Cloudflare answers 404 with code 1055
        // ("Configuration for tunnel not found"). That is the EMPTY case, not a failure — treating it as one made the
        // first "serve the public lane" impossible: the tunnel and its token existed, the routing never did.
        const existingRules: CloudflareIngressRule[] = yield* attempt(() =>
            client.zeroTrust.tunnels.cloudflared.configurations.get(tunnelId, {
                account_id: accountId,
            })
        ).pipe(
            Effect.map((current) => current.config?.ingress ?? []),
            Effect.catchIf(isNotFound, () => Effect.succeed([]))
        )

        // Keep the other hostnames' rules; drop this hostname's previous rule(s),
        // the wildcard this lane used to own (a renamed domain must stop routing
        // through the tunnel) and any earlier terminator, all of which are
        // re-added or superseded below. A rule without a hostname IS a terminator,
        // which is why it is filtered here.
        const preserved = existingRules.filter(
            (rule) =>
                rule.hostname !== undefined &&
                rule.hostname !== hostname &&
                rule.hostname !== previousHostname
        )

        // Cloudflare requires the FINAL rule to match every URL — no hostname, no
        // path. Without `INGRESS_CATCH_ALL` the whole configuration is rejected:
        // 400 code 1056 "The last ingress rule must match all URLs".
        const ingress: CloudflareIngressRule[] = [
            ...preserved,
            { hostname, service },
            INGRESS_CATCH_ALL,
        ]

        yield* attempt(() =>
            client.zeroTrust.tunnels.cloudflared.configurations.update(
                tunnelId,
                {
                    account_id: accountId,
                    // The one assertion in this file. The SDK's `Ingress` type demands a
                    // `hostname` that Cloudflare forbids on the final rule, so the type is
                    // wrong rather than the payload: `ConfigurationUpdateParams.Config.Ingress`
                    // is assignable to `CloudflareIngressRule` (required → optional widens),
                    // which is what makes this assertion legal. Cloudflare validates the
                    // result itself and answers 400/1056 if any rule is actually malformed.
                    config: {
                        ingress:
                            ingress as ConfigurationUpdateParams.Config.Ingress[],
                    },
                }
            )
        )
        return preserved.length
    })

/**
 * Remove the CNAME a tunnel owned (when a hostname is known), so deleting the tunnel does not
 * leave an orphan record pointing at a dead `{tunnelId}.cfargotunnel.com`. The tunnel is gone
 * regardless; the orphan CNAME is a cosmetic cleanup — surface it but do not fail the deletion.
 */
const removeTunnelCname = (
    dns: CloudflareDnsProviderServiceShape,
    providerId: string,
    tunnelId: string,
    hostname: string
) =>
    Effect.gen(function* () {
        const zone = yield* dns.findZoneForHostname(
            { providerId, providerType: 'cloudflare' },
            hostname
        )
        if (!zone) return
        const records = yield* dns.listRecords(
            { providerId, providerType: 'cloudflare' },
            zone.zoneId
        )
        const cname = records.find(
            (r) =>
                r.type === 'CNAME' &&
                r.name.toLowerCase() === hostname.toLowerCase()
        )
        if (!cname) return
        yield* dns.deleteRecord(
            { providerId, providerType: 'cloudflare' },
            zone.zoneId,
            cname.id
        )
        yield* Effect.logInfo(
            `Deleted CNAME ${cname.name} (zone ${zone.zoneName}) for tunnel ${tunnelId}`
        )
    }).pipe(
        Effect.catch((err) =>
            Effect.logWarning(
                `CNAME cleanup for tunnel ${tunnelId} failed: ${err instanceof Error ? err.message : String(err)}`
            )
        )
    )

/**
 * A tunnel that is already gone is a DELETED tunnel: Cloudflare answers 404 (or the SDK's
 * `NotFoundError`) when it was removed from the dashboard, and treating that as a failure made
 * teardown impossible — the state kept a dead tunnel id and the lane could never be turned off.
 */
const isNotFound = (error: unknown): boolean => {
    if (typeof error !== 'object' || error === null) return false
    const { status, name } = error as { status?: unknown; name?: unknown }
    return status === 404 || name === 'NotFoundError'
}

/**
 * Cloudflare refuses to delete a tunnel that still has connectors (`1022 This tunnel has active
 * connections`). The connector stops once its lane is written off, and its connections take a few
 * seconds to disappear on Cloudflare's side, so the delete is retried briefly before reporting.
 */
const isActiveConnections = (error: unknown): boolean =>
    /"code"\s*:\s*1022\b/.test(
        error instanceof Error ? error.message : String(error)
    )

/** Live tunnel health: Cloudflare status + active connection count. */
type TunnelHealth = {
    status: 'healthy' | 'degraded' | 'down' | 'inactive' | 'unknown'
    checkedAt: string
    connections: number
    error: string | null
}

/**
 * Tunnel management on a Cloudflare provider app: list, read, create (with its CNAME), route
 * (ingress), delete, and report the run token or the health.
 *
 * Both collaborators are yielded when a method runs, so this is a constant the module provides as
 * `{ provide: CloudflareTunnelService, useClass: CloudflareTunnelService.live }`.
 */
export type CloudflareTunnelServiceShape = {
    readonly listTunnels: (
        providerId: string
    ) => Effect.Effect<
        { tunnels: TunnelShape[]; error: string | null },
        unknown,
        TunnelRequirements
    >
    readonly getTunnel: (
        providerId: string,
        tunnelId: string
    ) => Effect.Effect<
        {
            tunnel: TunnelShape | null
            routes: {
                hostname: string | null
                path: string | null
                service: string
            }[]
            routesError: string | null
            health: TunnelHealth
            traffic: typeof TUNNEL_TRAFFIC
            notChecked: ('routes' | 'connections' | 'traffic')[]
            error: string | null
        },
        unknown,
        TunnelRequirements
    >
    readonly createTunnel: (
        providerId: string,
        input: { name: string; hostname?: string }
    ) => Effect.Effect<
        {
            tunnel: TunnelShape
            token: string
            dnsRecord: string | null
            hostname: string | null
            error: string | null
        },
        unknown,
        TunnelRequirements
    >
    readonly configureIngress: (
        providerId: string,
        tunnelId: string,
        hostname: string,
        service: string,
        /** A hostname the tunnel used to route (the lane's previous wildcard); its rule is dropped. */
        previousHostname?: string | null
    ) => Effect.Effect<void, unknown, TunnelRequirements>
    readonly deleteTunnel: (
        providerId: string,
        tunnelId: string,
        opts?: { hostname?: string | null }
    ) => Effect.Effect<boolean, unknown, TunnelRequirements>
    readonly getTunnelToken: (
        providerId: string,
        tunnelId: string
    ) => Effect.Effect<
        { token: string | null; error: string | null },
        unknown,
        TunnelRequirements
    >
    readonly getTunnelHealth: (
        providerId: string,
        tunnelId: string
    ) => Effect.Effect<TunnelHealth, unknown, TunnelRequirements>
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class CloudflareTunnelService extends Context.Service<
    CloudflareTunnelService,
    CloudflareTunnelServiceShape
>()('fleet/CloudflareTunnelService') {
    static readonly live = class CloudflareTunnelServiceImpl implements CloudflareTunnelServiceShape {
        // ─── Tunnels ─────────────────────────────────────────────────────────

        listTunnels(
            providerId: string
        ): ReturnType<CloudflareTunnelServiceShape['listTunnels']> {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                return yield* Effect.gen(function* () {
                    const { client, accountId } = yield* clientFor(
                        apps,
                        providerId
                    )
                    const page = yield* attempt(() =>
                        client.zeroTrust.tunnels.cloudflared.list({
                            account_id: accountId,
                            is_deleted: false,
                            per_page: 100,
                        })
                    )
                    const tunnels = page.result.map((t) =>
                        toTunnelShape(t, connectionShapesOf(t))
                    )
                    return { tunnels, error: null as string | null }
                }).pipe(
                    Effect.catch((err) =>
                        Effect.logWarning(
                            `cloudflareListTunnels failed for provider ${providerId}: ${err instanceof Error ? err.message : String(err)}`
                        ).pipe(
                            Effect.as({
                                tunnels: [] as TunnelShape[],
                                error: toCloudflareErrorMessage(err),
                            })
                        )
                    )
                )
            })
        }

        getTunnel(
            providerId: string,
            tunnelId: string
        ): ReturnType<CloudflareTunnelServiceShape['getTunnel']> {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                const empty = (
                    error: string
                ): {
                    tunnel: TunnelShape | null
                    routes: []
                    routesError: string | null
                    health: TunnelHealth
                    traffic: typeof TUNNEL_TRAFFIC
                    notChecked: ('routes' | 'connections' | 'traffic')[]
                    error: string | null
                } => ({
                    tunnel: null,
                    routes: [],
                    routesError: null,
                    health: {
                        status: 'unknown',
                        checkedAt: new Date().toISOString(),
                        connections: 0,
                        error,
                    },
                    traffic: TUNNEL_TRAFFIC,
                    notChecked: ['routes', 'connections', 'traffic'],
                    error,
                })
                return yield* Effect.gen(function* () {
                    const { client, accountId } = yield* clientFor(
                        apps,
                        providerId
                    )
                    const tunnel = yield* attempt(() =>
                        client.zeroTrust.tunnels.cloudflared.get(tunnelId, {
                            account_id: accountId,
                        })
                    )
                    const [links, routeRead] = yield* Effect.all(
                        [
                            fetchConnections(client, accountId, tunnelId),
                            fetchTunnelRoutes(client, accountId, tunnelId),
                        ] as const,
                        { concurrency: 'unbounded' }
                    )
                    const shape = toTunnelShape(tunnel, links.connections)
                    const active = links.connections.filter(
                        (c) => !c.isPendingReconnect
                    ).length
                    const notChecked: ('routes' | 'connections' | 'traffic')[] =
                        ['traffic']
                    if (links.error !== null) notChecked.unshift('connections')
                    if (routeRead.error !== null) notChecked.unshift('routes')
                    return {
                        tunnel: shape,
                        routes: routeRead.routes,
                        routesError: routeRead.error,
                        health: {
                            status: shape.status ?? 'unknown',
                            checkedAt: new Date().toISOString(),
                            connections: active,
                            error: links.error,
                        } satisfies TunnelHealth,
                        traffic: TUNNEL_TRAFFIC,
                        notChecked,
                        error: links.error ?? routeRead.error,
                    }
                }).pipe(
                    Effect.catch((err) =>
                        Effect.logWarning(
                            `cloudflareGetTunnel failed for provider ${providerId}: ${err instanceof Error ? err.message : String(err)}`
                        ).pipe(Effect.as(empty(toCloudflareErrorMessage(err))))
                    )
                )
            })
        }

        /**
         * Auto-setup: create the tunnel, fetch its `cloudflared` run token, and
         * (when a hostname is given) create the CNAME routing record.
         */
        createTunnel(
            providerId: string,
            input: { name: string; hostname?: string }
        ): ReturnType<CloudflareTunnelServiceShape['createTunnel']> {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                const dns = yield* CloudflareDnsProviderService
                return yield* Effect.gen(function* () {
                    const { client, accountId, app } = yield* clientFor(
                        apps,
                        providerId
                    )

                    // Reuse a tunnel this account already owns under the same name — see
                    // `findTunnelByName` for why re-creating one wedges the node rather
                    // than being harmless.
                    const existing = yield* findTunnelByName(
                        client,
                        accountId,
                        input.name
                    )
                    const created =
                        existing ??
                        (yield* attempt(() =>
                            client.zeroTrust.tunnels.cloudflared.create({
                                account_id: accountId,
                                name: input.name,
                            })
                        ))
                    if (!created.id)
                        return yield* Effect.fail(
                            new FleetUpstreamFailed({
                                reason: 'Cloudflare did not return a tunnel id',
                            })
                        )
                    const tunnelId = created.id
                    if (existing) {
                        yield* Effect.logInfo(
                            `Reusing existing Cloudflare tunnel "${input.name}" (${tunnelId}) on app "${app.name}"`
                        )
                    }

                    const token = yield* attempt(() =>
                        client.zeroTrust.tunnels.cloudflared.token.get(
                            tunnelId,
                            { account_id: accountId }
                        )
                    )

                    let dnsRecord: string | null = null
                    let hostname: string | null = null
                    if (input.hostname) {
                        const zone = yield* dns.findZoneForHostname(
                            { providerId, providerType: 'cloudflare' },
                            input.hostname
                        )
                        if (zone) {
                            const record = yield* dns.createRecord(
                                { providerId, providerType: 'cloudflare' },
                                {
                                    zoneId: zone.zoneId,
                                    type: 'CNAME',
                                    name: input.hostname,
                                    content: `${tunnelId}.cfargotunnel.com`,
                                    ttl: 1,
                                    proxied: true,
                                    comment: DEPLOYER_DNS_COMMENT,
                                }
                            )
                            dnsRecord = record.id
                            hostname = input.hostname
                        }
                    }
                    yield* Effect.logInfo(
                        `Cloudflare tunnel "${input.name}" created on app "${app.name}" (${tunnelId})`
                    )
                    return {
                        tunnel: toTunnelShape(created),
                        token,
                        dnsRecord,
                        hostname,
                        error: null,
                    }
                }).pipe(
                    Effect.tapError((err) =>
                        Effect.logWarning(
                            `cloudflareCreateTunnel failed for provider ${providerId}: ${err instanceof Error ? err.message : String(err)}`
                        )
                    ),
                    Effect.mapError(
                        (err) =>
                            new FleetUpstreamFailed({
                                reason: toCloudflareErrorMessage(err),
                                cause: err,
                            })
                    )
                )
            })
        }

        /**
         * Configure the tunnel's ingress (public hostname → local service) so
         * `cloudflared` knows where to route requests for `hostname` once a
         * connector is running. WITHOUT this, Cloudflare answers error 1033
         * ("Cloudflare is currently unable to resolve it") even when the DNS
         * CNAME and the tunnel exist — the tunnel has no routing rule.
         *
         * Idempotent: a later call with the same hostname replaces the rule.
         *
         * `service` is e.g. `http://deployer:3000` (the web entry the tunnel
         * frontends, resolved from the cloudflared container's network).
         */
        configureIngress(
            providerId: string,
            tunnelId: string,
            hostname: string,
            service: string,
            previousHostname: string | null = null
        ): ReturnType<CloudflareTunnelServiceShape['configureIngress']> {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                const { client, accountId } = yield* clientFor(apps, providerId)
                const preserved = yield* applyIngressRules(
                    client,
                    accountId,
                    tunnelId,
                    hostname,
                    service,
                    previousHostname
                ).pipe(
                    // Like every sibling method here, the SDK's own error type is converted
                    // at the boundary. Letting it escape made an ordinary "Cloudflare refused
                    // this configuration" rejection surface as a bare 500 with no reason
                    // attached, which is how the 1056 ingress failure stayed unexplained.
                    Effect.catch((err) => {
                        const message = toCloudflareErrorMessage(err)
                        return Effect.logError(
                            `configureIngress failed for tunnel ${tunnelId} (${hostname} → ${service}): ${message}`
                        ).pipe(
                            Effect.andThen(
                                Effect.fail(
                                    new FleetUpstreamFailed({
                                        reason: `Could not configure the tunnel's routing for ${hostname}: ${message}`,
                                        cause: err,
                                    })
                                )
                            )
                        )
                    })
                )
                yield* Effect.logInfo(
                    `Tunnel ${tunnelId} ingress configured: ${hostname} → ${service} (${String(preserved)} other hostname rule(s) preserved)`
                )
            })
        }

        deleteTunnel(
            providerId: string,
            tunnelId: string,
            opts?: { hostname?: string | null }
        ): ReturnType<CloudflareTunnelServiceShape['deleteTunnel']> {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                const dns = yield* CloudflareDnsProviderService
                const { client, accountId } = yield* clientFor(apps, providerId)
                yield* attempt(() =>
                    client.zeroTrust.tunnels.cloudflared.delete(tunnelId, {
                        account_id: accountId,
                    })
                ).pipe(
                    // The connector may still be closing its connections. `teardownPublicEdge`
                    // writes the lane off and re-converges the connector first, so this only has
                    // to cover the launcher's poll (5s) and Cloudflare dropping the connections.
                    // Keep the total under the service-client deadline (15s).
                    Effect.retry({
                        while: isActiveConnections,
                        schedule: Schedule.spaced('2 seconds'),
                        times: 6,
                    }),
                    Effect.catch((error) =>
                        isNotFound(error)
                            ? Effect.logInfo(
                                  `Cloudflare tunnel ${tunnelId} was already deleted`
                              )
                            : Effect.fail(
                                  new FleetUpstreamFailed({
                                      reason: isActiveConnections(error)
                                          ? `Cloudflare still reports active connections on tunnel ${tunnelId}, so it refused the delete. Stop its connector (or wait a few minutes) and try again.`
                                          : `Cloudflare refused to delete tunnel ${tunnelId}: ${error instanceof Error ? error.message : String(error)}`,
                                  })
                              )
                    )
                )
                yield* Effect.logInfo(
                    `Cloudflare tunnel ${tunnelId} deleted (provider ${providerId})`
                )

                const hostname = opts?.hostname?.trim()
                if (hostname)
                    yield* removeTunnelCname(
                        dns,
                        providerId,
                        tunnelId,
                        hostname
                    )
                return true
            })
        }

        getTunnelToken(
            providerId: string,
            tunnelId: string
        ): ReturnType<CloudflareTunnelServiceShape['getTunnelToken']> {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                return yield* Effect.gen(function* () {
                    const { client, accountId } = yield* clientFor(
                        apps,
                        providerId
                    )
                    const token = yield* attempt(() =>
                        client.zeroTrust.tunnels.cloudflared.token.get(
                            tunnelId,
                            { account_id: accountId }
                        )
                    )
                    return {
                        token: maskTunnelToken(token),
                        error: null as string | null,
                    }
                }).pipe(
                    Effect.catch((err) =>
                        Effect.logWarning(
                            `cloudflareGetTunnelToken failed for provider ${providerId}: ${err instanceof Error ? err.message : String(err)}`
                        ).pipe(
                            Effect.as({
                                token: null as string | null,
                                error: toCloudflareErrorMessage(err),
                            })
                        )
                    )
                )
            })
        }

        /** Live tunnel health: Cloudflare status + active connection count. */
        getTunnelHealth(
            providerId: string,
            tunnelId: string
        ): ReturnType<CloudflareTunnelServiceShape['getTunnelHealth']> {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                return yield* Effect.gen(function* () {
                    const { client, accountId } = yield* clientFor(
                        apps,
                        providerId
                    )
                    const tunnel = yield* attempt(() =>
                        client.zeroTrust.tunnels.cloudflared.get(tunnelId, {
                            account_id: accountId,
                        })
                    )
                    const connections = yield* fetchConnections(
                        client,
                        accountId,
                        tunnelId
                    )
                    const active = connections.connections.filter(
                        (c) => !c.isPendingReconnect
                    ).length
                    return {
                        status: tunnel.status ?? 'unknown',
                        checkedAt: new Date().toISOString(),
                        connections: active,
                        error: connections.error,
                    } satisfies TunnelHealth
                }).pipe(
                    Effect.catch((err) =>
                        Effect.logWarning(
                            `cloudflareGetTunnelHealth failed for provider ${providerId}: ${err instanceof Error ? err.message : String(err)}`
                        ).pipe(
                            Effect.as({
                                status: 'unknown',
                                checkedAt: new Date().toISOString(),
                                connections: 0,
                                error: toCloudflareErrorMessage(err),
                            } satisfies TunnelHealth)
                        )
                    )
                )
            })
        }
    }
}

export type { TunnelShape }
