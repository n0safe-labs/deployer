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
