import type { ServiceHealthCheckConfig } from '../runtime-runner.interface'

/**
 * DEPLOY-069/PROJ-047: the workload healthcheck a SAVED service health config
 * turns into.
 *
 * The probe runs INSIDE the task/container, so it targets loopback — never the
 * public URL (which may not resolve from the workload, and may not exist yet).
 *
 * ponytail: the probe needs a shell and `wget` (busybox/alpine have both); a
 * method/status/body expectation additionally needs `curl` and `grep`. A
 * distroless image needs a configured `healthCheckCommand` instead. A probe
 * type of its own (TCP, gRPC) would be a new field, not a new branch here.
 */
export type WorkloadHealthcheck = {
    /** Probe URL inside the workload (empty when a command probes instead). */
    url: string
    test: string[]
    intervalMs: number
    timeoutMs: number
    retries: number
    /** `StartPeriod`: failed probes before this are not counted. */
    startPeriodMs: number
    /** The container port the service actually listens on; null for a command-only probe. */
    endpointPort: number | null
}

/** Single-quote a value for `sh`, so a host/path/body can never break out. */
function shellQuote(value: string): string {
    return `'${value.replaceAll("'", `'\\''`)}'`
}

/**
 * A `curl` probe for the probes `wget --spider` cannot express: a non-GET
 * method, an exact status, or a required response body.
 */
function curlTest(healthCheck: ServiceHealthCheckConfig, url: string): string {
    const bodyFile = '/tmp/deployer-health.body'
    const method =
        healthCheck.method === 'HEAD' ? '--head' : `-X ${healthCheck.method}`
    // `-k`: a container certificate is almost always self-signed.
    const parts = [
        `code=$(curl -k -sS -o ${bodyFile} -w '%{http_code}' ${method} ${shellQuote(url)}) || exit 1`,
        healthCheck.expectedStatus === null
            ? `case "$code" in 2??) ;; *) exit 1;; esac`
            : `[ "$code" = ${shellQuote(String(healthCheck.expectedStatus))} ] || exit 1`,
    ]
    if (healthCheck.expectedText !== null) {
        parts.push(
            `grep -Fq ${shellQuote(healthCheck.expectedText)} ${bodyFile} || exit 1`
        )
    }
    return parts.join('; ')
}

export function resolveWorkloadHealthcheck(
    healthCheck: ServiceHealthCheckConfig | null | undefined
): WorkloadHealthcheck | null {
    if (healthCheck === null || healthCheck === undefined) {
        return null
    }
    const command = healthCheck.command?.trim() ?? ''
    const savedPath = (healthCheck.path ?? '').trim()
    // An HTTP probe needs a path and a port; a command probe needs neither.
    // A TCP service (redis, a database) saves no path: probing it over HTTP was a
    // guaranteed failure, so "no path" means "no probe" unless a command is set.
    if (command.length === 0 && savedPath === '') {
        return null
    }
    if (healthCheck.port === null && command.length === 0) {
        return null
    }
    const path = savedPath.startsWith('/')
        ? savedPath
        : `/${savedPath}`
    const url =
        healthCheck.port === null
            ? ''
            : `${healthCheck.scheme}://${healthCheck.host}:${String(healthCheck.port)}${path}`
    // A command probe replaces the HTTP probe entirely.
    const test =
        command.length > 0
            ? ['CMD-SHELL', command]
            : healthCheck.method !== 'GET' ||
                healthCheck.expectedStatus !== null ||
                healthCheck.expectedText !== null
              ? ['CMD-SHELL', curlTest(healthCheck, url)]
              : [
                    'CMD-SHELL',
                    `wget --no-verbose --tries=1 ${
                        healthCheck.scheme === 'https'
                            ? '--no-check-certificate '
                            : ''
                    }--spider "${url}" || exit 1`,
                ]
    return {
        url,
        test,
        intervalMs: healthCheck.intervalSeconds * 1000,
        timeoutMs: healthCheck.timeoutSeconds * 1000,
        retries: healthCheck.retries,
        startPeriodMs: healthCheck.startPeriodSeconds * 1000,
        endpointPort: healthCheck.port,
    }
}

/**
 * The path a health gate can honestly report: the saved one, else the path of
 * an explicit probe URL, else null (no endpoint check configured).
 */
export function healthCheckPathOf(
    healthCheck: ServiceHealthCheckConfig | null | undefined,
    healthCheckUrl: string | null
): string | null {
    if (healthCheck) {
        const savedPath = (healthCheck.path ?? '').trim()
        if (savedPath === '') return null
        return savedPath.startsWith('/') ? savedPath : `/${savedPath}`
    }
    if (!healthCheckUrl) {
        return null
    }
    try {
        return new URL(healthCheckUrl).pathname
    } catch {
        return null
    }
}
