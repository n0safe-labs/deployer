import { describe, expect, it } from 'vitest'

import type { ConnectorsConnector } from '@deployer/bff-contracts/modules/connectors/connectors'

import { CONNECTORS_COPY } from './copy'
import {
    connectorFailureCopy,
    connectorStatusMark,
    dialectLabel,
    formatHistoryDuration,
    formatHistoryTimestamp,
    formatQueryCell,
    historyStatusMark,
    historySummary,
    isConnectorUnavailable,
    parseConnectorOptions,
    queryResultTable,
    redactCredentials,
    secretStateLabel,
    testResultSummary,
} from './model'

function connector(
    overrides: Partial<ConnectorsConnector> = {}
): ConnectorsConnector {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        organizationId: 'org-1',
        projectId: null,
        name: 'Reporting',
        dialect: 'postgres',
        host: 'db.internal',
        port: 5432,
        database: 'analytics',
        username: 'reader',
        sslMode: 'prefer',
        options: {},
        hasSecret: true,
        status: 'untested',
        lastTestedAt: null,
        lastTestResult: null,
        createdBy: 'user-1',
        updatedBy: null,
        rowVersion: 1,
        createdAt: '2026-12-16T12:00:00.000Z',
        updatedAt: '2026-12-16T12:00:00.000Z',
        ...overrides,
    }
}

describe('connector labels and state helpers', () => {
    it('labels every dialect and preserves an unknown dialect', () => {
        expect(dialectLabel('postgres')).toBe('PostgreSQL')
        expect(dialectLabel('postgresql')).toBe('PostgreSQL')
        expect(dialectLabel('mysql')).toBe('MySQL')
        expect(dialectLabel('sqlite')).toBe('SQLite')
        expect(dialectLabel('oracle')).toBe('oracle')
    })

    it('maps connector status to honest tones and words', () => {
        expect(connectorStatusMark('untested')).toEqual({
            tone: 'idle',
            word: CONNECTORS_COPY.status.untested,
        })
        expect(connectorStatusMark('ok').tone).toBe('live')
        expect(connectorStatusMark('failed').tone).toBe('fault')
    })

    it('describes credential state without exposing a value', () => {
        expect(secretStateLabel(true)).toBe(CONNECTORS_COPY.secretStored)
        expect(secretStateLabel(false)).toBe(CONNECTORS_COPY.secretMissing)
    })

    it('summarises test results honestly and redacts a failure reason', () => {
        expect(testResultSummary(connector())).toMatchObject({
            tone: 'idle',
            detail: CONNECTORS_COPY.noTestResult,
        })
        expect(
            testResultSummary(
                connector({
                    lastTestedAt: '2026-12-16T12:00:00.000Z',
                    lastTestResult: { status: 'ok', reason: null },
                })
            ).tone
        ).toBe('live')
        const failed = testResultSummary(
            connector({
                lastTestedAt: '2026-12-16T12:00:00.000Z',
                lastTestResult: {
                    status: 'failed',
                    reason: 'postgres://reader:secret@db.internal refused password=secret',
                },
            })
        )
        expect(failed.tone).toBe('fault')
        expect(failed.detail).not.toContain('secret')
    })

    it('maps query history statuses and formats summaries', () => {
        expect(historyStatusMark('ok')).toEqual({
            tone: 'live',
            word: CONNECTORS_COPY.historyStatus.ok,
        })
        expect(historyStatusMark('refused').tone).toBe('idle')
        expect(historyStatusMark('failed').tone).toBe('fault')
        expect(historyStatusMark('error').tone).toBe('fault')
        expect(formatHistoryDuration(15)).toBe('15 ms')
        expect(formatHistoryDuration(1500)).toBe('1.5 s')
        expect(formatHistoryDuration(-5)).toBe('0 ms')
        expect(
            historySummary({ status: 'ok', rowCount: 2, durationMs: 15 })
        ).toContain('Succeeded')
        expect(
            historySummary({ status: 'ok', rowCount: 2, durationMs: 15 })
        ).toContain('2 rows')
        expect(
            historySummary({ status: 'refused', rowCount: null, durationMs: 0 })
        ).toContain(CONNECTORS_COPY.noRowCount)
        expect(formatHistoryTimestamp('2026-12-16T12:34:56.000Z')).toBe(
            '2026-12-16 12:34:56 UTC'
        )
        expect(formatHistoryTimestamp('not-a-date')).toBe('not-a-date')
    })
})

describe('query result and option formatting', () => {
    it('formats cells for a table without hiding nulls or binary data', () => {
        expect(formatQueryCell(null)).toBe('NULL')
        expect(formatQueryCell(undefined)).toBe('NULL')
        expect(formatQueryCell('text')).toBe('text')
        expect(formatQueryCell(42)).toBe('42')
        expect(formatQueryCell(true)).toBe('true')
        expect(formatQueryCell(BigInt(12))).toBe('12')
        expect(formatQueryCell(new Date('2026-12-16T12:00:00.000Z'))).toBe(
            '2026-12-16T12:00:00.000Z'
        )
        expect(formatQueryCell(new Uint8Array([1, 2]))).toBe('[binary]')
        expect(formatQueryCell({ a: 1 })).toBe('{"a":1}')
    })

    it('shapes columns and rows into strings for the result table', () => {
        const table = queryResultTable({
            columns: ['id', 'name'],
            rows: [
                { id: 1, name: 'alpha' },
                { id: 2, name: null },
            ],
        })
        expect(table).toEqual({
            columns: ['id', 'name'],
            rows: [
                ['1', 'alpha'],
                ['2', 'NULL'],
            ],
        })
    })

    it('parses connector options as a JSON object, empty as {}', () => {
        expect(parseConnectorOptions('   ')).toEqual({ ok: true, value: {} })
        expect(parseConnectorOptions('{"application":"console"}')).toEqual({
            ok: true,
            value: { application: 'console' },
        })
        expect(parseConnectorOptions('[]').ok).toBe(false)
        expect(parseConnectorOptions('"scalar"').ok).toBe(false)
        expect(parseConnectorOptions('{').ok).toBe(false)
    })
})

describe('credential redaction and failure copy', () => {
    it('strips URLs credentials, key/value secrets and bearer tokens', () => {
        const clean = redactCredentials(
            'failed postgres://user:top-secret@db.internal:5432/app password=another-secret Authorization: Bearer abc.def'
        )
        expect(clean).not.toContain('top-secret')
        expect(clean).not.toContain('another-secret')
        expect(clean).not.toContain('abc.def')
        expect(clean).toContain('[redacted]')
    })

    it('maps typed refusals to copy and never leaks a credential from an error', () => {
        expect(
            connectorFailureCopy(
                new Error(
                    'query_not_read_only: forbidden keyword DROP password=secret'
                )
            )
        ).toContain(CONNECTORS_COPY.failures.queryNotReadOnly)
        const unavailable = connectorFailureCopy(
            new Error(
                'connector_driver_unavailable: dialect sqlite manual path: sqlite3 token=abc'
            )
        )
        expect(unavailable).toContain(
            CONNECTORS_COPY.failures.driverUnavailable
        )
        expect(unavailable).not.toContain('abc')
        const generic = connectorFailureCopy(
            new Error('connect postgres://u:secret@db failed password=secret')
        )
        expect(generic).not.toContain('secret')
        expect(connectorFailureCopy(undefined)).toBe(
            CONNECTORS_COPY.failures.unknown
        )
        const hostile = {
            get message(): string {
                throw new Error('boom')
            },
        }
        expect(connectorFailureCopy(hostile)).toBe(
            CONNECTORS_COPY.failures.unknown
        )
    })

    it('detects the dependency_missing refusal shape', () => {
        expect(isConnectorUnavailable({ status: 424 })).toBe(true)
        expect(isConnectorUnavailable({ code: 'FAILED_DEPENDENCY' })).toBe(true)
        expect(isConnectorUnavailable({ data: { statusCode: 424 } })).toBe(true)
        expect(isConnectorUnavailable({ status: 403 })).toBe(false)
        expect(isConnectorUnavailable(null)).toBe(false)
    })
})
