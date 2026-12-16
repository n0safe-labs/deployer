import type {
    AccessLogResponse,
    AccessLogWindow,
} from '@deployer/runtime-app-contracts'

export const ACCESS_LOG_WINDOW_OPTIONS: readonly {
    readonly value: AccessLogWindow
    readonly label: string
}[] = [
    { value: '1h', label: 'Last hour' },
    { value: '6h', label: 'Last 6 hours' },
    { value: '24h', label: 'Last 24 hours' },
    { value: '7d', label: 'Last 7 days' },
]

export type AccessLogSummary = {
    readonly totalRequests: number
    readonly errorRatePct: number
    readonly p95Ms: number | null
    readonly truncated: boolean
}

export function accessLogSummary(
    response: AccessLogResponse
): AccessLogSummary {
    const total = response.totalRequests
    const errors = response.statusClasses['5xx']
    return {
        totalRequests: total,
        errorRatePct:
            total === 0 ? 0 : Math.round((errors / total) * 1000) / 10,
        p95Ms: response.latency.p95Ms,
        truncated: response.truncated,
    }
}

export function accessLogEmptyCopy(response: AccessLogResponse): string {
    if (response.truncated) {
        return 'Only the newest sampled requests are included in these aggregates.'
    }
    if (response.totalRequests === 0) {
        return 'No requests matched this service host in the selected window.'
    }
    return `${response.totalRequests} requests in the selected window.`
}
