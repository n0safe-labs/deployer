/**
 * The Prometheus/VM scrape descriptor of one service (`observability.metrics.*`).
 *
 * Pure: the runtime loads the saved settings and passes them in, so the same function
 * decides for the scrape endpoint and its specs. Nothing here touches a clock, a
 * database or Docker.
 *
 * A descriptor is NOT a target address by itself: `scheme`, `port` and `path` build
 * `<scheme>://<service>:<port><path>`, and `labels` identify the series. The scrape job
 * owns discovery; this is the per-service half it cannot guess.
 */

export type MetricsScrapeValues = Readonly<Record<string, unknown>>

export type ScrapeFacts = {
    readonly serviceId: string
    readonly projectId?: string | null
    readonly serviceName?: string | null
    readonly environment?: string | null
}

export type ScrapeDescriptor = {
    readonly enabled: boolean
    readonly path: string
    /** `0` when scraping is disabled: no port is configured and none will be used. */
    readonly port: number
    readonly scheme: 'http' | 'https'
    readonly intervalSeconds: number
    readonly labels: Readonly<Record<string, string>>
}

export type ScrapeResolution =
    | { readonly ok: true; readonly descriptor: ScrapeDescriptor }
    | { readonly ok: false; readonly reason: string }

export const DEFAULT_SCRAPE_PATH = '/metrics'
export const DEFAULT_SCRAPE_INTERVAL_SECONDS = 15
export const DEFAULT_SCRAPE_SCHEME = 'http'

const KEY = {
    enabled: 'observability.metrics.enabled',
    path: 'observability.metrics.path',
    port: 'observability.metrics.port',
    interval: 'observability.metrics.intervalSeconds',
    scheme: 'observability.metrics.scheme',
} as const

const refusal = (reason: string): ScrapeResolution => ({ ok: false, reason })

function textOf(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}

/** Every label the series needs to be attributable; absent facts are omitted, not blanked. */
function scrapeLabels(facts: ScrapeFacts): Record<string, string> {
    const name = facts.serviceName?.trim() ?? ''
    return {
        service: name !== '' ? name : facts.serviceId,
        service_id: facts.serviceId,
        ...(facts.projectId !== null && facts.projectId !== undefined
            ? { project_id: facts.projectId }
            : {}),
        ...(facts.environment !== null && facts.environment !== undefined
            ? { environment: facts.environment }
            : {}),
    }
}

/**
 * Resolve the saved values into a scrape descriptor, or the reason it cannot be
 * scraped. A disabled service is not a refusal: it yields `enabled: false` so a job
 * can drop the target instead of treating the answer as an error.
 */
export function scrapeDescriptor(
    values: MetricsScrapeValues,
    facts: ScrapeFacts
): ScrapeResolution {
    const enabled = values[KEY.enabled] === true
    const labels = scrapeLabels(facts)

    const rawPath = textOf(values[KEY.path])
    const path = rawPath === '' ? DEFAULT_SCRAPE_PATH : rawPath
    if (enabled && !path.startsWith('/')) {
        return refusal(
            `${KEY.path}: '${path}' must start with "/" to be scraped`
        )
    }

    const rawScheme = textOf(values[KEY.scheme])
    const scheme =
        rawScheme === 'https' ? 'https' : ('http' as 'http' | 'https')
    if (
        enabled &&
        rawScheme !== '' &&
        rawScheme !== 'http' &&
        rawScheme !== 'https'
    ) {
        return refusal(`${KEY.scheme}: '${rawScheme}' is not http or https`)
    }

    const rawInterval = values[KEY.interval]
    const intervalSeconds =
        typeof rawInterval === 'number' &&
        Number.isFinite(rawInterval) &&
        rawInterval > 0
            ? rawInterval
            : DEFAULT_SCRAPE_INTERVAL_SECONDS
    if (enabled && rawInterval !== undefined && rawInterval !== null) {
        if (
            typeof rawInterval !== 'number' ||
            !Number.isFinite(rawInterval) ||
            rawInterval <= 0
        ) {
            return refusal(
                `${KEY.interval}: the interval must be greater than zero`
            )
        }
    }

    if (!enabled) {
        return {
            ok: true,
            descriptor: {
                enabled: false,
                path,
                port: 0,
                scheme,
                intervalSeconds,
                labels,
            },
        }
    }

    const port = values[KEY.port]
    if (port === undefined || port === null) {
        return refusal(`${KEY.port}: scraping is enabled but no port is set`)
    }
    if (
        typeof port !== 'number' ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65_535
    ) {
        return refusal(`${KEY.port}: the saved value is not a TCP port`)
    }

    return {
        ok: true,
        descriptor: {
            enabled: true,
            path,
            port,
            scheme,
            intervalSeconds,
            labels,
        },
    }
}
