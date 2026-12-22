import type {
    TracesDetail,
    TracesSearchQuery,
    TracesSearchResult,
    TracesSpan,
    TracesSpanKind,
    TracesSpanStatus,
    TracesStoreStatus,
    TracesSummary,
} from '@deployer/bff-contracts/modules/traces/traces'

import {
    traceLinks,
    type TraceLinks,
} from '@/domains/platform-metrics/models/observability.model'
import { Services } from '@/routes'

import { tracesCopy } from './copy'

/**
 * Pure trace explorer view-model helpers.
 *
 * Every "empty" answer is gated on the store's availability: an unavailable
 * persisted store is `store_unavailable`, never an empty trace list. Helpers
 * take explicit clocks/inputs and never touch React or the network.
 */

export const tracesStoreName = 'persisted_otlp' as const
export const DEFAULT_TRACE_LIMIT = 50

export const defaultTraceSearchQuery: TracesSearchQuery = {
    service: null,
    serviceId: null,
    projectId: null,
    status: null,
    attributeKey: null,
    attributeValue: null,
    traceId: null,
    from: null,
    to: null,
    window: '1h',
    limit: DEFAULT_TRACE_LIMIT,
}

export type TraceStoreState = 'unknown' | 'available' | 'unavailable'

export type TraceStoreView = {
    readonly state: TraceStoreState
    readonly word: string
    readonly tone: 'live' | 'fault' | 'idle'
    readonly hint: string
}

export function traceStoreState(
    status: TracesStoreStatus | null | undefined
): TraceStoreState {
    if (status === null || status === undefined) return 'unknown'
    return status.available ? 'available' : 'unavailable'
}

export function traceStoreView(
    status: TracesStoreStatus | null | undefined
): TraceStoreView {
    if (status === null || status === undefined) {
        return {
            state: 'unknown',
            word: tracesCopy.storeUnknown,
            tone: 'idle',
            hint: tracesCopy.storeUnknown,
        }
    }
    if (!status.available) {
        return {
            state: 'unavailable',
            word: tracesCopy.storeUnavailable,
            tone: 'fault',
            hint: tracesCopy.storeUnavailableHint(
                status.error ?? tracesCopy.errorFallback
            ),
        }
    }
    return {
        state: 'available',
        word: tracesCopy.storeAvailable,
        tone: 'live',
        hint: tracesCopy.checkedAt(status.checkedAt),
    }
}

export type TraceListState =
    | { readonly kind: 'loading' }
    | { readonly kind: 'store_unavailable'; readonly message: string }
    | { readonly kind: 'error'; readonly message: string }
    | {
          readonly kind: 'empty'
          readonly message: string
          readonly truncated: boolean
      }
    | {
          readonly kind: 'ready'
          readonly traces: readonly TracesSummary[]
          readonly truncated: boolean
      }

/** Honest list state: store unavailability wins over empty/error. */
export function traceListState(input: {
    readonly status?: TracesStoreStatus | null
    readonly result?: TracesSearchResult | null
    readonly failed?: boolean
}): TraceListState {
    const status = input.result?.status ?? input.status ?? null
    if (status !== null && !status.available) {
        return {
            kind: 'store_unavailable',
            message: tracesCopy.storeUnavailableHint(
                status.error ?? tracesCopy.errorFallback
            ),
        }
    }
    if (input.failed === true) {
        return { kind: 'error', message: tracesCopy.listErrorHint }
    }
    if (input.result === null || input.result === undefined) {
        return { kind: 'loading' }
    }
    if (input.result.traces.length === 0) {
        return {
            kind: 'empty',
            message: tracesCopy.listEmptyHint,
            truncated: input.result.truncated,
        }
    }
    return {
        kind: 'ready',
        traces: input.result.traces,
        truncated: input.result.truncated,
    }
}

export type TraceDetailState =
    | { readonly kind: 'loading' }
    | { readonly kind: 'store_unavailable'; readonly message: string }
    | { readonly kind: 'error'; readonly message: string }
    | { readonly kind: 'not_found'; readonly message: string }
    | { readonly kind: 'ready'; readonly detail: TracesDetail }

export function traceDetailState(input: {
    readonly detail?: TracesDetail | null
    readonly failed?: boolean
}): TraceDetailState {
    const detail = input.detail ?? null
    if (detail !== null && !detail.status.available) {
        return {
            kind: 'store_unavailable',
            message: tracesCopy.detailStoreUnavailableHint(
                detail.status.error ?? tracesCopy.errorFallback
            ),
        }
    }
    if (detail === null) {
        if (input.failed === true) {
            return { kind: 'error', message: tracesCopy.detailErrorHint }
        }
        return { kind: 'loading' }
    }
    if (!detail.found || detail.spans.length === 0) {
        return { kind: 'not_found', message: tracesCopy.detailNotFoundHint }
    }
    return { kind: 'ready', detail }
}

export function spanStatusView(status: TracesSpanStatus): {
    readonly word: string
    readonly tone: 'live' | 'fault' | 'idle'
} {
    switch (status) {
        case 'ok':
            return { word: tracesCopy.spanStatus.ok, tone: 'live' }
        case 'error':
            return { word: tracesCopy.spanStatus.error, tone: 'fault' }
        case 'unset':
            return { word: tracesCopy.spanStatus.unset, tone: 'idle' }
    }
}

export function spanKindLabel(kind: TracesSpanKind): string {
    return tracesCopy.spanKind[kind]
}

export type TraceWaterfallRow = {
    readonly spanId: string
    readonly depth: number
    readonly offsetRatio: number
    readonly widthRatio: number
    readonly label: string
    readonly status: TracesSpanStatus
}

export function traceWaterfallRows(
    spans: readonly TracesSpan[]
): TraceWaterfallRow[] {
    if (spans.length === 0) return []
    const start = (span: TracesSpan) => {
        const parsed = Date.parse(span.startedAt)
        return Number.isFinite(parsed) ? parsed : 0
    }
    const end = (span: TracesSpan) => start(span) + Math.max(0, span.durationMs)
    const minStart = Math.min(...spans.map(start))
    const maxEnd = Math.max(...spans.map(end))
    const total = maxEnd - minStart
    const byId = new Map(spans.map((span) => [span.spanId, span]))
    const depthOf = (span: TracesSpan): number => {
        let depth = 0
        const seen = new Set<string>([span.spanId])
        let parentId = span.parentSpanId
        while (parentId !== null && !seen.has(parentId)) {
            seen.add(parentId)
            const parent = byId.get(parentId)
            if (parent === undefined) break
            depth += 1
            parentId = parent.parentSpanId
        }
        return depth
    }
    return [...spans]
        .sort(
            (left, right) =>
                start(left) - start(right) ||
                left.spanId.localeCompare(right.spanId)
        )
        .map((span) => ({
            spanId: span.spanId,
            depth: depthOf(span),
            offsetRatio: total > 0 ? (start(span) - minStart) / total : 0,
            widthRatio:
                total > 0
                    ? Math.min(1, Math.max(0, span.durationMs / total))
                    : 1,
            label: span.name,
            status: span.status,
        }))
}

export type TraceAttributeEntry = {
    readonly key: string
    readonly value: string
}

export type TraceAttributeFilter = {
    readonly key?: string
    readonly value?: string
}

export function filterTraceAttributes(
    attributes: Readonly<Record<string, string>>,
    filter: TraceAttributeFilter = {}
): TraceAttributeEntry[] {
    const keyNeedle = filter.key?.trim().toLowerCase() ?? ''
    const valueNeedle = filter.value?.trim().toLowerCase() ?? ''
    return Object.entries(attributes)
        .filter(([key, value]) => {
            const keyMatch =
                keyNeedle.length === 0 || key.toLowerCase().includes(keyNeedle)
            const valueMatch =
                valueNeedle.length === 0 ||
                value.toLowerCase().includes(valueNeedle)
            return keyMatch && valueMatch
        })
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => ({ key, value }))
}

export function formatTraceDuration(ms: number | null | undefined): string {
    if (ms === null || ms === undefined) return '—'
    if (!Number.isFinite(ms) || ms < 0) return '—'
    if (ms < 1) return `${String(Math.round(ms * 10) / 10)} ms`
    if (ms < 1_000) return `${String(Math.round(ms))} ms`
    if (ms < 60_000) return `${String(Math.round((ms / 1_000) * 10) / 10)} s`
    const totalSeconds = Math.round(ms / 1_000)
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    if (minutes < 60) {
        return seconds === 0
            ? `${String(minutes)} min`
            : `${String(minutes)} min ${String(seconds)} s`
    }
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    return rest === 0
        ? `${String(hours)} h`
        : `${String(hours)} h ${String(rest)} min`
}

export function traceSummaryMeta(trace: TracesSummary): string {
    return tracesCopy.traceRowMeta(trace.spanCount, trace.errorCount)
}

/** Service-name search link; trace responses carry names, not service ids. */
export function traceServiceSearchHref(serviceName: string): string {
    return Services({}, { q: serviceName })
}

/** Attribute-driven links only: absent attributes produce no link. */
export function traceAttributeLinks(
    attributes: Readonly<Record<string, string>>
): TraceLinks {
    return traceLinks(attributes)
}

export function mergedSpanAttributes(
    spans: readonly TracesSpan[]
): Record<string, string> {
    return spans.reduce<Record<string, string>>(
        (attributes, span) => ({ ...attributes, ...span.attributes }),
        {}
    )
}

export function hasTraceLinks(links: TraceLinks): boolean {
    return (
        links.serviceHref !== undefined ||
        links.deploymentHref !== undefined ||
        links.requestsHref !== undefined ||
        links.alertsHref !== undefined
    )
}

export function traceDetailMeta(detail: TracesDetail): string {
    return tracesCopy.waterfallMeta(
        detail.spans.length,
        formatTraceDuration(detail.durationMs)
    )
}
