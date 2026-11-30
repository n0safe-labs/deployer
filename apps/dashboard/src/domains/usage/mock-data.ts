import { hash, int, rng, series, timeline } from '@/mocks/random'
import { createStore, nextId } from '@/mocks/store'

/**
 * Usage and reports: sample data. The identity service has analytics procedures, but the new
 * edge exposes none of them yet, so this domain is the whole backend of the screen. Swap the
 * functions below for `orpc.settings.usage…` calls when they exist; the screen does not change.
 */

export type UsageRange = '7d' | '30d' | '90d'

export const RANGES: readonly { value: UsageRange; label: string; days: number }[] = [
    { value: '7d', label: '7 days', days: 7 },
    { value: '30d', label: '30 days', days: 30 },
    { value: '90d', label: '90 days', days: 90 },
]

export function rangeDays(range: UsageRange): number {
    return RANGES.find((entry) => entry.value === range)?.days ?? 30
}

export interface UsageSeries {
    times: string[]
    cpuHours: number[]
    memoryGibHours: number[]
    egressGib: number[]
    deployments: number[]
}

/** Platform-wide daily series for the range. Deterministic per range. */
export function usageSeries(range: UsageRange): UsageSeries {
    const days = rangeDays(range)
    return {
        times: timeline(days, 24 * 3_600_000),
        cpuHours: series(`usage-cpu-${range}`, days, { base: 38, swing: 12, jitter: 5, min: 4 }),
        memoryGibHours: series(`usage-mem-${range}`, days, { base: 96, swing: 20, jitter: 8, min: 10 }),
        egressGib: series(`usage-egress-${range}`, days, { base: 14, swing: 6, jitter: 3, min: 0.5 }),
        deployments: series(`usage-dep-${range}`, days, { base: 7, swing: 4, jitter: 3, min: 0 }).map(Math.round),
    }
}

export interface UsageRow {
    projectId: string
    name: string
    cpuHours: number
    memoryGibHours: number
    storageBytes: number
    egressBytes: number
    deployments: number
}

/** One row per real project, with sample numbers seeded by the project id. */
export function usageRows(
    projects: readonly { id: string; name: string }[],
    range: UsageRange
): UsageRow[] {
    const days = rangeDays(range)
    return projects.map((project) => {
        const random = rng(`${project.id}-${range}`)
        const weight = 0.4 + (hash(project.id) % 100) / 100
        return {
            projectId: project.id,
            name: project.name,
            cpuHours: Math.round(days * 3.2 * weight * (0.7 + random() * 0.6) * 10) / 10,
            memoryGibHours: Math.round(days * 6.4 * weight * (0.7 + random() * 0.6) * 10) / 10,
            storageBytes: Math.round(weight * (0.5 + random()) * 6 * 1024 ** 3),
            egressBytes: Math.round(days * weight * (0.4 + random()) * 0.6 * 1024 ** 3),
            deployments: int(random, Math.round(days * 0.2), Math.round(days * 1.4)),
        }
    })
}

export function usageCsv(rows: readonly UsageRow[], range: UsageRange): string {
    const head = ['project', 'range', 'cpu_hours', 'memory_gib_hours', 'storage_bytes', 'egress_bytes', 'deployments']
    const lines = rows.map((row) =>
        [csvCell(row.name), range, row.cpuHours, row.memoryGibHours, row.storageBytes, row.egressBytes, row.deployments].join(',')
    )
    return [head.join(','), ...lines].join('\n')
}

function csvCell(value: string): string {
    return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}

// ── Reports ─────────────────────────────────────────────────────────────────

export type ReportKind = 'usage' | 'deployments' | 'audit'
export type ReportFormat = 'csv' | 'json'
export type ReportStatus = 'generating' | 'ready' | 'failed'

export const REPORT_KINDS: readonly { value: ReportKind; label: string; hint: string }[] = [
    { value: 'usage', label: 'Resource usage', hint: 'CPU, memory, storage and traffic per project.' },
    { value: 'deployments', label: 'Releases', hint: 'Every release with its outcome and duration.' },
    { value: 'audit', label: 'Access audit', hint: 'Who signed in, who changed what.' },
]

export interface Report {
    id: string
    kind: ReportKind
    range: UsageRange
    format: ReportFormat
    status: ReportStatus
    sizeBytes: number | null
    createdAt: string
    createdBy: string
}

export interface ReportSchedule {
    id: string
    kind: ReportKind
    cadence: 'weekly' | 'monthly'
    format: ReportFormat
    recipient: string
    enabled: boolean
}

const HOUR = 3_600_000

export const reports = createStore<Report[]>(() => [
    { id: 'rep-seed-1', kind: 'usage', range: '30d', format: 'csv', status: 'ready', sizeBytes: 4_812, createdAt: new Date(Date.now() - 26 * HOUR).toISOString(), createdBy: 'You' },
    { id: 'rep-seed-2', kind: 'deployments', range: '7d', format: 'json', status: 'ready', sizeBytes: 38_204, createdAt: new Date(Date.now() - 4 * 24 * HOUR).toISOString(), createdBy: 'You' },
    { id: 'rep-seed-3', kind: 'audit', range: '90d', format: 'csv', status: 'ready', sizeBytes: 211_930, createdAt: new Date(Date.now() - 9 * 24 * HOUR).toISOString(), createdBy: 'You' },
])

export const schedules = createStore<ReportSchedule[]>(() => [
    { id: 'sch-seed-1', kind: 'usage', cadence: 'monthly', format: 'csv', recipient: 'finance@example.com', enabled: true },
    { id: 'sch-seed-2', kind: 'deployments', cadence: 'weekly', format: 'csv', recipient: 'team@example.com', enabled: false },
])

export function startReport(input: { kind: ReportKind; range: UsageRange; format: ReportFormat }): Report {
    const report: Report = {
        id: nextId('rep'),
        ...input,
        status: 'generating',
        sizeBytes: null,
        createdAt: new Date().toISOString(),
        createdBy: 'You',
    }
    reports.update((all) => [report, ...all])
    // Finishes on its own, like a real job would.
    setTimeout(() => {
        reports.update((all) =>
            all.map((entry) =>
                entry.id === report.id
                    ? { ...entry, status: 'ready', sizeBytes: 2_000 + Math.round(rng(entry.id)() * 120_000) }
                    : entry
            )
        )
    }, 2_600)
    return report
}

export function removeReport(id: string): void {
    reports.update((all) => all.filter((entry) => entry.id !== id))
}

export function addSchedule(input: Omit<ReportSchedule, 'id' | 'enabled'>): ReportSchedule {
    const schedule: ReportSchedule = { id: nextId('sch'), enabled: true, ...input }
    schedules.update((all) => [schedule, ...all])
    return schedule
}

export function toggleSchedule(id: string, enabled: boolean): void {
    schedules.update((all) => all.map((entry) => (entry.id === id ? { ...entry, enabled } : entry)))
}

export function removeSchedule(id: string): void {
    schedules.update((all) => all.filter((entry) => entry.id !== id))
}

/** Hands text to the browser as a file. Client only. */
export function downloadText(filename: string, text: string, type = 'text/plain'): void {
    const url = URL.createObjectURL(new Blob([text], { type }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => {
        URL.revokeObjectURL(url)
    }, 1_000)
}

/** The file a report downloads as: real rows for usage, believable sample rows for the others. */
export function reportBody(report: Report, rows: readonly UsageRow[]): { text: string; type: string } {
    if (report.kind === 'usage' && report.format === 'csv') {
        return { text: usageCsv(rows, report.range), type: 'text/csv' }
    }
    const random = rng(report.id)
    const days = rangeDays(report.range)
    const entries = Array.from({ length: Math.min(60, days * 2) }, (_, index) => {
        const at = new Date(Date.now() - Math.round(random() * days * 24 * 3_600_000)).toISOString()
        return report.kind === 'deployments'
            ? { at, release: `run-${String(1000 + index)}`, status: random() > 0.12 ? 'live' : 'failed', seconds: int(random, 18, 240) }
            : { at, actor: random() > 0.5 ? 'admin@example.com' : 'ops@example.com', action: random() > 0.5 ? 'session.signin' : 'service.update' }
    })
    if (report.format === 'json') {
        return { text: JSON.stringify({ report: report.kind, range: report.range, entries }, null, 2), type: 'application/json' }
    }
    const first = entries[0] ?? {}
    const head = Object.keys(first)
    const lines = entries.map((entry) => Object.values(entry).map((value) => csvCell(String(value))).join(','))
    return { text: [head.join(','), ...lines].join('\n'), type: 'text/csv' }
}
