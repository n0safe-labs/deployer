/**
 * Pure wording/state helpers for the G09 service metric-history and trace
 * panels. No data / unconfigured / unavailable are distinct honest states,
 * never zero or healthy.
 */
import type {
    ServiceObservabilityMetricsHistory,
    ServiceObservabilityTraceResult,
} from '@deployer/bff-contracts'

export interface MetricHistoryStatusWords {
    readonly tone: 'live' | 'idle' | 'fault'
    readonly word: string
    readonly detail: string
}

export function metricHistoryStatusWords(
    history: Pick<
        ServiceObservabilityMetricsHistory,
        'status' | 'source' | 'buckets'
    >
): MetricHistoryStatusWords {
    if (history.status === 'not_checked') {
        return {
            tone: 'fault',
            word: 'Not checked',
            detail: 'The metric history could not be read; this is not zero.',
        }
    }
    if (history.status === 'no_data' || history.buckets.length === 0) {
        return {
            tone: 'idle',
            word: 'No data',
            detail: 'No measured sample or rollup exists in this window; no synthesized zeros are drawn.',
        }
    }
    return {
        tone: 'live',
        word: history.source === 'rollup' ? 'Rollup buckets' : 'Raw samples',
        detail: `${String(history.buckets.length)} measured bucket${history.buckets.length === 1 ? '' : 's'}.`,
    }
}

export interface TraceResultView {
    readonly tone: 'live' | 'idle' | 'fault'
    readonly word: string
    readonly detail: string
    readonly manualPath: string | null
    readonly reason: string | null
    readonly rows: readonly {
        readonly traceId: string
        readonly rootName: string
        readonly rootServiceName: string
        readonly startedAt: string
        readonly durationMs: number
        readonly spanCount: number
        readonly errorCount: number
    }[]
}

export function traceResultView(
    result: ServiceObservabilityTraceResult
): TraceResultView {
    switch (result.status) {
        case 'unconfigured':
            return {
                tone: 'idle',
                word: 'Not configured',
                detail: `Trace query needs ${result.dependency}.`,
                manualPath: result.manualPath,
                reason: null,
                rows: [],
            }
        case 'unavailable':
            return {
                tone: 'fault',
                word: 'Unavailable',
                detail: `Trace query failed: ${result.reason}. This is not an empty trace list.`,
                manualPath: null,
                reason: result.reason,
                rows: [],
            }
        case 'ok':
            return {
                tone: 'live',
                word: 'Traces',
                detail:
                    result.traces.length === 0
                        ? 'The trace store answered with no matching traces.'
                        : `${String(result.traces.length)} trace${result.traces.length === 1 ? '' : 's'}${result.truncated ? ' (truncated)' : ''}.`,
                manualPath: null,
                reason: null,
                rows: result.traces,
            }
    }
}
