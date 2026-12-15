/**
 * TraefikIngressConfigService — the ONE dynamic configuration every ingress task
 * polls from the API (Traefik's HTTP provider).
 *
 * ── WHY THE API SERVES IT INSTEAD OF WRITING FILES ──────────────────────────
 * Routes used to be YAML files the API wrote into a named volume that Traefik's
 * file provider watched. A named volume is NODE-LOCAL: on a multi-node cluster
 * the ingress on every other node mounted its own empty copy and routed nothing.
 * Serving the configuration over HTTP gives every node the identical answer, needs
 * no Docker socket and no volume in Traefik, and a node that loses the API keeps
 * routing with the last configuration it fetched.
 *
 * ── WHAT IS IN IT ───────────────────────────────────────────────────────────
 * Every route is built ONCE, lane-agnostic, then `buildLaneTraefikConfig` attaches
 * it to the lanes its visibility allows:
 *
 *   platform-api / platform-web / console   labels api, web       console visibility
 *   platform-setup                          label  setup          console visibility
 *   deployments, previews                   label  <svc>-<proj>   service visibility
 *   global address, per-service domains     public hosts only     public
 */

import { readFile } from 'node:fs/promises'

import { Context, Effect, Option } from 'effect'

import {
    enabledLanes,
    type RouteVisibility,
} from '@deployer/contracts-entities/entities/ingress/index'
import { DockerEngine } from '@deployer/docker'

import { EdgeProviderRegistry } from '../../../edge/edge-provider.registry'
import { TlsLaneConfigService } from '../../../platform-ingress/services/tls-lane-config/tls-lane-config.service'
import { IngressLanesService } from '../../../platform-ingress/services/ingress-lanes/ingress-lanes.service'
import {
    buildLaneTraefikConfig,
    LANE_ENTRYPOINTS,
    TRAEFIK_ACME_RESOLVER,
    type LaneRoute,
    type LaneService,
} from '../../../platform-ingress/services/lane-traefik-config/lane-traefik-config'
import { PlatformConfigService } from '../../../platform-ingress/services/platform-config.service'
import { PLATFORM_WEB_INTERNAL_PORT } from '../../../platform-ingress/services/platform-names'
import { PlatformPaths } from '../../../platform-ingress/services/platform-paths'
import { PlatformRoutesSource } from '../../../platform-ingress/services/platform-routes-source/platform-routes-source.service'
import { resolveSelfContainerName } from '../../../platform-ingress/services/platform-self-resolver'
import { PlatformWebTargetService } from '../../../platform-ingress/services/platform-web-target/platform-web-target.service'
import {
    isReservedHost,
    isReservedLabel,
    reservedHosts,
} from '../../../platform-ingress/services/reserved-hosts/reserved-hosts'
import { TraefikRepository } from '../../repositories/traefik.repository'

import {
    mergePublishedIngress,
    selectLiveIngressDocuments,
} from '../published-ingress/published-ingress'
import { PublishedIngressStore } from '../published-ingress-store.service'

import type { EnvService } from '../../../../../config/env/env.module'
import type { HostnameService } from '../../../platform-ingress/services/hostname/hostname.service'
import type { SupervisedRoute } from '../../../platform-ingress/services/platform-routes-source/platform-routes-source.service'

/** The router that answers the console's single URL on the platform's own hosts. */
export const PLATFORM_WEB_CONSOLE_PATH = '/manage/web-app'
/** The handover's destination page — exempt from the setup-host redirect. */
const SETUP_DONE_PATH = '/setup/done'

const SERVICES = {
    api: 'platform-api-svc',
    web: 'platform-web-svc',
    console: 'platform-web-console-svc',
    setup: 'platform-setup-svc',
} as const
const SETUP_REDIRECT_MIDDLEWARE = 'platform-setup-redirect'

// Explicit priorities: the setup host is DEDICATED (nothing else may claim it), and
// the console rule must beat the Host-only platform routers on its path.
const PRIORITY = { console: 2000, setup: 3000, setupRedirect: 3100 } as const

/** Where `setup.<host>` points right now. */
export type SetupRouteTarget = {
    url: string
    /** True while setup's own wizard still serves the hostname (mid-handover). */
    servedBySetup: boolean
}

/** Accept a bare host or a `Host(...)` rule back into a host. */
function extractHost(fullDomain: string | null | undefined): string | null {
    if (
        fullDomain === undefined ||
        fullDomain === null ||
        fullDomain.trim() === ''
    )
        return null
    if (fullDomain.includes('`'))
        return /^Host\(`([^`]+)`\)$/.exec(fullDomain.trim())?.[1] ?? null
    try {
        return (
            new URL(
                fullDomain.includes('://') ? fullDomain : `http://${fullDomain}`
            ).hostname || null
        )
    } catch {
        return null
    }
}

/** The prefix-stripping middleware a mapping with a `basePath` needs, named after its route. */
const STRIP_PREFIX = 'strip-prefix'

/** The read routes a domain adds to the configuration, before lanes are applied. */
const toLaneRoute = (
    route: SupervisedRoute,
    apiBackendUrl: string,
    middlewares: Record<string, unknown>
) => {
    const service = `${route.name}-svc`
    // A mapping on `/api` routes that prefix and strips it: the container keeps serving `/`, the host sees `/api`.
    const strip =
        route.basePath === null ? null : `${STRIP_PREFIX}-${route.name}`
    if (strip !== null)
        middlewares[strip] = {
            stripPrefix: { prefixes: [route.basePath] },
        }
    const backend: LaneService =
        route.target.kind === 'api'
            ? apiBackendUrl
            : route.target.kind === 'container'
              ? `http://${route.target.name}:${String(route.target.port)}`
              : route.target.kind === 'url'
                ? route.target.url
                : {
                      weighted: route.target.servers.map((server, index) => ({
                          name: `${service}-${String(index)}`,
                          url: `http://${server.name}:${String(server.port)}`,
                          weight: server.weight,
                      })),
                  }
    return {
        service,
        backend,
        route: {
            name: route.name,
            labels: route.label === null ? [] : [route.label],
            publicHosts: route.hosts,
            visibility: route.visibility,
            service,
            ...(route.basePath === null
                ? {}
                : {
                      ruleSuffix: `&& PathPrefix(\`${route.basePath}\`)`,
                      middlewares: strip === null ? [] : [strip],
                      // The prefix rule is narrower than a bare host rule on the same host: give it the win.
                      priority: 1000 + route.basePath.length,
                  }),
        } satisfies LaneRoute,
    }
}

/**
 * A route the platform did not build itself may not claim a reserved host or label.
 * Returns null when dropping them leaves nothing to publish.
 */
function withoutReservedHosts(
    route: LaneRoute,
    reserved: ReadonlySet<string>
): LaneRoute | null {
    const labels = route.labels.filter((label) => !isReservedLabel(label))
    const publicHosts = route.publicHosts?.filter(
        (host) => !isReservedHost(host, reserved)
    )
    if (labels.length === 0 && (publicHosts?.length ?? 0) === 0) return null
    return { ...route, labels, publicHosts }
}

/**
 * Tag and implementation together: the tag is the contract, `live` the one implementation.
 *
 * The env accessor and the hostname grammar arrive as constructor arguments: both are synchronous Nest
 * providers that an operation cannot yield, and the module supplies them with a `useFactory` that only
 * calls `new .live(...)`. Every database- and platform-backed collaborator is yielded in the operation
 * that needs it.
 */
class TraefikIngressConfigServiceImpl {
    constructor(
        private readonly env: EnvService,
        private readonly hostnames: HostnameService
    ) {}

    /** The API's own backend on the platform overlay. */
    private apiBackend() {
        return Effect.gen({ self: this }, function* () {
            // The split architecture serves the API from ANOTHER process: this builder runs where the lanes live, which
            // is not the public API. `DEPLOYER_API_URL` names it, and it is also what lets a host with no engine socket
            // serve the dynamic configuration at all (no container to inspect).
            const explicit = (this.env.get('DEPLOYER_API_URL') ?? '').trim()
            if (explicit !== '') return explicit
            const dockerEngine = yield* DockerEngine
            const name = yield* resolveSelfContainerName(
                dockerEngine.containers,
                this.env
            )
            return `http://${name}:${String(this.env.get('API_PORT'))}`
        })
    }

    private setupTarget(apiBackendUrl: string) {
        const fallback: SetupRouteTarget = {
            url: apiBackendUrl,
            servedBySetup: false,
        }
        return Effect.gen({ self: this }, function* () {
            const file = PlatformPaths.setupConfigFile(
                this.env.get('TRAEFIK_CONFIG_BASE_PATH')
            )
            const content = yield* Effect.tryPromise({
                try: () => readFile(file, 'utf8'),
                catch: (cause) => cause,
            }).pipe(Effect.catch(() => Effect.succeed(null)))
            if (content === null) return fallback
            const url = /url:\s*"?([^"\s]+)"?/.exec(content)?.[1]
            if (url === undefined) return fallback
            // Two ways the boot authority points the hostname at the done page: a
            // server URL that carries the path, or a `replacePath` middleware (the
            // form it writes, because Traefik ignores a load-balancer server's path).
            // Both mean setup has handed over; a bare backend URL does not.
            const rewritten = /replacePath:\s*\n\s*path:\s*"?([^"\s]+)"?/.exec(
                content
            )?.[1]
            const target = rewritten ?? new URL(url).pathname
            return target.startsWith(SETUP_DONE_PATH)
                ? fallback
                : { url, servedBySetup: true }
        })
    }

    /** The managed web app's own public surfaces: custom origin plus dedicated tunnel hostname. */
    private managedWebPublicHosts() {
        return Effect.gen(function* () {
            const platformConfig = yield* PlatformConfigService
            const hosts: string[] = []
            const origin = yield* platformConfig.getManagedWebOrigin()
            if (origin !== null) hosts.push(origin)
            const tunnel = yield* platformConfig.getManagedWebTunnel()
            if (tunnel !== null) hosts.push(tunnel.hostname)
            return [...new Set(hosts)]
        })
    }

    /** DB-driven routes: global address, deployments, previews. Empty before the global DB exists. */
    private domainRoutes(
        apiBackendUrl: string,
        services: Record<string, LaneService>,
        middlewares: Record<string, unknown>
    ) {
        return Effect.gen(function* () {
            const routesSource = yield* PlatformRoutesSource
            const supervised: SupervisedRoute[] =
                yield* routesSource.listSupervisedRoutes()
            return supervised.map((route) => {
                const {
                    service,
                    backend,
                    route: laneRoute,
                } = toLaneRoute(route, apiBackendUrl, middlewares)
                services[service] = backend
                return laneRoute
            })
        }).pipe(
            Effect.catch((error) =>
                Effect.logDebug(
                    `Domain routes deferred — global DB not ready (${error.message})`
                ).pipe(Effect.as([] as LaneRoute[]))
            )
        )
    }

    /** Per-service domains registered in the traefik tables, skipping hosts already routed. */
    private serviceConfigRoutes(
        claimed: ReadonlySet<string>,
        services: Record<string, LaneService>
    ) {
        return Effect.gen(function* () {
            const traefikRepository = yield* TraefikRepository
            const configs = yield* traefikRepository
                .getAllServiceConfigs(true)
                .pipe(Effect.catch(() => Effect.succeed([])))
            const routes: LaneRoute[] = []
            const seen = new Set([...claimed].map((host) => host.toLowerCase()))
            for (const config of configs) {
                const host = extractHost(config.fullDomain)
                if (
                    host === null ||
                    config.port < 1 ||
                    seen.has(host.toLowerCase())
                )
                    continue
                seen.add(host.toLowerCase())
                const targets = yield* traefikRepository
                    .getServiceTargetsByConfigId(config.id, true)
                    .pipe(Effect.catch(() => Effect.succeed([])))
                const active = targets.find(
                    (t) => t.isActive !== false && Boolean(t.url)
                )
                const name = `svc-${config.id.slice(0, 8)}`
                services[`${name}-svc`] =
                    active?.url ?? `http://${host}:${String(config.port)}`
                const visibility: RouteVisibility = 'public'
                routes.push({
                    name,
                    labels: [],
                    publicHosts: [host],
                    visibility,
                    service: `${name}-svc`,
                })
            }
            return routes
        })
    }

    /** Where `setup.<host>` points. Setup declares its hostname's backend in its handover file. */
    setupRouteTarget(apiBackend: string): Effect.Effect<SetupRouteTarget> {
        return this.setupTarget(apiBackend)
    }

    /**
     * The active published lane documents.
     *
     * A read failure is returned, not swallowed into `[]`: Traefik's HTTP provider keeps
     * the last good configuration when the endpoint fails, while a 200 with the published
     * routes missing would replace every tenant route with a 404. A missing table during a
     * rolling upgrade is reported the same way and the next poll retries.
     */
    private publishedLaneDocuments() {
        return Effect.gen(function* () {
            const store = yield* PublishedIngressStore
            return yield* store
                .listActive()
                .pipe(
                    Effect.tapError((error) =>
                        Effect.logWarning(
                            `Published ingress documents unavailable; keeping the last served configuration (${error.message})`
                        )
                    )
                )
        })
    }

    /** The ONE dynamic configuration every ingress task polls. */
    buildDynamicConfig() {
        return Effect.gen({ self: this }, function* () {
            const lanes = yield* IngressLanesService
            const edges = yield* EdgeProviderRegistry
            const webTarget = yield* PlatformWebTargetService

            // The lanes are the one thing without a safe default here: no lanes, no configuration to serve.
            const current = yield* lanes.getLanes()
            const publicAcme = edges.ingressPlan(current).tls === 'acme'
            const reserved = reservedHosts([
                this.hostnames.localDomain(),
                current.private.domain,
                current.public?.domain,
            ])
            const apiUrl = yield* this.apiBackend()
            const consoleVisibility = current.consoleVisibility

            const routes: LaneRoute[] = []
            const services: Record<string, LaneService> = {
                [SERVICES.api]: apiUrl,
            }
            const middlewares: Record<string, unknown> = {}

            const surfaces = current.surfaces
            const apiPath = surfaces.api.path
            const consoleHost = surfaces.console.host
            const consoleEnabled = surfaces.console.enabled
            const apiHost = surfaces.api.host
            const apiStrip = apiPath === null ? null : 'strip-platform-api'
            if (apiStrip !== null) {
                middlewares[apiStrip] = {
                    stripPrefix: { prefixes: [apiPath] },
                }
            }

            routes.push({
                name: 'platform-api',
                labels: ['api'],
                ...(apiHost === null
                    ? {}
                    : { publicHosts: [apiHost], publicHostOnly: true }),
                visibility: consoleVisibility,
                service: SERVICES.api,
                ...(apiStrip === null
                    ? {}
                    : {
                          publicRuleSuffix: `&& PathPrefix(\`${String(apiPath)}\`)`,
                          publicMiddlewares: [apiStrip],
                      }),
            })

            // The managed web app's own public surface (custom origin, dedicated tunnel hostname) is reachable on the public lane only.
            const extraWebHosts = yield* this.managedWebPublicHosts()
            const web = yield* webTarget.resolveWebTarget()
            // A compose-side web (the dashboard in the dev stack) listens on its own port, named by
            // `NEXT_PUBLIC_APP_PORT`; the managed web's fixed internal port is the fallback.
            const webPort =
                String(this.env.get('NEXT_PUBLIC_APP_PORT') ?? '').trim() ||
                String(PLATFORM_WEB_INTERNAL_PORT)
            const webBackend = web === null ? null : `http://${web}:${webPort}`
            if (webBackend !== null && consoleEnabled) {
                services[SERVICES.web] = webBackend
                routes.push({
                    name: 'platform-web',
                    labels: ['web'],
                    ...(consoleHost === null
                        ? { publicHosts: extraWebHosts }
                        : {
                              publicHosts: [consoleHost, ...extraWebHosts],
                              publicHostOnly: true,
                          }),
                    visibility: consoleVisibility,
                    service: SERVICES.web,
                })
                // A console PREFIX is an additional entry point: the host root keeps
                // serving the app (assets, in-app links), and `/<prefix>` strips it and
                // serves the same app. Deeper navigation returns to the root, which is
                // why the prefix is described as an entry point, not a mount point.
                const consolePath = surfaces.console.path
                if (consolePath !== null) {
                    const consoleStrip = 'strip-platform-console'
                    middlewares[consoleStrip] = {
                        stripPrefix: { prefixes: [consolePath] },
                    }
                    routes.push({
                        name: 'platform-web-prefix',
                        labels: ['web'],
                        ...(consoleHost === null
                            ? { publicHosts: extraWebHosts }
                            : {
                                  publicHosts: [consoleHost, ...extraWebHosts],
                                  publicHostOnly: true,
                              }),
                        visibility: consoleVisibility,
                        service: SERVICES.web,
                        publicRuleSuffix: `&& PathPrefix(\`${consolePath}\`)`,
                        publicMiddlewares: [consoleStrip],
                        priority: 1000 + consolePath.length,
                    })
                }
            }

            // One console URL, two visuals: the web app when it runs, the API's HTML console when it does not.
            //
            // The legacy `/manage/web-app` prefix exists only for the API's own console. The managed web app is a
            // Next.js app served at its host root; proxying `/manage/web-app` to it would answer 404 (assets and
            // in-app links are absolute), so the prefix is published only when the API console is the backend.
            const webConsoleServed = webBackend !== null && consoleEnabled
            services[SERVICES.console] = webConsoleServed ? webBackend : apiUrl
            if (!webConsoleServed) {
                routes.push({
                    name: 'platform-web-console',
                    labels: ['api', 'web'],
                    publicHosts: [
                        ...(apiHost === null ? [] : [apiHost]),
                        ...(consoleHost === null ? [] : [consoleHost]),
                        ...extraWebHosts,
                    ],
                    ...(apiHost === null && consoleHost === null
                        ? {}
                        : { publicHostOnly: true }),
                    visibility: consoleVisibility,
                    service: SERVICES.console,
                    ruleSuffix: `&& PathPrefix(\`${PLATFORM_WEB_CONSOLE_PATH}\`)`,
                    priority: PRIORITY.console,
                })
            }

            const setup = yield* this.setupTarget(apiUrl)
            services[SERVICES.setup] = setup.url
            if (setup.servedBySetup) {
                // Mid-handover: the wizard still owns its hostname, unchanged.
                routes.push({
                    name: 'platform-setup',
                    labels: ['setup'],
                    visibility: consoleVisibility,
                    service: SERVICES.setup,
                    priority: PRIORITY.setup,
                })
            } else {
                // After onboarding: a RELOAD of the wizard URL goes to the console, while the done page itself still renders.
                //
                // The redirect MUST cross hosts: a bare path would be resolved by the browser against `setup.<host>`, which does not
                // serve the console (a 401). With the managed web app running, the dashboard is the console and lives at its own
                // host root; the legacy API-console prefix is used only when the API's HTML console is the backend.
                middlewares[SETUP_REDIRECT_MIDDLEWARE] = {
                    redirectRegex: {
                        regex: '^https?://[^/]+/?$',
                        replacement: webConsoleServed
                            ? this.hostnames.webOrigin()
                            : `${this.hostnames.apiOrigin()}${PLATFORM_WEB_CONSOLE_PATH}`,
                        permanent: true,
                    },
                }
                routes.push({
                    name: 'platform-setup-redirect',
                    labels: ['setup'],
                    visibility: consoleVisibility,
                    service: SERVICES.setup,
                    ruleSuffix: `&& !PathPrefix(\`${SETUP_DONE_PATH}\`)`,
                    middlewares: [SETUP_REDIRECT_MIDDLEWARE],
                    priority: PRIORITY.setupRedirect,
                })
                routes.push({
                    name: 'platform-setup',
                    labels: ['setup'],
                    visibility: consoleVisibility,
                    service: SERVICES.setup,
                    priority: PRIORITY.setup,
                })
            }

            const claimed = new Set<string>([
                ...extraWebHosts,
                ...reserved,
                ...(apiHost === null ? [] : [apiHost]),
                ...(consoleHost === null ? [] : [consoleHost]),
            ])
            for (const route of yield* this.domainRoutes(
                apiUrl,
                services,
                middlewares
            )) {
                const kept = withoutReservedHosts(route, reserved)
                if (kept === null) {
                    yield* Effect.logWarning(
                        `Ingress route '${route.name}' claims a reserved platform host — dropped (NET-006)`
                    )
                    continue
                }
                routes.push(kept)
                for (const host of kept.publicHosts ?? []) claimed.add(host)
            }
            for (const route of yield* this.serviceConfigRoutes(
                claimed,
                services
            )) {
                const kept = withoutReservedHosts(route, reserved)
                if (kept === null) {
                    yield* Effect.logWarning(
                        `Service config route '${route.name}' claims a reserved platform host — dropped (NET-006)`
                    )
                    continue
                }
                routes.push(kept)
            }

            const staticConfig = buildLaneTraefikConfig({
                lanes: current,
                domains: {
                    local: this.hostnames.localDomain(),
                    private: current.private.domain,
                    public: current.public?.domain ?? null,
                },
                routes,
                services,
                middlewares,
                tlsResolver: TRAEFIK_ACME_RESOLVER,
                publicAcme,
            })

            // Only the entrypoints the lane state actually serves: a disabled/private-only or
            // paused public lane drops its published routers instead of inventing a listener.
            const entrypoints = new Set<string>()
            for (const lane of enabledLanes(current)) {
                entrypoints.add(
                    lane === 'public'
                        ? publicAcme
                            ? LANE_ENTRYPOINTS.publicTls.name
                            : LANE_ENTRYPOINTS.public.name
                        : LANE_ENTRYPOINTS[lane].name
                )
            }

            const published = yield* this.publishedLaneDocuments()
            const merged = mergePublishedIngress({
                base: staticConfig,
                documents: selectLiveIngressDocuments(published),
                entrypoints,
                publicAcme,
                tlsResolver: TRAEFIK_ACME_RESOLVER,
                reservedHosts: reserved,
            })
            yield* Effect.forEach(
                merged.warnings,
                (warning) => Effect.logWarning(warning),
                { discard: true }
            )
            const tlsLane = yield* Effect.serviceOption(TlsLaneConfigService)
            if (Option.isNone(tlsLane)) return merged.config
            return yield* tlsLane.value
                .applyToLaneConfig(merged.config)
                .pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `TLS lane config unavailable; serving base ingress (${error.publicMessage()})`
                        ).pipe(Effect.as(merged.config))
                    )
                )
        })
    }
}

export class TraefikIngressConfigService extends Context.Service<
    TraefikIngressConfigService,
    TraefikIngressConfigServiceShape
>()('shared/TraefikIngressConfigService') {
    static readonly live = TraefikIngressConfigServiceImpl
}

export type TraefikIngressConfigServiceShape = TraefikIngressConfigServiceImpl
