import type {
    RequestsAppliedFilters,
    RequestsEvent,
    RequestsRange,
    RequestsScreen,
    RequestsSource,
    RequestsStatusClass,
    RequestsSummary,
} from '@deployer/bff-contracts/modules/requests'
import type { Tone } from '@deployer/ui/dashboard'

/** The windows the screen offers. The runtime rejects anything longer than 24h. */
export const REQUESTS_RANGES: readonly {
    value: RequestsRange
    label: string
}[] = [
    { value: '15m', label: '15 min' },
    { value: '1h', label: '1 hour' },
    { value: '6h', label: '6 hours' },
    { value: '24h', label: '24 hours' },
]

export const REQUESTS_STATUS_CLASSES: readonly RequestsStatusClass[] = [
    '1xx',
    '2xx',
    '3xx',
    '4xx',
    '5xx',
]

export const STATUS_CLASS_LABEL: Record<RequestsStatusClass, string> = {
    '1xx': 'Informational',
    '2xx': 'Success',
    '3xx': 'Redirect',
    '4xx': 'Client error',
    '5xx': 'Server error',
}

/** 1xx and 3xx are informational states, 4xx is a client mistake, 5xx a fault. */
export const STATUS_CLASS_TONE: Record<RequestsStatusClass, Tone> = {
    '1xx': 'idle',
    '2xx': 'live',
    '3xx': 'idle',
    '4xx': 'motion',
    '5xx': 'fault',
}

export function rangeLabel(range: RequestsRange): string {
    return (
        REQUESTS_RANGES.find((entry) => entry.value === range)?.label ?? range
    )
}

/** Whole milliseconds under a second, one decimal in seconds above it. */
export function formatDuration(value: number | null): string {
    if (value === null) return '—'
    if (value < 1000) return `${String(Math.round(value))} ms`
    return `${(value / 1000).toFixed(1)} s`
}

export function formatRate(value: number): string {
    if (!Number.isFinite(value) || value <= 0) return '0%'
    const percent = value * 100
    return `${percent < 1 ? percent.toFixed(1) : String(Math.round(percent))}%`
}

export interface RequestsSeries {
    times: string[]
    requests: number[]
    errors: number[]
}

/** Chart data from the runtime's timeline; null when there is no timeline to draw. */
export function requestsSeries(
    summary: RequestsSummary | null
): RequestsSeries | null {
    if (summary === null || summary.timeline.length < 2) return null
    return {
        times: summary.timeline.map((bucket) => bucket.bucketStart),
        requests: summary.timeline.map((bucket) => bucket.requests),
        errors: summary.timeline.map((bucket) => bucket.errors),
    }
}

/** A short, honest sentence for why the screen has no source. */
export function sourceNotice(
    screen: Pick<RequestsScreen, 'status' | 'source'>
): { title: string; hint: string } | null {
    if (screen.status === 'unavailable') {
        return {
            title: 'Requests are unavailable',
            hint: 'The runtime did not answer, so this is not the same as no traffic. Try again.',
        }
    }
    if (screen.source !== null && !screen.source.configured) {
        return {
            title: screen.source.platformManaged
                ? 'The ingress is running an older spec'
                : 'Access logs are not configured',
            hint:
                screen.source.reason ??
                'The ingress is not emitting JSON access logs, so there are no events to read.',
        }
    }
    if (screen.status === 'empty') {
        return {
            title: 'No requests in this window',
            hint:
                screen.source?.lastEventAt === null ||
                screen.source?.lastEventAt === undefined
                    ? 'The collector has not stored a request yet. If the ingress just started, give it a moment.'
                    : 'The ingress answered no requests in this window. Widen it or check the ingress routes.',
        }
    }
    return null
}

/** One line for the active filters, or "No filters" when only the window is set. */
export function filterSummary(applied: RequestsAppliedFilters): string {
    const parts: string[] = []
    if (applied.host !== null) parts.push(`host ${applied.host}`)
    if (applied.path !== null) parts.push(`path contains “${applied.path}”`)
    if (applied.method !== null) parts.push(applied.method)
    if (applied.status !== null) parts.push(`status ${String(applied.status)}`)
    if (applied.statusClass !== null) {
        parts.push(`${applied.statusClass} responses`)
    }
    if (applied.service !== null) parts.push(`service ${applied.service}`)
    if (applied.router !== null) parts.push(`router ${applied.router}`)
    return parts.length === 0 ? 'No filters' : parts.join(' · ')
}

export function eventKey(event: RequestsEvent): string {
    return event.id
}

/** The source line under the header; never claims a live source when none is configured. */
export function sourceSummary(source: RequestsSource | null): string {
    if (source === null) return 'The runtime did not report a source.'
    if (!source.configured) {
        return `${
            source.platformManaged ? 'Older ingress spec' : 'Not configured'
        }${source.ingress === null ? '' : ` · ${source.ingress}`}`
    }
    return `Ingress ${source.ingress ?? 'unknown'} · JSON access log · keeps ${String(source.retentionDays)} days / ${source.maxRows.toLocaleString('en-US')} rows`
}
