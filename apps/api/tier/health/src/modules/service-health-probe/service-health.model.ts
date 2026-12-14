import { isProbeableHost } from './status-check-targets/status-check-targets.model'

/**
 * The declared service health check, translated into a probe the control plane can run.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * `services.health_check_*` describes a CONTAINER-LOCAL Docker healthcheck: a shell
 * command, or an HTTP request to a loopback/container address. The probe now honours
 * both halves: a public host/route is probed from this service, and a private service is
 * probed by the node-agent inside its container. A declared shell command has no
 * public equivalent, so it runs in the container rather than being skipped. The
 * status vocabulary stays `health_checks.status` (`healthy | unhealthy | unknown |
 * starting`), never the fleet status words `up | down`.
 *
 * ── THE STATUS VOCABULARY ───────────────────────────────────────────────────
 * These are `health_checks.status` values (`healthy | unhealthy | unknown | starting`),
 * not the fleet status words `up | down`. A probe answers `healthy` or `unhealthy`; a skipped service
 * (command probe, no public target) produces no row at all, so it can never masquerade
 * as `unknown`.
 *
 * Everything here is pure: no clock, no database, no socket. The repository stores the
 * rows, the probe service opens the connection and the scheduler owns the cadence.
 */

/** The probe runner's cadence: the durable job row says the same thing in cron form. */
export const SERVICE_HEALTH_SWEEP_INTERVAL_MS = 60_000

/** The context's ports are not populated while the module is being built; let the app start first. */
export const SERVICE_HEALTH_STARTUP_DELAY_MS = 15_000

/** History is bounded; the BFF computes uptime from the retained window. */
export const SERVICE_HEALTH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
export const SERVICE_HEALTH_RETENTION_DAYS = 30

/** A DNS answer that never arrives must not consume the whole probe budget. */
export const SERVICE_HEALTH_RESOLVE_TIMEOUT_MS = 5_000

/** A declared timeout is clamped into this range before it reaches the socket. */
export const SERVICE_HEALTH_PROBE_TIMEOUT_MIN_SECONDS = 1
export const SERVICE_HEALTH_PROBE_TIMEOUT_MAX_SECONDS = 30

/** Extra transport attempts after the first one; a wrong HTTP status is never retried. */
export const SERVICE_HEALTH_MAX_RETRIES = 2

/** Probes in flight at once. The job row's `batchSize` selects the value, clamped to this. */
export const SERVICE_HEALTH_MAX_CONCURRENCY = 10

/** The one durable sweep-ledger row. Its cron text documents the one-minute cadence. */
export const SERVICE_HEALTH_JOB_NAME = 'service-health-sweep'
export const SERVICE_HEALTH_JOB_CRON = '* * * * *'

/** The advisory lease name: every health replica forks the loop, one replica sweeps. */
export const SERVICE_HEALTH_SWEEP_LEASE = 'health/service-health-scheduler'

/** A bounded read: one sweep never walks an unbounded service table. */
export const SERVICE_HEALTH_MAX_SERVICES = 1_000

/** Schema defaults, used when a service row predates the declared health fields. */
export const SERVICE_HEALTH_DEFAULT_INTERVAL_SECONDS = 60
export const SERVICE_HEALTH_DEFAULT_TIMEOUT_SECONDS = 30
export const SERVICE_HEALTH_DEFAULT_RETRIES = 3
export const SERVICE_HEALTH_DEFAULT_START_PERIOD_SECONDS = 60
export const SERVICE_HEALTH_DEFAULT_BATCH_SIZE = 10
export const SERVICE_HEALTH_DEFAULT_JOB_TIMEOUT_SECONDS = 300

/** Upper bound for the job row's whole-sweep budget, so a bad row cannot pin a loop for days. */
export const SERVICE_HEALTH_MAX_JOB_TIMEOUT_SECONDS = 3_600

/** The statuses `health_checks.status` accepts. */
export const SERVICE_HEALTH_STATUSES = [
    'healthy',
    'unhealthy',
    'unknown',
    'starting',
] as const
export type ServiceHealthStatus = (typeof SERVICE_HEALTH_STATUSES)[number]

/** A probe only ever answers one of these. */
export type ProbeHealthStatus = 'healthy' | 'unhealthy'

/** The declared command is bounded so a stored row cannot become an unbounded script. */
export const SERVICE_HEALTH_MAX_COMMAND_LENGTH = 4_096

/**
 * How a service is probed.
 *
 * `http` is the public lane: the URL monitor the platform has always run. `container`
 * is the private lane: the node-agent runs the probe where the service runs,
 * either reading Docker's own healthcheck, executing the declared command, or
 * issuing a fixed curl/wget request to a container-local address. A target is
 * never both.
 */
export type ServiceHealthProbeMode = 'http' | 'container'

/** What the node-agent executes for a private service. */
export type ServiceHealthContainerProbe = 'health' | 'http' | 'command'

export type ServiceHealthProbeTarget =
    | {
          readonly mode: 'http'
          readonly url: string
          readonly source: 'declared' | 'published'
      }
    | {
          readonly mode: 'container'
          readonly probe: ServiceHealthContainerProbe
          /** The operator's declared command; null for health and http probes. */
          readonly command: string | null
          /** The container-local URL; null for health and command probes. */
          readonly url: string | null
          readonly source: 'container'
      }

export type ServiceHealthProbeMethod = 'GET' | 'HEAD' | 'POST'

/** The declared probe facts mirrored into `service_health_configs.config` and a check row. */
export type ServiceHealthProbeDeclaration = {
    readonly path: string | null
    readonly method: string | null
    readonly scheme: string | null
    readonly host: string | null
    readonly port: number | null
    readonly expectedStatus: number | null
    readonly expectedText: string | null
}

/** The oldest check row retention keeps. */
export function retentionCutoff(now: Date): Date {
    return new Date(now.getTime() - SERVICE_HEALTH_RETENTION_MS)
}

/** The next run stamp recorded on the job row after a sweep. */
export function nextRun(
    now: Date,
    intervalMs: number = SERVICE_HEALTH_SWEEP_INTERVAL_MS
): Date {
    return new Date(now.getTime() + intervalMs)
}

/** A probe result as the `health_checks` vocabulary spells it. */
export function probeStatus(result: {
    readonly healthy: boolean
}): ProbeHealthStatus {
    return result.healthy ? 'healthy' : 'unhealthy'
}

/**
 * The first unhealthy observation is a failure transition; a repeat is not.
 *
 * `previous` comes from the newest pre-sweep row, so a service that was never checked
 * (`null`) and fails now still alerts once instead of staying silent until its second
 * consecutive failure.
 */
export function isFailureTransition(
    previous: ServiceHealthStatus | null | undefined,
    next: ProbeHealthStatus
): boolean {
    return next === 'unhealthy' && previous !== 'unhealthy'
}

/** Recovery is only a transition after an observed unhealthy row, never from unknown. */
export function isRecoveryTransition(
    previous: ServiceHealthStatus | null | undefined,
    next: ProbeHealthStatus
): boolean {
    return previous === 'unhealthy' && next === 'healthy'
}

/** A path an operator may declare or a route may carry; null means the root. */
const SAFE_PATH = /^\/[A-Za-z0-9._~\-/]*$/

function normalizedPath(path: string | null | undefined): string | null {
    if (path === null || path === undefined || path === '') return '/'
    if (path.length > 2_048) return null
    if (!SAFE_PATH.test(path)) return null
    if (path.split('/').includes('..')) return null
    return path
}

/**
 * Join a route's base path and the declared health path into one probe path.
 *
 * Both halves are validated: a leading `/` is required, traversal (`..`), a query, a
 * fragment and every character a URL path does not carry are refused. `null` is the
 * honest answer for an unusable declaration, so the caller skips the service instead of
 * probing an address it did not mean.
 */
export function joinProbePath(
    basePath: string | null | undefined,
    healthPath: string | null | undefined
): string | null {
    const base = normalizedPath(basePath)
    const health = normalizedPath(healthPath)
    if (base === null || health === null) return null
    const prefix = base === '/' ? '' : base.replace(/\/+$/, '')
    if (health === '/') return prefix === '' ? '/' : `${prefix}/`
    return `${prefix}${health}`
}

/**
 * The URL for a declared public `healthCheckHost`.
 *
 * The declared host is often loopback (`127.0.0.1`, the schema default), in which case
 * this returns `null` and the caller falls back to the published route. A host that is
 * not a public DNS name is never turned into a probe: the SSRF guard would refuse it
 * anyway, and returning `null` here lets the sweep skip without a misleading row.
 *
 * The port, when set, is the declared `health_check_port`; the scheme is the declared
 * one (HTTP or HTTPS). Credentials, a query and a fragment are impossible because the
 * host and path are validated separately and neither can carry them.
 */
export function buildDeclaredProbeUrl(input: {
    readonly scheme?: string | null
    readonly host?: string | null
    readonly port?: number | null
    readonly path?: string | null
}): string | null {
    const scheme = (input.scheme ?? 'http').trim().toLowerCase()
    if (scheme !== 'http' && scheme !== 'https') return null
    const host = (input.host ?? '').trim().toLowerCase()
    if (!isProbeableHost(host)) return null
    const path = joinProbePath(null, input.path)
    if (path === null) return null
    const port = input.port ?? null
    if (
        port !== null &&
        (!Number.isInteger(port) || port < 1 || port > 65_535)
    ) {
        return null
    }
    return `${scheme}://${host}${port === null ? '' : `:${String(port)}`}${path}`
}

/** The only HTTP methods a declared probe may use; anything else is a GET. */
export function normalizeProbeMethod(
    method: string | null | undefined
): ServiceHealthProbeMethod {
    switch ((method ?? 'GET').trim().toUpperCase()) {
        case 'HEAD':
            return 'HEAD'
        case 'POST':
            return 'POST'
        default:
            return 'GET'
    }
}

/** The declared fields target selection needs; the service row supplies them. */
export type ServiceHealthTargetDeclaration = {
    readonly healthCheckCommand: string | null
    readonly healthCheckPath: string | null
    readonly healthCheckMethod: string | null
    readonly healthCheckScheme: string | null
    readonly healthCheckHost: string | null
    readonly healthCheckPort: number | null
    /** The service's primary container port, used when no dedicated probe port is set. */
    readonly port: number | null
}

/**
 * A container-local URL for the private lane.
 *
 * The declared host is allowed here when it is not a public DNS name: loopback,
 * a private address or a compose/Swarm service name all resolve INSIDE the
 * workload. A public host is not reachable from inside most containers and is
 * replaced by loopback, which is where the deploy-time probe points. No
 * credentials, query or fragment can be expressed.
 */
export function buildContainerProbeUrl(
    input: ServiceHealthTargetDeclaration
): string | null {
    const scheme = (input.healthCheckScheme ?? 'http').trim().toLowerCase()
    if (scheme !== 'http' && scheme !== 'https') return null
    const path = joinProbePath(null, input.healthCheckPath)
    if (path === null) return null
    const port = input.healthCheckPort ?? input.port
    if (port === null || !Number.isInteger(port) || port < 1 || port > 65_535) {
        return null
    }
    const declared = (input.healthCheckHost ?? '').trim().toLowerCase()
    let host = '127.0.0.1'
    if (declared !== '' && !isProbeableHost(declared)) {
        if (!/^[A-Za-z0-9._:[\]-]+$/u.test(declared)) return null
        host =
            declared.includes(':') && !declared.startsWith('[')
                ? `[${declared}]`
                : declared
    }
    return `${scheme}://${host}:${String(port)}${path}`
}

/**
 * The one target a service gets, in preference order.
 *
 * A declared command is a probe only the container can run, so it wins. Then
 * the public lane (declared public host, else the verified route). A private
 * service with a declared port falls back to a container-local HTTP probe;
 * without one, Docker's own healthcheck is the only honest evidence. `null` is
 * a declaration too large to execute safely; the sweep skips it.
 */
export function selectServiceHealthTarget(
    declaration: ServiceHealthTargetDeclaration,
    publishedUrl: string | null
): ServiceHealthProbeTarget | null {
    const command = (declaration.healthCheckCommand ?? '').trim()
    if (command !== '') {
        if (
            command.length > SERVICE_HEALTH_MAX_COMMAND_LENGTH ||
            command.includes('\u0000')
        ) {
            return null
        }
        return {
            mode: 'container',
            probe: 'command',
            command,
            url: null,
            source: 'container',
        }
    }

    const declared = buildDeclaredProbeUrl({
        scheme: declaration.healthCheckScheme,
        host: declaration.healthCheckHost,
        port: declaration.healthCheckPort,
        path: declaration.healthCheckPath,
    })
    if (declared !== null) {
        return { mode: 'http', url: declared, source: 'declared' }
    }
    if (publishedUrl !== null && publishedUrl !== '') {
        return { mode: 'http', url: publishedUrl, source: 'published' }
    }

    const containerUrl = buildContainerProbeUrl(declaration)
    if (containerUrl !== null) {
        return {
            mode: 'container',
            probe: 'http',
            command: null,
            url: containerUrl,
            source: 'container',
        }
    }
    return {
        mode: 'container',
        probe: 'health',
        command: null,
        url: null,
        source: 'container',
    }
}

/**
 * The non-secret snapshot of the declared probe.
 *
 * It is stored with every check and on the config row so a later reader can tell what
 * was probed without re-reading the service. It deliberately carries no environment
 * variable, command, URL credentials or header value.
 */
export function probeConfigSnapshot(
    declaration: ServiceHealthProbeDeclaration
): Record<string, unknown> {
    return {
        kind: 'http',
        path: declaration.path ?? '/',
        method: normalizeProbeMethod(declaration.method),
        scheme: (declaration.scheme ?? 'http').trim().toLowerCase(),
        host: declaration.host ?? null,
        port: declaration.port ?? null,
        expectedStatus: declaration.expectedStatus ?? null,
        expectedText: declaration.expectedText ?? null,
    }
}
