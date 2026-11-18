import type { ServiceHealthCheckConfig } from '../runtime-runner.interface'

/**
 * DEPLOY-069: the workload healthcheck a SAVED service health config turns into.
 *
 * The probe runs INSIDE the task/container, so it targets loopback — never the
 * public URL (which may not resolve from the workload, and may not exist yet).
 *
 * ponytail: the probe needs `wget` in the image (busybox/alpine have it). A
 * distroless image needs a configured TCP/command probe — that schema does not
 * exist yet (DEPLOY-072 owns extending the health config).
 */
export type WorkloadHealthcheck = {
    /** Probe URL inside the workload. */
    url: string
    test: string[]
    intervalMs: number
    timeoutMs: number
    retries: number
    /** The container port the service actually listens on. */
    endpointPort: number
}

export function resolveWorkloadHealthcheck(
    healthCheck: ServiceHealthCheckConfig | null | undefined
): WorkloadHealthcheck | null {
    if (
        healthCheck === null ||
        healthCheck === undefined ||
        healthCheck.port === null
    ) {
        return null
    }
    const path = healthCheck.path.startsWith('/')
        ? healthCheck.path
        : `/${healthCheck.path}`
    const url = `http://127.0.0.1:${String(healthCheck.port)}${path}`
    return {
        url,
        test: [
            'CMD-SHELL',
            `wget --no-verbose --tries=1 --spider "${url}" || exit 1`,
        ],
        intervalMs: healthCheck.intervalSeconds * 1000,
        timeoutMs: healthCheck.timeoutSeconds * 1000,
        retries: healthCheck.retries,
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
        return healthCheck.path.startsWith('/')
            ? healthCheck.path
            : `/${healthCheck.path}`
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
