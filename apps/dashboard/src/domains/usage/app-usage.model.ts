import type {
    RuntimeAppUsageRange,
    RuntimeAppUsageScreen,
} from '@deployer/bff-contracts'

/**
 * Pure presentation figures for the runtime-app usage screen.
 *
 * Missing samples stay `null`: a zero is only shown when the store actually
 * measured a zero. Quota exhaustion is only true when a measured remaining
 * count reached zero; unknown usage stays unknown.
 */

export type AppUsageFigures = {
    readonly requests: number | null
    readonly mutations: number | null
    readonly streamOpens: number | null
    readonly rateLimitRefusals: number | null
    readonly bytesIn: number | null
    readonly bytesOut: number | null
}

export type AppUsageQuotaView = {
    readonly source: RuntimeAppUsageScreen['quota']['source']
    readonly requestLimit: number
    readonly mutationLimit: number
    readonly requestUsed: number | null
    readonly mutationUsed: number | null
    readonly requestRemaining: number | null
    readonly mutationRemaining: number | null
    readonly exhausted: boolean
}

const WINDOW_LABELS: Readonly<Record<RuntimeAppUsageRange, string>> = {
    '1h': 'Last hour',
    '24h': 'Last 24 hours',
    '7d': 'Last 7 days',
    '30d': 'Last 30 days',
}

export function usageWindowLabel(range: RuntimeAppUsageRange): string {
    return WINDOW_LABELS[range]
}

export function appUsageHasData(screen: RuntimeAppUsageScreen): boolean {
    return screen.sampleCount > 0
}

export function appUsageFigures(
    screen: RuntimeAppUsageScreen
): AppUsageFigures {
    const totals = screen.sampleCount > 0 ? screen.totals : null
    return {
        requests: totals?.requests ?? null,
        mutations: totals?.mutations ?? null,
        streamOpens: totals?.streamOpens ?? null,
        rateLimitRefusals: totals?.rateLimitRefusals ?? null,
        bytesIn: totals?.bytesIn ?? null,
        bytesOut: totals?.bytesOut ?? null,
    }
}

export function quotaView(screen: RuntimeAppUsageScreen): AppUsageQuotaView {
    const { quota } = screen
    const requestRemaining = quota.remaining.requests
    const mutationRemaining = quota.remaining.mutations
    return {
        source: quota.source,
        requestLimit: quota.requestMax,
        mutationLimit: quota.mutationMax,
        requestUsed: quota.used.requests,
        mutationUsed: quota.used.mutations,
        requestRemaining,
        mutationRemaining,
        exhausted: requestRemaining === 0 || mutationRemaining === 0,
    }
}
