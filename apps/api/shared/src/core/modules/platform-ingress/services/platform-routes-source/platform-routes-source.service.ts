/**
 * PlatformRoutesSource — DB-driven source of SUPERVISED routes for the platform
 * ingress (everything that is not the platform's own console).
 *
 * It reads the persisted platform state and answers "which routes should the
 * ingress publish, on which lanes, to which backend". Each route carries:
 *
 *   - a LABEL: its subdomain on the generated lanes (`<label>.deployer.localhost`
 *     on the local lane, `<label>.<private domain>` on the private one), so every
 *     deployment is reachable on this machine and on the mesh with no DNS at all;
 *   - HOSTS: explicit public DNS names (custom domains, a preview's domain), served
 *     on the public lane only;
 *   - a VISIBILITY: the service's own choice (`private` keeps it off the public lane).
 *
 *   1. GLOBAL PUBLIC HOSTNAME / TUNNEL  — the node's globally reachable
 *      address (`node_network_config`): when the global hostname is set (e.g.
 *      `deployer.sebille.net`, kind "hostname") or a tunnel hostname exists,
 *      `Host(<address>)` → this API.
 *   2. DEPLOYMENTS  — successful deployments with a container name and domain
 *      (`deployments.domainUrl`) → the container over the platform network at the
 *      service port. `service.customDomains` is NOT a route source: hostnames
 *      must come from a verified domain mapping. The local/private label IS the
 *      service's id: two services may share a name (renamed, same name in two
 *      projects) and a name-based label let one silently take the other's lane.
 *   3. PREVIEWS  — active preview environments (`preview_environments` +
 *      their successful deployment + service port) → the deployment's
 *      container.
 *   4. STATUS PAGE CUSTOM DOMAINS — a verified, active custom domain on a
 *      published status page whose route binding is `published` → the bound
 *      backend on the public lane, with the persisted TLS lane (public-tls for
 *      ACME, public for an edge that terminates TLS). Refused/withdrawn bindings
 *      and unverified/inactive domains never produce a route.
 *
 * The supervisor re-reads this on every convergence (boot, entry-port change,
 * and on demand via the ingress-routes-refresher when a deployment completes
 * or the global network config changes). Every entry is Zod-validated — the
 * typed contract of what the ingress publishes.
 */

import { and, desc, eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'
import z from 'zod/v4'

import {
    parseRouteUrl,
    routeUrlSchema,
    routeVisibilitySchema,
    type RouteVisibility,
} from '@deployer/contracts-entities/entities/ingress/index'
import {
    deployments,
    previewEnvironments,
    projectDomains,
    serviceDomainMappings,
    services,
} from '@deployer/schema/global'
import { nodeNetworkConfig } from '@deployer/schema/global'
import { statusPageCustomDomains } from '@deployer/schema/global/platform/status-custom-domain'
import { statusPageDomainRouteBindings } from '@deployer/schema/global/platform/status-domain-routing'
import { statusPages } from '@deployer/schema/global/platform/status-page'

import {
    storage,
    type DatabasePort,
    type StorageFailure,
} from '../../../database/storage'
import { PlatformRoutesInvalid } from '../../platform-ingress.errors'

/** Where a supervised route comes from — operator/web visibility + origin. */
export const supervisedRouteSourceSchema = z.enum([
    'global-hostname',
    'tunnel',
    'deployment',
    'preview',
    'custom-domain',
    'status-page',
])
export type SupervisedRouteSource = z.infer<typeof supervisedRouteSourceSchema>

/** Backend of a supervised route: the API container (self) or a deployed
 *  container on the platform network. */
export const supervisedRouteTargetSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('api') }),
    z.object({
        kind: z.literal('container'),
        name: z.string().min(1),
        port: z.number().int().min(1),
    }),
    z.object({
        kind: z.literal('weighted'),
        servers: z
            .array(
                z.object({
                    name: z.string().min(1),
                    port: z.number().int().min(1),
                    weight: z.number().int().min(1).max(100),
                })
            )
            .min(2),
    }),
    /**
     * A runner that starts no Docker container publishes a URL instead (a
     * Kubernetes Service URL or a Nomad allocation address). The lane config
     * renders it as the load-balancer server verbatim.
     */
    z.object({
        kind: z.literal('url'),
        url: routeUrlSchema,
    }),
])
export type SupervisedRouteTarget = z.infer<typeof supervisedRouteTargetSchema>

/** Which TLS lane a public host is bound to (public-tls uses the ACME resolver). */
export const supervisedRouteTlsSchema = z.object({
    lane: z.enum(['public', 'public-tls']),
    mode: z.enum(['acme', 'edge', 'none']),
})
export type SupervisedRouteTls = z.output<typeof supervisedRouteTlsSchema>

/** One dynamic route the platform ingress must publish. */
export const supervisedRouteSchema = z
    .object({
        /** Stable router key (namespaced slug). */
        name: z.string().regex(/^[a-z0-9-]{1,80}$/),
        /** Subdomain on the generated lanes, or null for a public-hosts-only route. */
        label: z
            .string()
            .regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/)
            .nullable(),
        /** Explicit public hostnames (public lane only). */
        hosts: z.array(z.string().min(1)),
        visibility: routeVisibilitySchema,
        source: supervisedRouteSourceSchema,
        /**
         * The path prefix the mapping binds this host under (`/api`), or null for the whole host. It becomes a
         * PathPrefix rule plus a strip-prefix middleware: the container sees the path without the public prefix.
         */
        basePath: z.string().min(1).max(255).nullable().default(null),
        /** TLS lane binding recorded for a status-page custom-domain route. */
        tls: supervisedRouteTlsSchema.optional(),
        target: supervisedRouteTargetSchema,
    })
    .refine((route) => route.label !== null || route.hosts.length > 0, {
        message: 'a route needs a label or a host',
    })
export type SupervisedRoute = z.output<typeof supervisedRouteSchema>

/** Router name prefix — never collides with platform-api/platform-web. */
const ROUTE_NAME_PREFIX = 'deploy-'

/** The service that serves the starting page for a sleeping preview. */
const PREVIEW_GATEWAY_NAME = (
    process.env.DEPLOYER_PREVIEW_GATEWAY ?? 'bff'
).trim()
const PREVIEW_GATEWAY_PORT = Number(process.env.BFF_PORT ?? 3007)

function isPreviewSleeping(
    metadata: Record<string, unknown> | null | undefined
): boolean {
    return (
        typeof metadata?.previewSleep === 'object' &&
        metadata.previewSleep !== null
    )
}

/**
 * The canary window a runner publishes while both versions are healthy. The
 * route source reads it instead of a single target, so traffic is actually
 * split. `until` bounds a window whose runner died before clearing it.
 */
const canaryWindowSchema = z.object({
    oldContainerName: z.string().min(1),
    newContainerName: z.string().min(1),
    oldWeight: z.number().int().min(0).max(100),
    newWeight: z.number().int().min(0).max(100),
    /** The step of a multi-step ramp; ignored by older windows. */
    step: z.number().int().min(0).optional(),
    totalSteps: z.number().int().min(1).optional(),
    requestedWeight: z.number().int().min(1).max(100).optional(),
    state: z.enum(['ramping', 'promoted', 'aborted']).optional(),
    startedAt: z.string().optional(),
    updatedAt: z.string().optional(),
    until: z.string(),
})
type CanaryWindow = z.output<typeof canaryWindowSchema>

function activeCanaryWindow(
    metadata: Record<string, unknown> | null,
    now: number
): CanaryWindow | null {
    const parsed = canaryWindowSchema.safeParse(metadata?.canary)
    if (!parsed.success) return null
    if (parsed.data.state === 'aborted') return null
    const until = Date.parse(parsed.data.until)
    return Number.isFinite(until) && until > now ? parsed.data : null
}

/**
 * The external URL a runner published on the deployment row (`metadata.routeTarget`,
 * stored as `{ kind: 'url', url }`, or a plain `metadata.routeUrl`). An invalid URL
 * is treated as absent: a hand-edited row must never put a non-http backend in the
 * ingress configuration.
 */
export function deploymentRouteUrl(metadata: unknown): string | null {
    if (typeof metadata !== 'object' || metadata === null) return null
    const record = metadata as Record<string, unknown>
    const target = record.routeTarget
    if (typeof target === 'string') return parseRouteUrl(target)
    if (typeof target === 'object' && target !== null) {
        const targetRecord = target as Record<string, unknown>
        if (targetRecord.kind === 'url') {
            const parsed = parseRouteUrl(targetRecord.url)
            if (parsed !== null) return parsed
        }
    }
    return parseRouteUrl(record.routeUrl)
}

/**
 * A sleeping preview's lane points at the console BFF, which serves the
 * "starting" page and asks the runtime to wake the deployment. Every other
 * route stays on its container.
 */
function previewGatewayTarget(): SupervisedRoute['target'] {
    return {
        kind: 'container',
        name: PREVIEW_GATEWAY_NAME,
        port: PREVIEW_GATEWAY_PORT,
    }
}

/** A DNS label: lowercase alnum + dash, max 63, no leading/trailing dash. */
export function dnsLabel(...parts: string[]): string {
    const label = parts
        .join('-')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63)
        .replace(/-+$/g, '')
    return label === '' ? 'app' : label
}

/**
 * Keep, for each route, only the hosts and label no earlier route claimed; drop
 * routes left with nothing. Pure, so the precedence rules are tested directly.
 */
export function dedupeRoutes(
    ordered: readonly SupervisedRoute[]
): SupervisedRoute[] {
    const claimed = new Set<string>()
    const names = new Set<string>()
    const out: SupervisedRoute[] = []
    for (const route of ordered) {
        if (names.has(route.name)) continue
        const hosts = route.hosts.filter((host) => !claimed.has(host))
        const label =
            route.label !== null && !claimed.has(`label:${route.label}`)
                ? route.label
                : null
        if (hosts.length === 0 && label === null) continue
        for (const host of hosts) claimed.add(host)
        if (label !== null) claimed.add(`label:${label}`)
        names.add(route.name)
        out.push({ ...route, hosts, label })
    }
    return out
}

/** A service's ingress visibility, from its network config (default `public`). */
export function serviceVisibility(
    network: { visibility?: unknown } | null | undefined
): RouteVisibility {
    const parsed = routeVisibilitySchema.safeParse(network?.visibility)
    return parsed.success ? parsed.data : 'public'
}

/** Sluggify a hostname into a stable router key (lowercase alnum + dash). */
export function routeNameFromHost(host: string): string {
    const slug = host
        .toLowerCase()
        .replace(/[*]+/g, 'wildcard')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60)
    return `${ROUTE_NAME_PREFIX}${slug}`
}

/**
 * Stable router key for a status-page custom-domain route (`status-<slug>`).
 * Prefixing with `status-` keeps it clear of `deploy-` service routes while the
 * length cap keeps the key inside the supervised-route grammar.
 */
export function statusPageRouteName(host: string): string {
    const slug = host
        .toLowerCase()
        .replace(/[*]+/g, 'wildcard')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 72)
        .replace(/-+$/g, '')
    return `status-${slug === '' ? 'page' : slug}`
}

/**
 * A mapping's `basePath` as a Traefik rule can carry it: one leading slash, no trailing one, and only path-safe
 * characters. Null means "the whole host" (empty or `/`), or a path unsafe to interpolate — the host still routes,
 * just without a prefix.
 */
export function normalizeBasePath(
    raw: string | null | undefined
): string | null {
    if (raw === null || raw === undefined) return null
    const trimmed = raw.trim()
    if (trimmed === '' || trimmed === '/') return null
    if (!/^[A-Za-z0-9._~/-]+$/.test(trimmed)) return null
    const withLead = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
    const withoutTrail = withLead.replace(/\/+$/, '')
    return withoutTrail === '' ? null : withoutTrail
}

/** Extract the hostname from a URL-ish string (`https://app.x.com/path` → `app.x.com`). */
export function hostnameOf(urlOrHost: string): string | null {
    const trimmed = urlOrHost.trim()
    if (trimmed === '') return null
    if (/^[a-z0-9.-]+$/i.test(trimmed) && !trimmed.includes('/')) {
        return trimmed.toLowerCase()
    }
    try {
        const host = new URL(
            trimmed.includes('://') ? trimmed : `http://${trimmed}`
        ).hostname
        return host !== '' ? host : null
    } catch {
        return null
    }
}

/** Route target stored in a status-page domain route binding, or null when unusable. */
function routeTargetOfBinding(binding: {
    readonly targetKind: string | null
    readonly targetName: string | null
    readonly targetPort: number | null
    readonly targetUrl: string | null
}): SupervisedRoute['target'] | null {
    switch (binding.targetKind) {
        case 'api':
            return { kind: 'api' }
        case 'container': {
            const name = binding.targetName?.trim() ?? ''
            const port = binding.targetPort
            if (name === '' || port === null || port < 1) return null
            return { kind: 'container', name, port }
        }
        case 'url': {
            const url = parseRouteUrl(binding.targetUrl)
            return url === null ? null : { kind: 'url', url }
        }
        default:
            return null
    }
}

export type PlatformRoutesSourceShape = {
    /**
     * All supervised routes from the database.
     *
     * Order is precedence: global address first, then deployments (newest first), then previews. The FIRST source to claim a
     * host or a label keeps it, and a later route keeps only what nobody claimed before it, so an older deployment can never
     * take a label back from the newer one that superseded it.
     */
    readonly listSupervisedRoutes: () => Effect.Effect<
        SupervisedRoute[],
        StorageFailure | PlatformRoutesInvalid
    >
}

export class PlatformRoutesSource extends Context.Service<
    PlatformRoutesSource,
    PlatformRoutesSourceShape
>()('shared/PlatformRoutesSource') {
    /** The database is a constructor argument: the module builds it over the global `DatabasePort`. */
    static readonly live = class PlatformRoutesSourceImpl implements PlatformRoutesSourceShape {
        constructor(
            private readonly database: Context.Service.Shape<
                typeof DatabasePort
            >
        ) {}

        /** Global public address (hostname / tunnel) → this API. */
        private globalHostnameRoutes(): Effect.Effect<
            SupervisedRoute[],
            StorageFailure
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db.select().from(nodeNetworkConfig).limit(1)
                )
                const config = rows[0]
                if (config === undefined) return []

                const routes: SupervisedRoute[] = []

                // Every public entry point of the node terminates at the platform
                // TRAEFIK: a domain (Host → API) or a public IP (Host(<ip>) → API)
                // both resolve here — Traefik is the single gateway, and deployments
                // route by their own Host rules. The STACK's tunnel wildcard also enters
                // Traefik, which routes it by matching the Host against these routes.
                //
                // The per-node tunnel hostname is gone: the tunnel belongs to the stack
                // (a single wildcard rule covers every app), so there is no per-node
                // hostname to publish here.
                const publicHost = hostnameOf(config.publicAddress ?? '')
                if (publicHost !== null) {
                    routes.push({
                        name: routeNameFromHost(publicHost),
                        label: null,
                        hosts: [publicHost],
                        basePath: null,
                        visibility: 'public',
                        source: 'global-hostname',
                        target: { kind: 'api' },
                    })
                }

                return routes
            })
        }

        /** Successful deployments → their container:port. */
        private deploymentRoutes(): Effect.Effect<
            SupervisedRoute[],
            StorageFailure
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            deployment: deployments,
                            service: services,
                        })
                        .from(deployments)
                        .innerJoin(
                            services,
                            eq(deployments.serviceId, services.id)
                        )
                        .where(
                            inArray(deployments.status, [
                                'success',
                                'deploying',
                            ])
                        )
                        .orderBy(desc(deployments.createdAt))
                )

                // Newest first: the first deployment of a service claims its label, so the
                // label always routes to the latest successful deployment. A deploying
                // row only participates while its runner published a live canary window.
                const routes: SupervisedRoute[] = []
                const now = Date.now()
                for (const { deployment, service } of rows) {
                    const port = service.port
                    const sleeping =
                        deployment.status === 'success' &&
                        isPreviewSleeping(deployment.metadata)

                    const label = dnsLabel(service.id, deployment.environment)
                    const base = {
                        name: routeNameFromHost(label),
                        label,
                        hosts: [],
                        basePath: null,
                        visibility: serviceVisibility(service.network),
                        source: 'deployment' as const,
                    }
                    if (deployment.status === 'deploying') {
                        const canary = activeCanaryWindow(
                            deployment.metadata,
                            now
                        )
                        if (canary === null || port === null || port < 1) {
                            continue
                        }
                        // A 100% step is a cutover, not a weighted split: the
                        // ingress can address the new container/service
                        // directly while the row is still `deploying`.
                        if (canary.newWeight >= 100) {
                            routes.push({
                                ...base,
                                target: {
                                    kind: 'container',
                                    name: canary.newContainerName,
                                    port,
                                },
                            })
                            continue
                        }
                        const weighted = [
                            ...(canary.oldWeight > 0
                                ? [
                                      {
                                          name: canary.oldContainerName,
                                          port,
                                          weight: canary.oldWeight,
                                      },
                                  ]
                                : []),
                            ...(canary.newWeight > 0
                                ? [
                                      {
                                          name: canary.newContainerName,
                                          port,
                                          weight: canary.newWeight,
                                      },
                                  ]
                                : []),
                        ]
                        if (weighted.length === 1) {
                            const only = weighted[0]
                            if (only === undefined) continue
                            routes.push({
                                ...base,
                                target: {
                                    kind: 'container',
                                    name: only.name,
                                    port,
                                },
                            })
                            continue
                        }
                        if (weighted.length < 2) continue
                        routes.push({
                            ...base,
                            target: {
                                kind: 'weighted',
                                servers: weighted,
                            },
                        })
                        continue
                    }

                    // A sleeping deployment has no containers left. Its lane
                    // must keep serving the wake page instead of a backend
                    // name the engine already removed.
                    if (sleeping) {
                        routes.push({
                            ...base,
                            target: previewGatewayTarget(),
                        })
                        continue
                    }

                    // A Kubernetes/Nomad runner publishes a URL target instead of a
                    // Docker container. It wins over the container target: there is
                    // no container name for this deployment.
                    const routeUrl = deploymentRouteUrl(deployment.metadata)
                    if (routeUrl !== null) {
                        routes.push({
                            ...base,
                            target: { kind: 'url', url: routeUrl },
                        })
                        continue
                    }

                    const containerName = deployment.containerName?.trim()
                    if (!containerName || port === null || port < 1) {
                        continue
                    }

                    // Hosts are NOT taken from the deployment: `domainUrl` is frozen at deploy time and
                    // `service.customDomains` is free text. A public hostname becomes a route only through a
                    // verified service-domain mapping (`serviceDomainRoutes`), so binding a domain needs no deploy.
                    // The service id, not its name: a name is not unique, and two
                    // services sharing one label silently overwrote each other's lane.
                    // The environment is part of it too: production and staging of one
                    // service are two live releases and each needs its own lane.
                    routes.push({
                        ...base,
                        target: {
                            kind: 'container',
                            name: containerName,
                            port,
                        },
                    })
                }
                return routes
            })
        }

        /**
         * Every recent successful deployment → its own internal host.
         *
         * The console uses this to open ANY deployment, including one whose
         * service has no domain, is not routed on the public lane, or belongs to
         * a stopped/experimental environment. The label is unique per deployment
         * and the visibility is `private`: it appears on the local and mesh
         * lanes, never on the public one.
         */
        private deploymentAccessRoutes(): Effect.Effect<
            SupervisedRoute[],
            StorageFailure
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            deployment: deployments,
                            service: services,
                        })
                        .from(deployments)
                        .innerJoin(
                            services,
                            eq(deployments.serviceId, services.id)
                        )
                        .where(eq(deployments.status, 'success'))
                        .orderBy(desc(deployments.createdAt))
                        .limit(100)
                )
                const routes: SupervisedRoute[] = []
                for (const { deployment, service } of rows) {
                    const containerName = deployment.containerName?.trim()
                    const port = service.port
                    const routeUrl = deploymentRouteUrl(deployment.metadata)
                    const label = dnsLabel(`d-${deployment.id}`)
                    const sleeping = isPreviewSleeping(deployment.metadata)
                    let target: SupervisedRoute['target']
                    if (sleeping) {
                        target = previewGatewayTarget()
                    } else if (routeUrl !== null) {
                        target = { kind: 'url', url: routeUrl }
                    } else {
                        if (!containerName || port === null || port < 1) {
                            continue
                        }
                        target = {
                            kind: 'container',
                            name: containerName,
                            port,
                        }
                    }
                    routes.push({
                        name: routeNameFromHost(label),
                        label,
                        hosts: [],
                        basePath: null,
                        visibility: 'private',
                        source: 'deployment',
                        target,
                    })
                }
                return routes
            })
        }

        /**
         * Verified service-domain mappings → the container of that service's newest successful deployment.
         *
         * This is the ONE source of custom hosts (NET-015). A mapping carries the host (subdomain or apex), an
         * optional `basePath` and whether it is primary; a mapping whose domain is unverified routes nothing. The
         * newest successful deployment supplies the container, so a rollback (a fake row without a container name)
         * is skipped rather than routed to a name that does not exist.
         */
        private serviceDomainRoutes(): Effect.Effect<
            SupervisedRoute[],
            StorageFailure
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            mapping: serviceDomainMappings,
                            domain: projectDomains,
                            service: services,
                            deployment: deployments,
                        })
                        .from(serviceDomainMappings)
                        .innerJoin(
                            projectDomains,
                            eq(
                                serviceDomainMappings.projectDomainId,
                                projectDomains.id
                            )
                        )
                        .innerJoin(
                            services,
                            eq(serviceDomainMappings.serviceId, services.id)
                        )
                        .innerJoin(
                            deployments,
                            and(
                                eq(deployments.serviceId, services.id),
                                eq(deployments.status, 'success')
                            )
                        )
                        .where(
                            eq(projectDomains.verificationStatus, 'verified')
                        )
                        .orderBy(
                            desc(deployments.createdAt),
                            serviceDomainMappings.createdAt
                        )
                )

                const routes: SupervisedRoute[] = []
                const claimed = new Set<string>()
                for (const { mapping, domain, service, deployment } of rows) {
                    if (claimed.has(mapping.id)) continue
                    claimed.add(mapping.id)
                    const containerName = deployment.containerName?.trim()
                    const port = service.port
                    const routeUrl = deploymentRouteUrl(deployment.metadata)
                    const host =
                        mapping.subdomain === null
                            ? domain.domain
                            : `${mapping.subdomain}.${domain.domain}`
                    const basePath = normalizeBasePath(mapping.basePath)
                    let target: SupervisedRoute['target']
                    if (routeUrl !== null) {
                        target = { kind: 'url', url: routeUrl }
                    } else {
                        if (!containerName || port === null || port < 1) {
                            continue
                        }
                        target = {
                            kind: 'container',
                            name: containerName,
                            port,
                        }
                    }
                    routes.push({
                        name: routeNameFromHost(`${host}${basePath ?? ''}`),
                        label: null,
                        hosts: [host],
                        basePath,
                        visibility: serviceVisibility(service.network),
                        source: 'custom-domain',
                        target,
                    })
                }
                return routes
            })
        }

        /** Active preview environments → their deployment container. */
        private previewRoutes(): Effect.Effect<
            SupervisedRoute[],
            StorageFailure
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            preview: previewEnvironments,
                            deployment: deployments,
                            service: services,
                        })
                        .from(previewEnvironments)
                        .innerJoin(
                            deployments,
                            eq(previewEnvironments.deploymentId, deployments.id)
                        )
                        .innerJoin(
                            services,
                            eq(deployments.serviceId, services.id)
                        )
                        .where(
                            and(
                                eq(previewEnvironments.isActive, true),
                                eq(deployments.status, 'success')
                            )
                        )
                )

                const routes: SupervisedRoute[] = []
                for (const { preview, deployment, service } of rows) {
                    const containerName = deployment.containerName?.trim()
                    const port = service.port
                    const routeUrl = deploymentRouteUrl(deployment.metadata)
                    const host = hostnameOf(preview.fullDomain)
                    if (host === null) continue
                    if (
                        routeUrl === null &&
                        (!containerName || port === null || port < 1)
                    )
                        continue

                    const sleeping = isPreviewSleeping(deployment.metadata)
                    let target: SupervisedRoute['target']
                    if (sleeping) {
                        target = previewGatewayTarget()
                    } else if (routeUrl !== null) {
                        target = { kind: 'url', url: routeUrl }
                    } else if (containerName && port !== null && port >= 1) {
                        target = {
                            kind: 'container',
                            name: containerName,
                            port,
                        }
                    } else {
                        continue
                    }
                    routes.push({
                        name: routeNameFromHost(host),
                        // One local lane per preview. The subdomain is unique in
                        // the preview table, and using it keeps the local host
                        // identical to the public one (`pr-123.deployer.localhost`),
                        // so the wake gateway resolves the same host it serves.
                        label: dnsLabel(preview.subdomain),
                        hosts: [host],
                        basePath: null,
                        visibility: serviceVisibility(service.network),
                        source: 'preview',
                        target,
                    })
                }
                return routes
            })
        }

        /**
         * Verified active status-page custom domains → the published status-page
         * route binding (public lane, stored TLS lane).
         *
         * The binding is the publication fact: a domain without a `published`
         * binding routes nothing, an inactive page/unverified/disabled domain
         * drops out even if an old binding row survived, and a refused/withdrawn
         * binding never produces a route (no fake success). The binding carries
         * the backend target resolved by the status-domain route publisher.
         */
        private statusPageDomainRoutes(): Effect.Effect<
            SupervisedRoute[],
            StorageFailure
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            domain: statusPageCustomDomains,
                            page: statusPages,
                            binding: statusPageDomainRouteBindings,
                        })
                        .from(statusPageDomainRouteBindings)
                        .innerJoin(
                            statusPageCustomDomains,
                            eq(
                                statusPageDomainRouteBindings.domainId,
                                statusPageCustomDomains.id
                            )
                        )
                        .innerJoin(
                            statusPages,
                            eq(
                                statusPageCustomDomains.statusPageId,
                                statusPages.id
                            )
                        )
                        .where(
                            and(
                                eq(
                                    statusPageDomainRouteBindings.status,
                                    'published'
                                ),
                                eq(
                                    statusPageCustomDomains.verificationStatus,
                                    'verified'
                                ),
                                eq(statusPageCustomDomains.isActive, true),
                                eq(statusPages.isEnabled, true),
                                eq(
                                    statusPages.organizationId,
                                    statusPageCustomDomains.organizationId
                                ),
                                eq(
                                    statusPageDomainRouteBindings.organizationId,
                                    statusPageCustomDomains.organizationId
                                )
                            )
                        )
                        .orderBy(desc(statusPageCustomDomains.createdAt))
                )

                const routes: SupervisedRoute[] = []
                for (const { domain, page, binding } of rows) {
                    if (domain.verificationStatus !== 'verified') continue
                    if (!domain.isActive) continue
                    if (!page.isEnabled) continue
                    if (page.organizationId !== domain.organizationId) continue
                    if (binding.status !== 'published') continue
                    if (binding.organizationId !== domain.organizationId)
                        continue
                    if (binding.hostname !== domain.hostname) continue
                    const target = routeTargetOfBinding(binding)
                    if (target === null) continue
                    if (binding.tlsLane === null || binding.tlsMode === null) {
                        continue
                    }
                    const name = /^[a-z0-9-]{1,80}$/.test(binding.routeName)
                        ? binding.routeName
                        : statusPageRouteName(domain.hostname)
                    routes.push({
                        name,
                        label: null,
                        hosts: [domain.hostname],
                        basePath: null,
                        visibility: 'public',
                        source: 'status-page',
                        tls: {
                            lane: binding.tlsLane,
                            mode: binding.tlsMode,
                        },
                        target,
                    })
                }
                return routes
            })
        }

        listSupervisedRoutes(): ReturnType<
            PlatformRoutesSourceShape['listSupervisedRoutes']
        > {
            return Effect.gen({ self: this }, function* () {
                const ordered = [
                    ...(yield* this.globalHostnameRoutes()),
                    ...(yield* this.deploymentRoutes()),
                    ...(yield* this.deploymentAccessRoutes()),
                    ...(yield* this.serviceDomainRoutes()),
                    ...(yield* this.previewRoutes()),
                    ...(yield* this.statusPageDomainRoutes()),
                ]
                return yield* Effect.try({
                    try: () =>
                        z
                            .array(supervisedRouteSchema)
                            .parse(dedupeRoutes(ordered)),
                    catch: (cause) => new PlatformRoutesInvalid({ cause }),
                })
            })
        }
    }
}
