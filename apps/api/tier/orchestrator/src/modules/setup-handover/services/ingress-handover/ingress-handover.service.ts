import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { Logger } from '@nestjs/common'
import { Context } from 'effect'

import { EnvService } from '@deployer/shared/config/env/env.module'
import { writeDynamicIngressConfig } from '@deployer/shared/core/modules/traefik/services/dynamic-ingress-writer/dynamic-ingress-writer'

/**
 * The compose network alias Traefik uses to reach this app.
 *
 * A shared literal, not an env var: every profile declares the same alias
 * (`setup-dev` and `setup-prod` both set `aliases: [setup-dev, setup]`), so a
 * variable would be configuration with exactly one possible value. It IS a
 * contract with the compose files — if an alias is ever renamed, this constant
 * and the two profiles must change together.
 */
const SETUP_SERVICE_ALIAS = 'setup'

/**
 * Rewrites the two dynamic Traefik config files that decide who owns each
 * hostname, as the LAST step of onboarding.
 *
 * ── WHAT IT WRITES, AND WHY ONLY THIS ───────────────────────────────────────
 *
 *   | file               | owner   | content at handover                          |
 *   |--------------------|---------|----------------------------------------------|
 *   | dynamic-api.yml    | setup   | api.<host>   → the API (container OR swarm)  |
 *   | dynamic-setup.yml  | setup   | setup.<host> → the API's `/setup/done` page  |
 *
 * Every OTHER dynamic file belongs to the API and is written by the API's own
 * `TraefikPlatformConfigService` once it boots. Touching them here would be a
 * second writer for the same file — the exact race the per-owner file split
 * exists to prevent.
 *
 * ── WHY THE HANDOVER IS A FILE, NOT A PACKAGE DEPENDENCY ────────────────────
 * The API's route builders (`PlatformRouteConfigService`, `TraefikConfigBuilder`)
 * live in `apps/api` because they read the API's Postgres: platform config,
 * app instances, DB-driven routes. Setup has none of that and needs none of it
 * — it needs TWO routers on TWO hostnames. Importing 1.4k LOC of ingress policy
 * (plus its database) to emit four lines of YAML is exactly the over-extraction
 * the plan's §5.2 audit rejected. So the YAML is written here, explicitly, and
 * the shape is the same `http.routers` / `http.services` document the API's
 * builder emits — a file Traefik reads, not a second implementation of routing
 * policy.
 *
 * ── WHY SETUP OWNS dynamic-api.yml AT ALL ───────────────────────────────────
 * Before the API boots there is no process able to write it, and `api.<host>`
 * would be unrouted for the whole of onboarding. Setup writes the route first
 * (pointing at whatever currently answers) and re-points it after the swap, so
 * the hostname is CONTINUOUSLY answerable — plan §9.2's
 * "never let a URL change owner by disappearing" rule.
 */
class IngressHandoverServiceImpl {
    private readonly logger = new Logger('IngressHandoverService')

    /**
     * Traefik's router priority for the setup hostname.
     *
     * Higher than the API's console router (2000) on purpose: `setup.<host>` must
     * win outright for its own hostname, and an explicit value keeps that true
     * even if the API later adds a broader Host rule. Rule-length precedence would
     * probably also suffice — which is exactly why this states the intent instead
     * of relying on a tiebreak.
     */
    private static readonly SETUP_ROUTER_PRIORITY = 3000

    /** Port the web container serves on INSIDE the platform network. */
    private static readonly WEB_INTERNAL_PORT = Number(
        process.env.NEXT_PUBLIC_APP_PORT ?? 3000
    )

    constructor(private readonly env: EnvService) {}

    /**
     * Directory the live Traefik file provider watches.
     *
     * Same variable and same default as the API's own services, so both processes
     * resolve the SAME mount — a mismatch here would write the handover into a
     * directory nothing reads, and the failure would look like "Traefik ignores
     * us" rather than a config error.
     */
    configDir(): string {
        return this.env.get('TRAEFIK_CONFIG_BASE_PATH')
    }

    /** `api.<prefix>deployer.localhost` — the platform hostname grammar. */
    apiHostname(): string {
        return this.prefixedHost('api')
    }

    /** `setup.<prefix>deployer.localhost`. */
    setupHostname(): string {
        return this.prefixedHost('setup')
    }

    /**
     * `web.<prefix>deployer.localhost` — the dashboard's public surface.
     *
     * Needed by the handover to verify the dashboard is actually ROUTED before
     * declaring setup finished: the managed web container can be running while the
     * ingress has no rule for this host, which is a browser-visible 404 on the
     * operator's first click.
     */
    webHostname(): string {
        return this.prefixedHost('web')
    }

    private prefixedHost(service: 'api' | 'setup' | 'web'): string {
        const prefix = this.env.get('DEPLOYER_PREFIX')
        const base = 'deployer.localhost'
        return prefix === ''
            ? `${service}.${base}`
            : `${service}.${prefix}.${base}`
    }

    /**
     * Route `web.<host>` at the dashboard.
     *
     * ── WHY THIS EXISTS: NOTHING EVER WROTE `dynamic-web.yml` ────────────────
     * The ingress handover wrote `dynamic-api.yml` and `dynamic-setup.yml`, and the
     * API's own config service takes those over later. Neither ever wrote the WEB
     * route, and `PlatformPaths.webConfigFile()` exists but is called from NOWHERE
     * (verified: its only two references are its own definitions). The consequence
     * is a dashboard that is completely unreachable from a browser while looking
     * perfectly healthy:
     *
     *   docker port nextjs-nestjs-web-dev   → (nothing: no published port)
     *   traefik /config                     → dynamic-api.yml, dynamic-setup.yml
     *   Host: web.deployer.localhost        → 404
     *   Host: setup.deployer.localhost      → 200
     *   docker exec web-dev wget :3000      → 200   ← healthy the whole time
     *
     * The web container serves fine; the ingress simply had no rule for its
     * hostname, so Traefik answered with its own 404.
     *
     * ── WHY SETUP WRITES IT ──────────────────────────────────────────────────
     * Setup is what knows the deployment is compose-owned and WHERE the web
     * container lives (`DEPLOYER_WEB_TARGET`), and it already owns the ingress
     * directory for the other two hostnames. Writing all three from one place
     * keeps the grammar (`<service>.<prefix>deployer.localhost`) in one file.
     *
     * A null target is a legitimate answer — "this deployment serves no web" — so
     * it writes nothing and says so, rather than emitting a router pointing at a
     * container that does not exist (which would turn a clean 404 into a 502).
     */
    async pointWebAtTarget(target: string | null): Promise<void> {
        if (target === null) {
            this.logger.log(
                'No web target for this deployment — `web.<host>` stays unrouted'
            )
            return
        }

        const backend = `http://${target}:${String(IngressHandoverServiceImpl.WEB_INTERNAL_PORT)}`
        const file = path.join(this.configDir(), 'dynamic-web.yml')
        await this.write(
            file,
            this.document([
                {
                    router: 'platform-web',
                    rule: `Host(\`${this.webHostname()}\`)`,
                    service: 'setup-handover-web-svc',
                    backend,
                    // Below setup's 3000 so a mid-handover deployment still resolves
                    // `setup.<host>` first if the rules ever overlap.
                    priority: null,
                },
            ]),
            `web → ${backend}`,
            'platform-web'
        )
    }

    /**
     * Point `api.<host>` at a backend.
     *
     * Called TWICE with the same router name and different backends:
     *   1. before the swap — at whatever currently serves (the API's container
     *      address), so the hostname is never unrouted;
     *   2. after the swap — at the swarm service's DNS name.
     *
     * Reusing the router and service names across both calls is what makes this a
     * RETARGET rather than two competing routers: Traefik's file provider keys by
     * name, so the second write replaces the first atomically enough for a
     * reload, and there is never a moment with two `platform-api` routers.
     */
    async pointApiAt(backendUrl: string): Promise<void> {
        const file = path.join(this.configDir(), 'dynamic-api.yml')
        await this.write(
            file,
            this.document([
                {
                    router: 'platform-api',
                    rule: `Host(\`${this.apiHostname()}\`)`,
                    service: 'setup-handover-api-svc',
                    backend: backendUrl,
                    priority: null,
                },
            ]),
            `api → ${backendUrl}`,
            'platform-api'
        )
    }

    /**
     * Route `setup.<host>` and `web.<host>` as soon as the setup session starts.
     *
     * ── WHY THIS IS NOT `onModuleInit` ─────────────────────────────────────────
     * The orchestrator boots even on a configured node; writing ingress files there
     * would be work nobody asked for. The setup session calls this explicitly when
     * it releases the wizard.
     *
     * ── WHY THIS IS HERE AND NOT IN THE HANDOVER ─────────────────────────────
     * The handover writes `dynamic-setup.yml` at the END, pointing at the done
     * page. Nothing wrote it at the START, so `setup.<host>` had no router for the
     * whole of onboarding — the operator would see a Traefik 404 on the only page
     * that exists to fix a broken setup.
     *
     * ── WHY A FAILURE IS NON-FATAL ───────────────────────────────────────────
     * Throwing here would restart-loop the container, and a restarted container
     * still has no route: the failure would be identical on every attempt while
     * also destroying the wizard's ability to report it. Logging loudly at ERROR
     * keeps the process serving on its internal port (where compose's healthcheck
     * and the handover still work) and names the exact path to inspect.
     *
     * The handover rewrites the same file later, so a transient failure here is
     * also self-healing in the common case.
     */
    async bootstrap(): Promise<void> {
        try {
            await this.pointSetupAtSelf()
        } catch (error: unknown) {
            const detail =
                error instanceof Error ? error.message : String(error)
            this.logger.error(
                `Could not publish the wizard route — ${this.setupHostname()} will 404 until the ` +
                    `handover retries. Check that TRAEFIK_CONFIG_BASE_PATH (${this.configDir()}) is ` +
                    `writable and shared with Traefik. Cause: ${detail}`
            )
        }

        // The dashboard's route, written at boot for the same reason as setup's:
        // nothing else writes it, and an unrouted `web.<host>` is a browser-visible
        // 404 that no health check reports. Failure is non-fatal — the wizard is the
        // surface that has to keep working so the operator can see the problem.
        try {
            const webTarget = this.env.get('DEPLOYER_WEB_TARGET')?.trim() ?? ''
            await this.pointWebAtTarget(webTarget === '' ? null : webTarget)
        } catch (error: unknown) {
            const detail =
                error instanceof Error ? error.message : String(error)
            this.logger.error(
                `Could not publish the dashboard route — ${this.webHostname()} will 404. ` +
                    `Check that TRAEFIK_CONFIG_BASE_PATH (${this.configDir()}) is writable and ` +
                    `shared with Traefik. Cause: ${detail}`
            )
        }
    }

    /**
     * Point `setup.<host>` at THIS app — the wizard itself.
     *
     * Called FIRST, at boot, before any cluster or handover work. Without it the
     * hostname has no router at all until the handover rewrites the file, so the
     * operator would get a Traefik 404 for the ENTIRE onboarding — the one phase
     * whose only purpose is to be reachable.
     *
     * WHY AT BOOT AND NOT WHEN THE CLUSTER SUCCEEDS: a failed cluster is exactly
     * when the wizard matters most. It is the only surface that can show the
     * operator what went wrong and let them retry, so the route must exist before
     * the first attempt rather than after it succeeds.
     *
     * Order-independent with respect to Traefik: the file lands on the shared
     * volume, and Traefik's file provider reads it on its own start (`watch: true`
     * also picks up later changes), so neither process needs the other to be up.
     */
    async pointSetupAtSelf(): Promise<void> {
        const file = path.join(this.configDir(), 'dynamic-setup.yml')
        await this.write(
            file,
            this.document([
                {
                    router: 'platform-setup',
                    rule: `Host(\`${this.setupHostname()}\`)`,
                    service: 'setup-handover-setup-svc',
                    backend: this.selfBackendUrl(),
                    priority: IngressHandoverServiceImpl.SETUP_ROUTER_PRIORITY,
                },
            ]),
            `setup → this app (${this.selfBackendUrl()})`,
            'platform-setup'
        )
    }

    /**
     * This app's address as Traefik must reach it.
     *
     * The HOST is the compose network alias (both profiles declare `setup`), not
     * a hostname: Traefik resolves it over the docker network, where the public
     * hostname means nothing. The PORT comes from the env because it is genuinely
     * configurable, and a hardcoded 3016 would silently disagree with a container
     * that bound something else.
     */
    private selfBackendUrl(): string {
        return `http://${SETUP_SERVICE_ALIAS}:${String(this.env.get('SETUP_APP_PORT'))}`
    }

    /**
     * Point `setup.<host>` at the API's static done page.
     *
     * REWRITTEN, never deleted (plan §9.2): deleting the router would leave
     * `setup.<host>` resolving to no route, i.e. a Traefik 404 for an operator who
     * bookmarked the wizard. Keeping the router and only changing its backend
     * means the hostname is answerable before, during and after the handover —
     * it simply changes from the wizard to the "setup done" page.
     */
    async pointSetupAtDonePage(apiBackendUrl: string): Promise<void> {
        const file = path.join(this.configDir(), 'dynamic-setup.yml')
        const rule = `Host(\`${this.setupHostname()}\`)`
        // ── WHY A `replacePath` MIDDLEWARE AND NOT A SERVER URL WITH A PATH ───
        // Traefik does not prefix the request path with the loadBalancer server's
        // path, so `url: http://bff:3005/setup/done` still forwards `/` — and the
        // API answers `Cannot GET /` with a 404 on the operator's bookmark. The
        // rewrite is explicit, so ANY path on this hostname lands on the page.
        const contents =
            '# Written by the boot authority. Setup is withdrawn: this hostname now\n' +
            "# serves the API's done page, wherever the operator points it.\n" +
            'http:\n' +
            '  routers:\n' +
            '    platform-setup:\n' +
            `      rule: ${JSON.stringify(rule)}\n` +
            '      service: setup-handover-setup-svc\n' +
            '      middlewares:\n' +
            '        - platform-setup-done\n' +
            '      entryPoints:\n' +
            '        - web\n' +
            `      priority: ${String(IngressHandoverServiceImpl.SETUP_ROUTER_PRIORITY)}\n` +
            '  middlewares:\n' +
            '    platform-setup-done:\n' +
            '      replacePath:\n' +
            '        path: /setup/done\n' +
            '  services:\n' +
            '    setup-handover-setup-svc:\n' +
            '      loadBalancer:\n' +
            '        servers:\n' +
            `          - url: ${JSON.stringify(apiBackendUrl)}\n`

        await this.write(
            file,
            contents,
            `setup → ${apiBackendUrl}/setup/done (replacePath)`,
            'platform-setup'
        )
    }

    /**
     * Emit one `http.routers` / `http.services` pair per entry.
     *
     * SHAPE MATCHES THE API'S BUILDER: a single `http:` root (Traefik's file
     * provider rejects two `http:` keys in one document), routers referenced by
     * their service name, and the backend spelled out in a `loadBalancer`.
     */
    private document(
        entries: {
            router: string
            rule: string
            service: string
            backend: string
            priority: number | null
        }[]
    ): string {
        const routers = entries
            .map((e) => {
                const priority =
                    e.priority === null
                        ? ''
                        : `      priority: ${String(e.priority)}\n`
                return (
                    `    ${e.router}:\n` +
                    `      rule: ${JSON.stringify(e.rule)}\n` +
                    `      service: ${e.service}\n` +
                    `      entryPoints:\n` +
                    `        - web\n` +
                    priority
                )
            })
            .join('\n')

        const services = entries
            .map(
                (e) =>
                    `    ${e.service}:\n` +
                    `      loadBalancer:\n` +
                    `        servers:\n` +
                    `          - url: ${JSON.stringify(e.backend)}\n`
            )
            .join('\n')

        return (
            "# Written by the setup app's handover. The Traefik supervisor does NOT\n" +
            "# own this file while setup runs; ownership passes to the API's own\n" +
            '# config service once it boots.\n' +
            'http:\n' +
            '  routers:\n' +
            routers +
            '\n  services:\n' +
            services
        )
    }

    /**
     * Read the router's previous backend from a file before overwriting it.
     *
     * Any read failure (ENOENT included) means there was no prior router, so the
     * write is a creation. Only the flat documents this service emits are needed.
     */
    private async readPriorRouter(
        file: string,
        router: string
    ): Promise<{ backendUrl: string | null } | null> {
        let contents: string
        try {
            contents = await readFile(file, 'utf8')
        } catch {
            return null
        }

        let section: 'routers' | 'services' | null = null
        let currentRouter: string | null = null
        let currentService: string | null = null
        let found = false
        let routerService: string | null = null
        const serviceBackends = new Map<string, string>()

        for (const line of contents.split(/\r?\n/)) {
            const sectionMatch = /^ {2}([A-Za-z0-9._-]+):$/.exec(line)
            if (sectionMatch) {
                const name = sectionMatch[1]
                section =
                    name === 'routers'
                        ? 'routers'
                        : name === 'services'
                          ? 'services'
                          : null
                currentRouter = null
                currentService = null
                continue
            }

            if (section === 'routers') {
                const entry = /^ {4}([A-Za-z0-9._-]+):$/.exec(line)
                if (entry) {
                    currentRouter = entry[1] ?? null
                    if (currentRouter === router) found = true
                    continue
                }
                if (currentRouter === router) {
                    const service =
                        /^ {6}service:\s*([A-Za-z0-9._-]+)\s*$/.exec(line)
                    if (service) routerService = service[1] ?? null
                }
            } else if (section === 'services') {
                const entry = /^ {4}([A-Za-z0-9._-]+):$/.exec(line)
                if (entry) {
                    currentService = entry[1] ?? null
                    continue
                }
                if (currentService !== null) {
                    const url =
                        /^\s+- url:\s*(?:"([^"]+)"|'([^']+)'|(\S+))\s*$/.exec(
                            line
                        )
                    const backend = url?.[1] ?? url?.[2] ?? url?.[3]
                    if (
                        backend !== undefined &&
                        !serviceBackends.has(currentService)
                    ) {
                        serviceBackends.set(currentService, backend)
                    }
                }
            }
        }

        if (!found) return null
        return {
            backendUrl:
                routerService === null
                    ? null
                    : (serviceBackends.get(routerService) ?? null),
        }
    }

    /**
     * Write through the shared coordinated atomic writer.
     *
     * Traefik's file provider watches this directory with `watch: true`; a plain
     * `writeFile` can be observed HALF-WRITTEN. The shared writer serialises
     * writers, writes atomically and skips rewriting unchanged content.
     */
    private async write(
        file: string,
        contents: string,
        describe: string,
        router: string
    ): Promise<void> {
        const prior = await this.readPriorRouter(file, router)
        const result = await writeDynamicIngressConfig({
            directory: this.configDir(),
            file: path.basename(file),
            contents,
            owner: 'setup-handover',
        })

        if (result.changed) {
            if (prior !== null) {
                const was =
                    prior.backendUrl === null
                        ? ''
                        : ` (was ${prior.backendUrl})`
                this.logger.log(
                    `Ingress retargeted by setup-handover: ${describe}${was} (${result.file})`
                )
            } else {
                this.logger.log(
                    `Ingress created by setup-handover: ${describe} (${result.file})`
                )
            }
        } else {
            this.logger.debug(
                `Ingress config unchanged: ${describe} (${result.file})`
            )
        }

        await this.migrateLegacyServiceNames()
    }

    /**
     * Rename legacy handover service names in already-persisted files.
     *
     * An existing config volume can still hold files written before the service
     * names became setup-scoped. Those old names collide with the managed
     * `dynamic-lanes.yml` services, so sibling handover files are migrated on
     * every successful write — including unchanged writes such as a configured
     * node's withdraw path, which only calls `pointSetupAtDonePage()`.
     */
    private async migrateLegacyServiceNames(): Promise<void> {
        const migrations = [
            {
                file: 'dynamic-api.yml',
                legacy: 'platform-api-svc',
                current: 'setup-handover-api-svc',
            },
            {
                file: 'dynamic-web.yml',
                legacy: 'platform-web-svc',
                current: 'setup-handover-web-svc',
            },
            {
                file: 'dynamic-setup.yml',
                legacy: 'platform-setup-svc',
                current: 'setup-handover-setup-svc',
            },
        ] as const

        for (const migration of migrations) {
            try {
                let contents: string
                try {
                    contents = await readFile(
                        path.join(this.configDir(), migration.file),
                        'utf8'
                    )
                } catch (error: unknown) {
                    if (
                        error instanceof Error &&
                        'code' in error &&
                        error.code === 'ENOENT'
                    ) {
                        continue
                    }
                    throw error
                }

                if (!contents.includes(migration.legacy)) continue

                const result = await writeDynamicIngressConfig({
                    directory: this.configDir(),
                    file: migration.file,
                    contents: contents.replaceAll(
                        migration.legacy,
                        migration.current
                    ),
                    owner: 'setup-handover',
                })

                if (result.changed) {
                    this.logger.log(
                        `Ingress config migrated by setup-handover: ${migration.file}`
                    )
                }
            } catch (error: unknown) {
                const detail =
                    error instanceof Error ? error.message : String(error)
                this.logger.warn(
                    `Could not migrate legacy ingress service name in ${migration.file}: ${detail}`
                )
            }
        }
    }
}

/** The tag: what a module provides and a consumer asks for (`IngressHandoverService["Service"]` is its type). */
export class IngressHandoverService extends Context.Service<
    IngressHandoverService,
    IngressHandoverServiceImpl
>()('orchestrator/IngressHandoverService') {
    static readonly live = IngressHandoverServiceImpl
}
