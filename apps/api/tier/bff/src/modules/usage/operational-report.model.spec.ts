import { describe, expect, it } from 'vitest'

import type {
    InboxIncident,
    PlatformSloObjective,
} from '@deployer/bff-contracts'

import {
    buildIncidentReport,
    buildSloReport,
    renderCsv,
    renderJson,
    renderOperationalReport,
    reportFilename,
} from './operational-report.model'

const PERIOD = {
    start: '2026-11-01T00:00:00.000Z',
    end: '2026-12-01T00:00:00.000Z',
}
const GENERATED_AT = '2026-12-01T12:00:00.000Z'

const objective = (
    overrides: Partial<PlatformSloObjective> = {}
): PlatformSloObjective => ({
    key: 'service:11111111-1111-4111-8111-111111111111:availability',
    kind: 'availability',
    scope: 'service',
    serviceId: '11111111-1111-4111-8111-111111111111',
    projectId: '22222222-2222-4222-8222-222222222222',
    subject: 'api',
    target: 0.999,
    windowSeconds: 2_592_000,
    thresholdMs: null,
    samples: 100,
    good: 99,
    observedRatio: 0.99,
    observedP95Ms: null,
    errorBudget: {
        allowed: 0.1,
        consumed: 1,
        remaining: 0,
        remainingRatio: 0,
        exhausted: true,
    },
    burnRate: { oneHour: null, sixHours: null, day: null },
    state: 'exhausted',
    ...overrides,
})

const incident = (overrides: Partial<InboxIncident> = {}): InboxIncident => ({
    id: 'service:11111111-1111-4111-8111-111111111111@1764547200000',
    key: 'service:11111111-1111-4111-8111-111111111111',
    resourceType: 'service',
    resourceId: '11111111-1111-4111-8111-111111111111',
    serviceId: '11111111-1111-4111-8111-111111111111',
    severity: 'blocking',
    state: 'resolved',
    title: 'service.down on api',
    openedAt: '2026-11-10T00:00:00.000Z',
    closedAt: '2026-11-10T00:10:00.000Z',
    ownerId: null,
    acknowledgedAt: null,
    noteCount: null,
    channelCount: 2,
    notifyCount: 3,
    ...overrides,
})

const splitCsv = (csv: string): string[][] =>
    csv
        .trim()
        .split('\n')
        .map((line) => line.split(','))

describe('SLO report rendering', () => {
    it('keeps null evidence null and states the period and generation time', () => {
        const document = buildSloReport({
            title: 'SLO report',
            generatedAt: GENERATED_AT,
            period: PERIOD,
            summary: {
                objectives: [objective()],
                exhausted: 1,
                atRisk: 0,
                generatedAt: GENERATED_AT,
            },
        })
        const parsed = JSON.parse(renderJson(document)) as {
            readonly generatedAt: string
            readonly period: { readonly start: string }
            readonly objectives: readonly Record<string, unknown>[]
        }

        expect(parsed.generatedAt).toBe(GENERATED_AT)
        expect(parsed.period.start).toBe(PERIOD.start)
        expect(parsed.objectives[0]).toMatchObject({
            key: objective().key,
            observedRatio: 0.99,
            observedP95Ms: null,
            burnOneHour: null,
            state: 'exhausted',
        })
        expect(document.totals).toEqual({
            exhausted: 1,
            atRisk: 0,
            meeting: 0,
            unknown: 0,
        })
    })

    it('renders one CSV row per objective with an empty cell for unknown p95', () => {
        const csv = renderCsv(
            buildSloReport({
                title: 'SLO report',
                generatedAt: GENERATED_AT,
                period: PERIOD,
                summary: {
                    objectives: [objective()],
                    exhausted: 1,
                    atRisk: 0,
                    generatedAt: GENERATED_AT,
                },
            })
        )
        const [header = [], row = []] = splitCsv(csv)

        expect(header).toContain('observed_p95_ms')
        expect(row?.[0]).toBe(GENERATED_AT)
        expect(row?.[1]).toBe(PERIOD.start)
        expect(row?.[header.indexOf('key')]).toBe(objective().key)
        expect(row?.[header.indexOf('observed_p95_ms')]).toBe('')
    })

    it('quotes a subject that contains a comma', () => {
        const csv = renderCsv(
            buildSloReport({
                title: 'SLO report',
                generatedAt: GENERATED_AT,
                period: PERIOD,
                summary: {
                    objectives: [objective({ subject: 'api, production' })],
                    exhausted: 0,
                    atRisk: 0,
                    generatedAt: GENERATED_AT,
                },
            })
        )

        expect(csv).toContain('"api, production"')
    })
})

describe('incident report rendering', () => {
    it('renders the ledger facts, keeping an unread note count empty', () => {
        const csv = renderCsv(
            buildIncidentReport({
                title: 'Incident report',
                generatedAt: GENERATED_AT,
                period: PERIOD,
                incidents: [incident()],
                truncated: false,
                notChecked: ['audit'],
            })
        )
        const [header = [], row = []] = splitCsv(csv)

        expect(header).toContain('note_count')
        expect(row?.[header.indexOf('id')]).toBe(incident().id)
        expect(row?.[header.indexOf('state')]).toBe('resolved')
        // `audit` did not answer, so the count is unknown, not zero.
        expect(row?.[header.indexOf('note_count')]).toBe('')
        expect(row?.[header.indexOf('acknowledged_at')]).toBe('')
    })

    it('states coverage and truncation in JSON instead of hiding them', () => {
        const document = buildIncidentReport({
            title: 'Incident report',
            generatedAt: GENERATED_AT,
            period: PERIOD,
            incidents: [incident(), incident({ id: 'other', state: 'open' })],
            truncated: true,
            notChecked: ['deployments'],
        })
        const parsed = JSON.parse(renderJson(document)) as {
            readonly coverage: Record<string, unknown>
        }

        expect(parsed.coverage).toMatchObject({
            incidents: 2,
            open: 1,
            resolved: 1,
            truncated: true,
            notChecked: ['deployments'],
        })
    })

    it('writes a header-only CSV for a period with no incident', () => {
        const csv = renderCsv(
            buildIncidentReport({
                title: 'Incident report',
                generatedAt: GENERATED_AT,
                period: PERIOD,
                incidents: [],
                truncated: false,
            })
        )
        const lines = csv.trim().split('\n')

        expect(lines).toHaveLength(1)
        expect(lines[0]).toContain('generated_at')
    })
})

describe('renderer selection', () => {
    const document = buildIncidentReport({
        title: 'Incident report',
        generatedAt: GENERATED_AT,
        period: PERIOD,
        incidents: [],
        truncated: false,
    })

    it('picks JSON or CSV from the stored format', () => {
        expect(renderOperationalReport('json', document)).toBe(
            renderJson(document)
        )
        expect(renderOperationalReport('csv', document)).toBe(
            renderCsv(document)
        )
    })

    it('builds a filename from the title, the day and the format', () => {
        expect(
            reportFilename({
                title: 'Incident report — 2026-11-01 to 2026-12-01',
                format: 'csv',
                generatedAt: GENERATED_AT,
            })
        ).toBe('incident-report-2026-11-01-to-2026-12-01-2026-12-01.csv')
    })
})
