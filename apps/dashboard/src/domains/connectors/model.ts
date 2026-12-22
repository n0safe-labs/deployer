import type {
    ConnectorsConnector,
    ConnectorsHistoryItem,
    ConnectorsQueryResult,
    ConnectorsQueryStatus,
} from '@deployer/bff-contracts/modules/connectors/connectors'
import type { Tone } from '@deployer/ui/dashboard'

import { CONNECTORS_COPY } from './copy'

export interface StateMark {
    readonly tone: Tone
    readonly word: string
}

export function dialectLabel(dialect: string): string {
    const known =
        CONNECTORS_COPY.dialect[dialect as keyof typeof CONNECTORS_COPY.dialect]
    return known ?? dialect
}

export function connectorStatusMark(
    status: ConnectorsConnector['status']
): StateMark {
    switch (status) {
        case 'untested':
            return { tone: 'idle', word: CONNECTORS_COPY.status.untested }
        case 'ok':
            return { tone: 'live', word: CONNECTORS_COPY.status.ok }
        case 'failed':
            return { tone: 'fault', word: CONNECTORS_COPY.status.failed }
    }
}

export function historyStatusMark(status: ConnectorsQueryStatus): StateMark {
    switch (status) {
        case 'ok':
            return {
                tone: 'live',
                word: CONNECTORS_COPY.historyStatus.ok,
            }
        case 'refused':
            return {
                tone: 'idle',
                word: CONNECTORS_COPY.historyStatus.refused,
            }
        case 'failed':
            return {
                tone: 'fault',
                word: CONNECTORS_COPY.historyStatus.failed,
            }
        case 'error':
            return {
                tone: 'fault',
                word: CONNECTORS_COPY.historyStatus.error,
            }
    }
}

export function testResultSummary(
    connector: Pick<ConnectorsConnector, 'lastTestResult' | 'lastTestedAt'>
): { readonly tone: Tone; readonly title: string; readonly detail: string } {
    if (connector.lastTestResult === null) {
        return {
            tone: 'idle',
            title: CONNECTORS_COPY.status.untested,
            detail: CONNECTORS_COPY.noTestResult,
        }
    }
    if (connector.lastTestResult.status === 'ok') {
        return {
            tone: 'live',
            title: CONNECTORS_COPY.status.ok,
            detail:
                connector.lastTestResult.reason === null
                    ? CONNECTORS_COPY.testOk
                    : redactCredentials(connector.lastTestResult.reason),
        }
    }
    return {
        tone: 'fault',
        title: CONNECTORS_COPY.status.failed,
        detail:
            connector.lastTestResult.reason === null
                ? CONNECTORS_COPY.testFailedFallback
                : redactCredentials(connector.lastTestResult.reason),
    }
}

export function secretStateLabel(hasSecret: boolean): string {
    return hasSecret
        ? CONNECTORS_COPY.secretStored
        : CONNECTORS_COPY.secretMissing
}

function errorMessage(error: unknown): string {
    try {
        if (typeof error === 'string') return error
        if (error instanceof Error) return error.message
        if (error !== null && typeof error === 'object') {
            const value = Reflect.get(error, 'message')
            if (typeof value === 'string') return value
        }
        return ''
    } catch {
        return ''
    }
}

/** Defence-in-depth redaction for any error text shown on the dashboard. */
export function redactCredentials(text: string): string {
    if (typeof text !== 'string') return ''
    return text
        .replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^/\s@]+)@/gi, '$1[redacted]@')
        .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
        .replace(
            /\b(password|passwd|pwd|secret|token|api[_-]?key|authorization|credential|credentials)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;)]+)/gi,
            '$1=[redacted]'
        )
}

export function connectorFailureCopy(error: unknown): string {
    const message = errorMessage(error)
    const redacted = redactCredentials(message).trim()
    if (message.includes('query_not_read_only')) {
        return redacted === ''
            ? CONNECTORS_COPY.failures.queryNotReadOnly
            : `${CONNECTORS_COPY.failures.queryNotReadOnly} ${redacted}`
    }
    if (message.includes('connector_driver_unavailable')) {
        return redacted === ''
            ? CONNECTORS_COPY.failures.driverUnavailable
            : `${CONNECTORS_COPY.failures.driverUnavailable} ${redacted}`
    }
    if (message.includes('database_connector_query_failed')) {
        return redacted === ''
            ? CONNECTORS_COPY.failures.queryFailed
            : `${CONNECTORS_COPY.failures.queryFailed} ${redacted}`
    }
    if (message.includes('database_connector_test_failed')) {
        return redacted === ''
            ? CONNECTORS_COPY.failures.testFailed
            : `${CONNECTORS_COPY.failures.testFailed} ${redacted}`
    }
    return redacted === '' ? CONNECTORS_COPY.failures.unknown : redacted
}

export function isConnectorUnavailable(error: unknown): boolean {
    if (error === null || typeof error !== 'object') return false
    const candidate = error as {
        status?: unknown
        code?: unknown
        data?: { status?: unknown; statusCode?: unknown }
    }
    return (
        candidate.status === 424 ||
        candidate.code === 'FAILED_DEPENDENCY' ||
        candidate.data?.status === 424 ||
        candidate.data?.statusCode === 424
    )
}

export function parseConnectorOptions(
    text: string
):
    | { readonly ok: true; readonly value: Record<string, unknown> }
    | { readonly ok: false; readonly reason: string } {
    const trimmed = text.trim()
    if (trimmed === '') return { ok: true, value: {} }
    let parsed: unknown
    try {
        parsed = JSON.parse(trimmed)
    } catch {
        return { ok: false, reason: CONNECTORS_COPY.optionsInvalid }
    }
    if (
        parsed === null ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed)
    ) {
        return { ok: false, reason: CONNECTORS_COPY.optionsInvalid }
    }
    return { ok: true, value: parsed as Record<string, unknown> }
}

export function formatQueryCell(value: unknown): string {
    if (value === null || value === undefined) return CONNECTORS_COPY.nullCell
    if (typeof value === 'string') return value
    if (typeof value === 'boolean') return value ? 'true' : 'false'
    if (typeof value === 'number') return String(value)
    if (typeof value === 'bigint') return value.toString()
    if (value instanceof Date) return value.toISOString()
    if (value instanceof Uint8Array) return CONNECTORS_COPY.binaryCell
    try {
        return JSON.stringify(value) ?? CONNECTORS_COPY.nullCell
    } catch {
        return CONNECTORS_COPY.unserializableCell
    }
}

export function queryResultTable(
    result: Pick<ConnectorsQueryResult, 'columns' | 'rows'>
): { readonly columns: string[]; readonly rows: string[][] } {
    const columns = [...result.columns]
    return {
        columns,
        rows: result.rows.map((row) =>
            columns.map((column) => formatQueryCell(row[column]))
        ),
    }
}

export function formatHistoryDuration(durationMs: number): string {
    const value = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0
    if (value < 1000) return CONNECTORS_COPY.durationMs(value)
    return CONNECTORS_COPY.durationSeconds(value / 1000)
}

export function formatHistoryTimestamp(iso: string): string {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return iso
    return `${date.toISOString().slice(0, 19).replace('T', ' ')} ${CONNECTORS_COPY.utcSuffix}`
}

export function historySummary(
    item: Pick<ConnectorsHistoryItem, 'status' | 'rowCount' | 'durationMs'>
): string {
    const status = historyStatusMark(item.status).word
    const rows =
        item.rowCount === null
            ? CONNECTORS_COPY.noRowCount
            : CONNECTORS_COPY.resultRows(item.rowCount)
    return `${status} · ${rows} · ${formatHistoryDuration(item.durationMs)}`
}
