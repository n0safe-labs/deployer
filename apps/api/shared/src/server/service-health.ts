import { Controller, Get, Inject, Optional, Res } from '@nestjs/common'

import { createModuleContext } from '@deployer/nest-effect'

import type { Response } from 'express'

/**
 * What a service reports as "ready".
 *
 * A service is ready when the things IT needs are up (its database pool, its
 * peers). Reporting readiness is therefore a per-service decision, not something
 * a shared package can guess — so the service binds this port and the module
 * below owns only the TRANSPORT (`/health`, `/health/ready`).
 */
export type ServiceReadinessPort = {
    /** `true` when the service can serve traffic. Never throws: "not ready" is an answer. */
    isReady(): Promise<boolean>
    /**
     * WHY it is not ready, for `/health/ready`. Without it the body was only
     * `{"status":"not-ready"}`: an operator saw a 503 and had to guess which dependency
     * was missing. Optional so a service that binds the port with a bare boolean still works.
     */
    detail?(): Promise<string | null>
}

/** DI token for {@link ServiceReadinessPort}. */
export const SERVICE_READINESS = Symbol('api-server:service-readiness')

/**
 * The phase a process is in when it is shutting down.
 *
 * Distinct from readiness on purpose: "not ready yet" means come back later, "draining" means do not come back — the
 * work is already there and the process is finishing it. A node agent reports it so the load balancer stops sending new
 * calls while the ones in flight drain.
 */
export type ServiceDrainPort = {
    readonly draining: boolean
}

/** DI token for {@link ServiceDrainPort}. Optional: only a process with long-lived work in flight binds it. */
export const SERVICE_DRAIN = Symbol('api-server:service-drain')

/**
 * The probes, as a module a service imports.
 *
 * ── WHY THE READINESS PROVIDER IS OPTIONAL ──────────────────────────────────
 * An earlier version declared a default `AlwaysReadyService` as this module's own
 * provider. That silently fought `PreflightModule`, which also binds the token: a
 * service importing both had two providers for one token, and Nest resolved
 * whichever it happened to see — so readiness could report "always ready" while
 * the boot gate had failed, which is the exact contradiction the two exist to
 * make impossible.
 *
 * Resolving it with `@Optional()` removes the conflict: if something bound the
 * port, its verdict is used; if nothing did, the answer is ready (nothing
 * declared a requirement, so there is nothing to fail). No default provider means
 * nothing to collide with.
 */
@Controller('health')
// ── THE PROBES MUST NOT REQUIRE A SESSION ────────────────────────────────────
// There is NO global guard (`AuthModule` installs none): a plain controller route requires
// nothing, and these routes must stay that way. An orchestrator's probe has no session and
// must not be given one — a probe that answered 401 made docker mark the container
// unhealthy (`CMD-SHELL wget --spider http://127.0.0.1:3101/health/ready`), `bff` gates on
// those containers, and the whole stack stayed down. Never add an auth requirement here.
export class ServiceHealthController {
    constructor(
        @Optional()
        @Inject(SERVICE_READINESS)
        private readonly readiness: ServiceReadinessPort | null,
        @Optional()
        @Inject(SERVICE_DRAIN)
        private readonly drain: ServiceDrainPort | null = null
    ) {}

    /**
     * LIVENESS. Never consults a dependency.
     *
     * A liveness probe that fails when a dependency is down makes an orchestrator
     * restart a healthy process in a loop — and buries the real fault behind a
     * restart storm. If this process can answer, it is alive.
     */
    @Get()
    liveness(@Res() res: Response): void {
        res.status(200).json({ status: 'ok', uptime: process.uptime() })
    }

    /**
     * READINESS. The gate a compose/swarm healthcheck should target.
     *
     * Returns 503 while the service cannot serve, from whatever bound the port
     * (preflight at boot, or the health registry). Reads a CACHED verdict rather
     * than doing I/O: this endpoint is polled forever, and running the probes per
     * request is what the platform already got wrong once.
     */
    @Get('ready')
    async ready(@Res() res: Response): Promise<void> {
        // ── DRAINING IS ITS OWN ANSWER ────────────────────────────────────────
        // A process that is finishing the work it already accepted is not "ready" (no new call should start here) and
        // is not "not-ready" either (it is not waiting for a dependency): the orchestrator and the operator need to
        // tell those apart, so the body names the phase and the status is 503 for both.
        if (this.drain?.draining === true) {
            res.status(503).json({ status: 'draining' })
            return
        }
        // ── WHY THIS FALLBACK IS `true`, AND WHY IT IS NO LONGER A LIE ───────
        // `?? true` only applies when nothing bound `SERVICE_READINESS` — i.e. an
        // app that declared no dependencies, so there is nothing to prove.
        //
        // It used to be a lie in practice, because `PreflightModule` was NOT global
        // and this module never imported it: the token resolved to `null` even in
        // apps that DID declare dependencies, and the fallback reported "ready"
        // while preflight was still retrying (`/health/ready` answered 200 with
        // 317 failed attempts logged). `PreflightModule` is now `global: true`, so
        // the binding always reaches this controller and the verdict is the real
        // one. Keep the fallback for the genuinely dependency-free case.
        const ready = await Promise.resolve(
            this.readiness?.isReady() ?? true
        ).catch(() => false)
        if (ready) {
            res.status(200).json({ status: 'ready' })
            return
        }
        const detail = await Promise.resolve(this.readiness?.detail?.() ?? null).catch(
            () => null
        )
        res.status(503).json({
            status: 'not-ready',
            ...(detail === null ? {} : { detail }),
        })
    }
}

/**
 * NO providers and NO exports.
 *
 * The readiness port belongs to whoever BINDS it (`PreflightModule`, or the health registry), and that module is the one
 * that exports it. Declaring an export here would make this module claim to provide a token it does not — which Nest
 * rejects at boot with `UnknownExportException`, breaking every service that imports this one.
 *
 * A context module even without Effect services: its metadata is static, so the controller's requirements are derived
 * instead of declared, and `ServiceHealthController`'s `@Optional() SERVICE_READINESS` stays visible to the audit.
 */
export class ServiceHealthModule extends createModuleContext({
    controllers: [ServiceHealthController],
}) {}
