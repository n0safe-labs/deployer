import type {
    InboxIncident,
    PlatformSloObjective,
    PlatformSloSummary,
} from '@deployer/bff-contracts'

/**
 * The SLO and incident report renderers.
 *
 * ── WHY THIS IS PURE ────────────────────────────────────────────────────────
 * A report is evidence: the service reads the live sources for the requested
 * period and hands the facts here. Keeping the renderer free of Effects,
 * repositories and the clock makes it testable with fixed facts, and makes "a
 * failed source is an error, not an empty table" a rule a spec can prove.
 *
 * ── WHY EVERY ROW NAMES THE PERIOD ──────────────────────────────────────────
 * A CSV that leaves the window in a filename loses it the moment someone opens the
 * file. Every row carries `generated_at`, `period_start` and `period_end`, so a
 * spreadsheet and a diff both keep the claim.
 *
 * ── WHY NULLS ARE EMPTY, NOT ZERO ───────────────────────────────────────────
 * A probe read that returned no sample is unknown. Printing `0` would claim a
 * measured zero, which is a different (and usually alarming) fact. Null cells stay
 * empty in CSV and `null` in JSON.
 */

export type ReportPeriod = {
    readonly start: string
    readonly end: string
}

export type SloReportRow = {
    readonly key: string
    readonly kind: PlatformSloObjective['kind']
    readonly scope: PlatformSloObjective['scope']
    readonly subject: string
    readonly serviceId: string | null
    readonly projectId: string
    readonly target: number
    readonly samples: number
    readonly good: number
    readonly observedRatio: number | null
    readonly observedP95Ms: number | null
    readonly burnOneHour: number | null
    readonly burnSixHours: number | null
    readonly burnDay: number | null
    readonly budgetAllowed: number
    readonly budgetConsumed: number
    readonly budgetRemaining: number
    readonly budgetRemainingRatio: number
    readonly budgetExhausted: boolean
    readonly state: PlatformSloObjective['state']
}

export type SloReportDocument = {
    readonly kind: 'slo'
    readonly title: string
    readonly generatedAt: string
    readonly period: ReportPeriod
    readonly source: string
    readonly coverage: {
        readonly objectives: number
        readonly notChecked: readonly string[]
        /**
         * What the period means here: the objectives are measured over the platform's
         * own windows at generation time, not re-windowed to the requested range.
         */
        readonly note: string
    }
    readonly totals: {
        readonly exhausted: number
        readonly atRisk: number
        readonly meeting: number
        readonly unknown: number
    }
    readonly objectives: readonly SloReportRow[]
}

export type IncidentReportRow = {
    readonly id: string
    readonly key: string
    readonly title: string
    readonly severity: InboxIncident['severity']
    readonly state: InboxIncident['state']
    readonly openedAt: string
    readonly closedAt: string | null
    readonly serviceId: string | null
    readonly resourceType: InboxIncident['resourceType']
    readonly resourceId: string | null
    /** The timeline facts the ledger exposes without composing each incident's detail. */
    readonly timelineSummary: {
        readonly acknowledgedAt: string | null
        readonly noteCount: number | null
        readonly channelCount: number
        readonly notifyCount: number
    }
}

export type IncidentReportDocument = {
    readonly kind: 'incident'
    readonly title: string
    readonly generatedAt: string
    readonly period: ReportPeriod
    readonly source: string
    readonly coverage: {
        readonly incidents: number
        readonly open: number
        readonly resolved: number
        /** True when the ledger held more incidents than the report read. */
        readonly truncated: boolean
        /** Sources the incident read named as not answered (`deployments`, `audit`). */
        readonly notChecked: readonly string[]
        readonly note: string
    }
    readonly incidents: readonly IncidentReportRow[]
}

export type OperationalReportDocument =
    SloReportDocument | IncidentReportDocument

const toSloRow = (objective: PlatformSloObjective): SloReportRow => ({
    key: objective.key,
    kind: objective.kind,
    scope: objective.scope,
    subject: objective.subject,
    serviceId: objective.serviceId,
    projectId: objective.projectId,
    target: objective.target,
    samples: objective.samples,
    good: objective.good,
    observedRatio: objective.observedRatio,
    observedP95Ms: objective.observedP95Ms,
    burnOneHour: objective.burnRate.oneHour,
    burnSixHours: objective.burnRate.sixHours,
    burnDay: objective.burnRate.day,
    budgetAllowed: objective.errorBudget.allowed,
    budgetConsumed: objective.errorBudget.consumed,
    budgetRemaining: objective.errorBudget.remaining,
    budgetRemainingRatio: objective.errorBudget.remainingRatio,
    budgetExhausted: objective.errorBudget.exhausted,
    state: objective.state,
})

/** Build the SLO document from the summary the platform already computes. */
export function buildSloReport(input: {
    readonly title: string
    readonly generatedAt: string
    readonly period: ReportPeriod
    readonly summary: PlatformSloSummary
    readonly notChecked?: readonly string[]
}): SloReportDocument {
    const objectives = input.summary.objectives.map(toSloRow)
    return {
        kind: 'slo',
        title: input.title,
        generatedAt: input.generatedAt,
        period: input.period,
        source: 'platform-metrics SLO summary (health_checks probes and finished deployments)',
        coverage: {
            objectives: objectives.length,
            notChecked: [...(input.notChecked ?? [])],
            note: 'Objectives are evaluated over the platform SLO windows (1 h, 6 h, 1 d, 30 d) at generation time; the period is the report request window.',
        },
        totals: {
            exhausted: objectives.filter((row) => row.state === 'exhausted')
                .length,
            atRisk: objectives.filter((row) => row.state === 'at-risk').length,
            meeting: objectives.filter((row) => row.state === 'meeting').length,
            unknown: objectives.filter((row) => row.state === 'unknown').length,
        },
        objectives,
    }
}

const toIncidentRow = (incident: InboxIncident): IncidentReportRow => ({
    id: incident.id,
    key: incident.key,
    title: incident.title,
    severity: incident.severity,
    state: incident.state,
    openedAt: incident.openedAt,
    closedAt: incident.closedAt,
    serviceId: incident.serviceId,
    resourceType: incident.resourceType,
    resourceId: incident.resourceId,
    timelineSummary: {
        acknowledgedAt: incident.acknowledgedAt,
        noteCount: incident.noteCount,
        channelCount: incident.channelCount,
        notifyCount: incident.notifyCount,
    },
})

/** Build the incident document from the ledger rows the incident service composed. */
export function buildIncidentReport(input: {
    readonly title: string
    readonly generatedAt: string
    readonly period: ReportPeriod
    readonly incidents: readonly InboxIncident[]
    readonly truncated: boolean
    readonly notChecked?: readonly string[]
}): IncidentReportDocument {
    const rows = input.incidents.map(toIncidentRow)
    return {
        kind: 'incident',
        title: input.title,
        generatedAt: input.generatedAt,
        period: input.period,
        source: 'inbox incident ledger (notification_incidents, incident audit and delivery counts)',
        coverage: {
            incidents: rows.length,
            open: rows.filter((row) => row.state === 'open').length,
            resolved: rows.filter((row) => row.state === 'resolved').length,
            truncated: input.truncated,
            notChecked: [...(input.notChecked ?? [])],
            note: 'Incidents overlap the period when they opened at or before its end and closed at or after its start.',
        },
        incidents: rows,
    }
}

/** A deterministic JSON body: the document as it will be stored and downloaded. */
export function renderJson(document: OperationalReportDocument): string {
    return `${JSON.stringify(document, null, 2)}\n`
}

/** The scalar types a CSV cell can hold; `String` is only called on the safe ones. */
type CsvScalar = string | number | boolean | null | undefined

const escapeCsv = (value: CsvScalar): string => {
    if (value === null || value === undefined) return ''
    const text =
        typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value)
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

const csvLine = (values: readonly CsvScalar[]): string =>
    values.map(escapeCsv).join(',')

/**
 * The CSV body, one row per objective/incident. A header-only file is a real
 * answer ("the period had no incident"); an empty body would be indistinguishable
 * from a broken renderer.
 */
export function renderCsv(document: OperationalReportDocument): string {
    if (document.kind === 'slo') {
        const header = [
            'generated_at',
            'period_start',
            'period_end',
            'key',
            'kind',
            'scope',
            'subject',
            'service_id',
            'project_id',
            'target',
            'samples',
            'good',
            'observed_ratio',
            'observed_p95_ms',
            'burn_one_hour',
            'burn_six_hours',
            'burn_day',
            'budget_allowed',
            'budget_consumed',
            'budget_remaining',
            'budget_remaining_ratio',
            'budget_exhausted',
            'state',
        ]
        const rows = document.objectives.map((row) =>
            csvLine([
                document.generatedAt,
                document.period.start,
                document.period.end,
                row.key,
                row.kind,
                row.scope,
                row.subject,
                row.serviceId,
                row.projectId,
                row.target,
                row.samples,
                row.good,
                row.observedRatio,
                row.observedP95Ms,
                row.burnOneHour,
                row.burnSixHours,
                row.burnDay,
                row.budgetAllowed,
                row.budgetConsumed,
                row.budgetRemaining,
                row.budgetRemainingRatio,
                row.budgetExhausted,
                row.state,
            ])
        )
        return [csvLine(header), ...rows].join('\n') + '\n'
    }

    const header = [
        'generated_at',
        'period_start',
        'period_end',
        'id',
        'key',
        'title',
        'severity',
        'state',
        'opened_at',
        'closed_at',
        'service_id',
        'resource_type',
        'resource_id',
        'acknowledged_at',
        'note_count',
        'channel_count',
        'notify_count',
    ]
    const rows = document.incidents.map((row) =>
        csvLine([
            document.generatedAt,
            document.period.start,
            document.period.end,
            row.id,
            row.key,
            row.title,
            row.severity,
            row.state,
            row.openedAt,
            row.closedAt,
            row.serviceId,
            row.resourceType,
            row.resourceId,
            row.timelineSummary.acknowledgedAt,
            row.timelineSummary.noteCount,
            row.timelineSummary.channelCount,
            row.timelineSummary.notifyCount,
        ])
    )
    return [csvLine(header), ...rows].join('\n') + '\n'
}

export function renderOperationalReport(
    format: 'json' | 'csv',
    document: OperationalReportDocument
): string {
    return format === 'csv' ? renderCsv(document) : renderJson(document)
}

/** The download filename; the report id is not part of it, the title is. */
export function reportFilename(input: {
    readonly title: string
    readonly format: 'json' | 'csv'
    readonly generatedAt: string
}): string {
    const slug =
        input.title
            .toLowerCase()
            .replaceAll(/[^a-z0-9]+/g, '-')
            .replaceAll(/^-+|-+$/g, '') || 'report'
    const stamp = input.generatedAt.slice(0, 10)
    return `${slug}-${stamp}.${input.format}`
}
