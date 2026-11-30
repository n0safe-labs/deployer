/**
 * The pure half of alerts, health checks and the status page: wording, thresholds, uptime math
 * and status rollup. No React, no clock except where a `now` is passed in, so every function is
 * testable (see `model.spec.ts`).
 */

import type { Tone } from '@deployer/ui/dashboard'

// ─── Alert rules ────────────────────────────────────────────────────────────

export type AlertMetric =
    | 'cpu'
    | 'memory'
    | 'disk'
    | 'error_rate'
    | 'p95_latency'
    | 'health_check_failing'
    | 'release_failed'
    | 'certificate_expiring'
    | 'node_offline'

export type AlertOperator = 'above' | 'below'
export type AlertSeverity = 'warn' | 'critical'
export type MetricUnit = 'percent' | 'ms' | 'days'

/**
 * `level` metrics have a number to compare, `state` metrics are on or off for a while, an
 * `event` happens once and has nothing to configure.
 */
export type MetricKind = 'level' | 'state' | 'event'

export interface MetricSpec {
    id: AlertMetric
    label: string
    kind: MetricKind
    unit?: MetricUnit
    /** Operators the form offers; the first is the default. */
    operators: readonly AlertOperator[]
    defaultThreshold: number
    defaultDurationMinutes: number
    /** Whether the duration is a field of the rule. */
    hasDuration: boolean
    hint: string
}

export const METRICS: readonly MetricSpec[] = [
    {
        id: 'cpu',
        label: 'CPU',
        kind: 'level',
        unit: 'percent',
        operators: ['above', 'below'],
        defaultThreshold: 85,
        defaultDurationMinutes: 5,
        hasDuration: true,
        hint: 'Share of the CPU the service is allowed to use.',
    },
    {
        id: 'memory',
        label: 'Memory',
        kind: 'level',
        unit: 'percent',
        operators: ['above', 'below'],
        defaultThreshold: 90,
        defaultDurationMinutes: 5,
        hasDuration: true,
        hint: 'Share of the memory limit the service uses.',
    },
    {
        id: 'disk',
        label: 'Disk',
        kind: 'level',
        unit: 'percent',
        operators: ['above', 'below'],
        defaultThreshold: 85,
        defaultDurationMinutes: 10,
        hasDuration: true,
        hint: 'Share of the volume that is full.',
    },
    {
        id: 'error_rate',
        label: 'Error rate',
        kind: 'level',
        unit: 'percent',
        operators: ['above', 'below'],
        defaultThreshold: 5,
        defaultDurationMinutes: 5,
        hasDuration: true,
        hint: 'Share of requests answered with a 5xx.',
    },
    {
        id: 'p95_latency',
        label: 'p95 latency',
        kind: 'level',
        unit: 'ms',
        operators: ['above', 'below'],
        defaultThreshold: 1000,
        defaultDurationMinutes: 10,
        hasDuration: true,
        hint: 'The response time 95 requests in 100 stay under.',
    },
    {
        id: 'health_check_failing',
        label: 'Health check failing',
        kind: 'state',
        operators: ['above'],
        defaultThreshold: 0,
        defaultDurationMinutes: 3,
        hasDuration: true,
        hint: 'The service’s health check keeps failing.',
    },
    {
        id: 'release_failed',
        label: 'Release failed',
        kind: 'event',
        operators: ['above'],
        defaultThreshold: 0,
        defaultDurationMinutes: 0,
        hasDuration: false,
        hint: 'A release ends in a failure.',
    },
    {
        id: 'certificate_expiring',
        label: 'Certificate expiring',
        kind: 'level',
        unit: 'days',
        operators: ['below'],
        defaultThreshold: 14,
        defaultDurationMinutes: 0,
        hasDuration: false,
        hint: 'A certificate has fewer days left than the threshold.',
    },
    {
        id: 'node_offline',
        label: 'Node offline',
        kind: 'state',
        operators: ['above'],
        defaultThreshold: 0,
        defaultDurationMinutes: 2,
        hasDuration: true,
        hint: 'A node stopped reporting.',
    },
]

export function metricSpec(id: AlertMetric): MetricSpec {
    return METRICS.find((metric) => metric.id === id) ?? (METRICS[0] as MetricSpec)
}

export const SEVERITY_WORD: Record<AlertSeverity, string> = {
    warn: 'Warning',
    critical: 'Critical',
}

/** Warning is a ring, critical a triangle: never colour alone. */
export function severityMark(severity: AlertSeverity): { tone: Tone; word: string } {
    return severity === 'critical'
        ? { tone: 'fault', word: SEVERITY_WORD.critical }
        : { tone: 'idle', word: SEVERITY_WORD.warn }
}

/** "1 minute", "5 minutes", "1 hour", "2 hours", "90 minutes". */
export function formatMinutes(minutes: number): string {
    const value = Math.max(0, Math.round(minutes))
    if (value === 1) return '1 minute'
    if (value >= 60 && value % 60 === 0) {
        const hours = value / 60
        return hours === 1 ? '1 hour' : `${String(hours)} hours`
    }
    return `${String(value)} minutes`
}

export function formatThreshold(unit: MetricUnit | undefined, value: number): string {
    const text = String(Math.round(value * 100) / 100)
    if (unit === 'percent') return `${text}%`
    if (unit === 'ms') return `${text} ms`
    if (unit === 'days') return value === 1 ? '1 day' : `${text} days`
    return text
}

export interface ConditionLike {
    metric: AlertMetric
    operator: AlertOperator
    threshold: number
    durationMinutes: number
}

/** The rule as a sentence: "CPU above 85% for 5 minutes". */
export function describeCondition(rule: ConditionLike): string {
    const spec = metricSpec(rule.metric)
    const duration = rule.durationMinutes > 0 ? ` for ${formatMinutes(rule.durationMinutes)}` : ''
    switch (spec.id) {
        case 'release_failed':
            return 'A release fails'
        case 'certificate_expiring':
            return `A certificate has fewer than ${formatThreshold('days', rule.threshold)} left`
        case 'health_check_failing':
            return rule.durationMinutes > 0
                ? `Health check failing${duration}`
                : 'Health check fails'
        case 'node_offline':
            return rule.durationMinutes > 0 ? `A node is offline${duration}` : 'A node goes offline'
        default:
            return `${spec.label} ${rule.operator} ${formatThreshold(spec.unit, rule.threshold)}${duration}`
    }
}

export function evaluateThreshold(
    operator: AlertOperator,
    value: number,
    threshold: number
): boolean {
    return operator === 'above' ? value > threshold : value < threshold
}

/** True when the last `points` samples all breach (a rule needs the breach to last). */
export function sustainedBreach(
    values: readonly number[],
    operator: AlertOperator,
    threshold: number,
    points: number
): boolean {
    const need = Math.max(1, Math.floor(points))
    if (values.length < need) return false
    return values.slice(-need).every((value) => evaluateThreshold(operator, value, threshold))
}

/**
 * How many times a rule would have fired over a series: once each time `points` samples in a row
 * breach, and not again until a sample stops breaching.
 */
export function countFirings(
    values: readonly number[],
    operator: AlertOperator,
    threshold: number,
    points: number
): number {
    const need = Math.max(1, Math.floor(points))
    let run = 0
    let firing = false
    let count = 0
    for (const value of values) {
        if (evaluateThreshold(operator, value, threshold)) {
            run += 1
            if (run >= need && !firing) {
                firing = true
                count += 1
            }
        } else {
            run = 0
            firing = false
        }
    }
    return count
}

/** A peak value in the metric's own unit; `—` when the alert has none (an event). */
export function formatPeak(metric: AlertMetric, value: number | null): string {
    if (value === null) return '—'
    return formatThreshold(metricSpec(metric).unit, value)
}

export function formatRenotify(minutes: number): string {
    return minutes <= 0 ? 'Never' : `Every ${formatMinutes(minutes)}`
}

export const RENOTIFY_CHOICES: readonly { value: string; label: string }[] = [
    { value: '0', label: 'Never, notify once' },
    { value: '30', label: 'Every 30 minutes' },
    { value: '60', label: 'Every hour' },
    { value: '240', label: 'Every 4 hours' },
    { value: '1440', label: 'Every 24 hours' },
]

export const DURATION_CHOICES: readonly { value: string; label: string }[] = [
    { value: '1', label: '1 minute' },
    { value: '2', label: '2 minutes' },
    { value: '3', label: '3 minutes' },
    { value: '5', label: '5 minutes' },
    { value: '10', label: '10 minutes' },
    { value: '15', label: '15 minutes' },
    { value: '30', label: '30 minutes' },
    { value: '60', label: '1 hour' },
]

export type AlertScope =
    | { kind: 'all' }
    | { kind: 'service'; projectId: string; serviceId: string; label: string }

export function describeScope(scope: AlertScope): string {
    return scope.kind === 'all' ? 'All services' : scope.label
}

/** The scope as a form holds it: strings, so a half-chosen service is representable. */
export type ScopeDraft = {
    mode: 'all' | 'service'
    projectId: string
    serviceId: string
    label: string
}

export const ALL_SCOPE: ScopeDraft = { mode: 'all', projectId: '', serviceId: '', label: '' }

export function draftFromScope(scope: AlertScope): ScopeDraft {
    return scope.kind === 'all'
        ? ALL_SCOPE
        : { mode: 'service', projectId: scope.projectId, serviceId: scope.serviceId, label: scope.label }
}

export function scopeFromDraft(draft: ScopeDraft): AlertScope {
    if (draft.mode === 'service' && draft.serviceId !== '') {
        return {
            kind: 'service',
            projectId: draft.projectId,
            serviceId: draft.serviceId,
            label: draft.label,
        }
    }
    return { kind: 'all' }
}

export function scopeError(draft: ScopeDraft): string | undefined {
    return draft.mode === 'service' && draft.serviceId === '' ? 'Choose a service' : undefined
}

/** A silence covers a rule's scope when it is for everything or for the same service. */
export function silenceCovers(silence: AlertScope, target: AlertScope): boolean {
    if (silence.kind === 'all') return true
    return target.kind === 'service' && target.serviceId === silence.serviceId
}

export interface RulePreset {
    id: string
    name: string
    description: string
    metric: AlertMetric
    operator: AlertOperator
    threshold: number
    durationMinutes: number
    severity: AlertSeverity
    renotifyMinutes: number
}

/** "Common rules": one click each, on every service. */
export const RULE_PRESETS: readonly RulePreset[] = [
    {
        id: 'high-cpu',
        name: 'High CPU',
        description: 'A service is working flat out.',
        metric: 'cpu',
        operator: 'above',
        threshold: 85,
        durationMinutes: 5,
        severity: 'warn',
        renotifyMinutes: 240,
    },
    {
        id: 'memory-pressure',
        name: 'Memory pressure',
        description: 'A service is close to its memory limit and may be killed.',
        metric: 'memory',
        operator: 'above',
        threshold: 90,
        durationMinutes: 5,
        severity: 'critical',
        renotifyMinutes: 60,
    },
    {
        id: 'disk-filling',
        name: 'Disk filling up',
        description: 'A volume is nearly full.',
        metric: 'disk',
        operator: 'above',
        threshold: 85,
        durationMinutes: 10,
        severity: 'warn',
        renotifyMinutes: 1440,
    },
    {
        id: 'error-spike',
        name: 'Error rate spike',
        description: 'More than 1 request in 20 fails.',
        metric: 'error_rate',
        operator: 'above',
        threshold: 5,
        durationMinutes: 5,
        severity: 'critical',
        renotifyMinutes: 60,
    },
    {
        id: 'slow-responses',
        name: 'Slow responses',
        description: 'The slowest 5% of requests take over a second.',
        metric: 'p95_latency',
        operator: 'above',
        threshold: 1000,
        durationMinutes: 10,
        severity: 'warn',
        renotifyMinutes: 240,
    },
    {
        id: 'health-failing',
        name: 'Health check failing',
        description: 'A service stopped answering its health check.',
        metric: 'health_check_failing',
        operator: 'above',
        threshold: 0,
        durationMinutes: 3,
        severity: 'critical',
        renotifyMinutes: 60,
    },
    {
        id: 'release-failed',
        name: 'Release failed',
        description: 'A release did not go live.',
        metric: 'release_failed',
        operator: 'above',
        threshold: 0,
        durationMinutes: 0,
        severity: 'critical',
        renotifyMinutes: 0,
    },
    {
        id: 'cert-expiring',
        name: 'Certificate expiring',
        description: 'A certificate will expire within two weeks.',
        metric: 'certificate_expiring',
        operator: 'below',
        threshold: 14,
        durationMinutes: 0,
        severity: 'warn',
        renotifyMinutes: 1440,
    },
    {
        id: 'node-offline',
        name: 'Node offline',
        description: 'A node stopped reporting.',
        metric: 'node_offline',
        operator: 'above',
        threshold: 0,
        durationMinutes: 2,
        severity: 'critical',
        renotifyMinutes: 60,
    },
]

// ─── Silences ───────────────────────────────────────────────────────────────

export const SILENCE_CHOICES: readonly { value: string; label: string; minutes: number }[] = [
    { value: '30', label: '30 minutes', minutes: 30 },
    { value: '60', label: '1 hour', minutes: 60 },
    { value: '240', label: '4 hours', minutes: 240 },
    { value: '1440', label: '24 hours', minutes: 1440 },
    { value: '10080', label: '7 days', minutes: 10080 },
]

export function silenceRemainingMs(until: string, now: number): number {
    const end = Date.parse(until)
    return Number.isNaN(end) ? 0 : end - now
}

export function isSilenceActive(until: string, now: number): boolean {
    return silenceRemainingMs(until, now) > 0
}

/** "42 minutes left", "3 h 12 min left", "2 d 4 h left", "Ended". */
export function formatCountdown(ms: number): string {
    if (ms <= 0) return 'Ended'
    const totalMinutes = Math.ceil(ms / 60_000)
    if (totalMinutes < 60) {
        return totalMinutes === 1 ? '1 minute left' : `${String(totalMinutes)} minutes left`
    }
    const totalHours = Math.floor(totalMinutes / 60)
    if (totalHours < 24) {
        const minutes = totalMinutes % 60
        return minutes === 0
            ? `${String(totalHours)} h left`
            : `${String(totalHours)} h ${String(minutes)} min left`
    }
    const days = Math.floor(totalHours / 24)
    const hours = totalHours % 24
    return hours === 0 ? `${String(days)} d left` : `${String(days)} d ${String(hours)} h left`
}

/** Duration of an alert in words, or `Ongoing` while it is unresolved. */
export function formatSpan(startIso: string, endIso: string | null): string {
    if (endIso === null) return 'Ongoing'
    const ms = Date.parse(endIso) - Date.parse(startIso)
    if (Number.isNaN(ms) || ms < 0) return '—'
    const minutes = Math.round(ms / 60_000)
    if (minutes < 1) return 'Under a minute'
    if (minutes < 60) return `${String(minutes)} min`
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    if (hours < 24) return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`
    const days = Math.floor(hours / 24)
    return `${String(days)} d ${String(hours % 24)} h`
}

// ─── Health checks and uptime ───────────────────────────────────────────────

export type CheckType = 'http' | 'tcp' | 'command'
export type CheckResult = 'pass' | 'fail' | 'timeout'

export const CHECK_TYPE_LABEL: Record<CheckType, string> = {
    http: 'HTTP request',
    tcp: 'TCP connection',
    command: 'Command in the container',
}

export interface StatusRange {
    min: number
    max: number
}

/** "200", "200-299", "200 to 299". `null` when it is not a range of valid HTTP codes. */
export function parseStatusRange(text: string): StatusRange | null {
    const match = /^\s*(\d{3})\s*(?:(?:-|to)\s*(\d{3}))?\s*$/i.exec(text)
    if (!match) return null
    const min = Number(match[1])
    const max = match[2] === undefined ? min : Number(match[2])
    if (min < 100 || max > 599 || max < min) return null
    return { min, max }
}

export function formatStatusRange(range: StatusRange): string {
    return range.min === range.max ? String(range.min) : `${String(range.min)} to ${String(range.max)}`
}

export function statusInRange(code: number, range: StatusRange): boolean {
    return code >= range.min && code <= range.max
}

/**
 * The verdict of one probe. No status code and a latency at or over the timeout is a timeout;
 * a code outside the expected range, or a refused connection, is a fail.
 */
export function checkResult(input: {
    statusCode: number | null
    latencyMs: number
    timeoutMs: number
    expected: StatusRange
    /** TCP and command checks have no status code: they pass when they connect or exit 0. */
    connected?: boolean
}): CheckResult {
    if (input.statusCode === null) {
        if (input.connected === true) return 'pass'
        return input.latencyMs >= input.timeoutMs ? 'timeout' : 'fail'
    }
    if (input.latencyMs >= input.timeoutMs) return 'timeout'
    return statusInRange(input.statusCode, input.expected) ? 'pass' : 'fail'
}

export interface HeaderLine {
    name: string
    value: string
}

/** One `Name: value` per line. `error` names the first line that is not one. */
export function parseHeaders(text: string): { headers: HeaderLine[]; error: string | null } {
    const headers: HeaderLine[] = []
    const lines = text.split('\n')
    for (const [index, raw] of lines.entries()) {
        const line = raw.trim()
        if (line === '') continue
        const colon = line.indexOf(':')
        const name = colon === -1 ? '' : line.slice(0, colon).trim()
        const value = colon === -1 ? '' : line.slice(colon + 1).trim()
        if (name === '' || !/^[A-Za-z0-9-]+$/.test(name) || value === '') {
            return {
                headers: [],
                error: `Line ${String(index + 1)} should look like Name: value`,
            }
        }
        headers.push({ name, value })
    }
    return { headers, error: null }
}

export interface UptimeDay {
    /** `YYYY-MM-DD`, UTC. */
    date: string
    checks: number
    failed: number
}

export type UptimeTone = 'none' | 'full' | 'minor' | 'degraded' | 'down'

/** Availability of one day in percent; `null` when nothing was checked (not 100). */
export function availability(day: Pick<UptimeDay, 'checks' | 'failed'>): number | null {
    if (day.checks <= 0) return null
    return ((day.checks - Math.min(day.failed, day.checks)) / day.checks) * 100
}

export function uptimeTone(percent: number | null): UptimeTone {
    if (percent === null) return 'none'
    if (percent >= 99.9) return 'full'
    if (percent >= 99) return 'minor'
    if (percent >= 95) return 'degraded'
    return 'down'
}

/** Uptime over a window, weighted by checks; `null` when no check ran. */
export function uptimePercent(days: readonly Pick<UptimeDay, 'checks' | 'failed'>[]): number | null {
    let checks = 0
    let failed = 0
    for (const day of days) {
        checks += day.checks
        failed += Math.min(day.failed, day.checks)
    }
    if (checks === 0) return null
    return ((checks - failed) / checks) * 100
}

/** `99.98%`. Truncated, never rounded up: 99.996 must not read as 100%. */
export function formatUptime(percent: number | null): string {
    if (percent === null) return '—'
    if (percent >= 100) return '100%'
    const truncated = Math.floor(percent * 100 + 1e-6) / 100
    return `${truncated.toFixed(2)}%`
}

const UPTIME_WORD: Record<UptimeTone, string> = {
    none: 'No checks',
    full: 'Fully available',
    minor: 'Brief failures',
    degraded: 'Degraded',
    down: 'Mostly down',
}

export function uptimeWord(tone: UptimeTone): string {
    return UPTIME_WORD[tone]
}

export function formatDay(date: string): string {
    const parsed = new Date(`${date}T00:00:00Z`)
    if (Number.isNaN(parsed.getTime())) return date
    return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/** The accessible text of one cell of the uptime strip. */
export function uptimeCellLabel(day: UptimeDay): string {
    const percent = availability(day)
    if (percent === null) return `${formatDay(day.date)}: no checks ran`
    const failed =
        day.failed === 0
            ? 'no failed check'
            : day.failed === 1
              ? '1 failed check'
              : `${String(day.failed)} failed checks`
    return `${formatDay(day.date)}: ${formatUptime(percent)} available, ${failed}`
}

// ─── Status page ────────────────────────────────────────────────────────────

export type ComponentStatus =
    | 'operational'
    | 'degraded'
    | 'partial_outage'
    | 'major_outage'
    | 'maintenance'

const COMPONENT_RANK: Record<ComponentStatus, number> = {
    operational: 0,
    maintenance: 1,
    degraded: 2,
    partial_outage: 3,
    major_outage: 4,
}

const COMPONENT_WORD: Record<ComponentStatus, string> = {
    operational: 'Operational',
    degraded: 'Degraded performance',
    partial_outage: 'Partial outage',
    major_outage: 'Major outage',
    maintenance: 'Under maintenance',
}

export function componentWord(status: ComponentStatus): string {
    return COMPONENT_WORD[status]
}

export function componentTone(status: ComponentStatus): Tone {
    if (status === 'operational') return 'live'
    if (status === 'maintenance') return 'idle'
    return 'fault'
}

export function worstStatus(statuses: readonly ComponentStatus[]): ComponentStatus {
    let worst: ComponentStatus = 'operational'
    for (const status of statuses) {
        if (COMPONENT_RANK[status] > COMPONENT_RANK[worst]) worst = status
    }
    return worst
}

const HEADLINE: Record<ComponentStatus, string> = {
    operational: 'All systems operational',
    maintenance: 'Scheduled maintenance in progress',
    degraded: 'Some systems are slower than usual',
    partial_outage: 'Some systems are down',
    major_outage: 'Major outage',
}

/** The one line at the top of a status page. */
export function rollupStatus(statuses: readonly ComponentStatus[]): {
    status: ComponentStatus
    headline: string
} {
    const status = worstStatus(statuses)
    return { status, headline: HEADLINE[status] }
}

export type UpdateStatus = 'investigating' | 'identified' | 'monitoring' | 'resolved'

export const UPDATE_STATUSES: readonly UpdateStatus[] = [
    'investigating',
    'identified',
    'monitoring',
    'resolved',
]

const UPDATE_WORD: Record<UpdateStatus, string> = {
    investigating: 'Investigating',
    identified: 'Identified',
    monitoring: 'Monitoring',
    resolved: 'Resolved',
}

export function updateWord(status: UpdateStatus): string {
    return UPDATE_WORD[status]
}

/** Monitoring is a fix in flight, so it is the one orange status. */
export function updateTone(status: UpdateStatus): Tone {
    if (status === 'resolved') return 'live'
    if (status === 'monitoring') return 'motion'
    return 'fault'
}

export interface StatusPost {
    id: string
    incidentId: string
    title: string
    status: UpdateStatus
    message: string
    serviceIds: readonly string[]
    at: string
}

export interface StatusIncident {
    id: string
    title: string
    /** Status of the newest update. */
    status: UpdateStatus
    serviceIds: readonly string[]
    startedAt: string
    updatedAt: string
    /** Newest first. */
    updates: readonly StatusPost[]
}

/** Posts grouped by incident, incidents newest first, each one's updates newest first. */
export function groupIncidents(posts: readonly StatusPost[]): StatusIncident[] {
    const byIncident = new Map<string, StatusPost[]>()
    for (const post of posts) {
        const list = byIncident.get(post.incidentId)
        if (list) list.push(post)
        else byIncident.set(post.incidentId, [post])
    }
    const incidents: StatusIncident[] = []
    for (const [id, list] of byIncident) {
        const updates = [...list].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        const newest = updates[0]
        const oldest = updates[updates.length - 1]
        if (!newest || !oldest) continue
        incidents.push({
            id,
            title: oldest.title,
            status: newest.status,
            serviceIds: newest.serviceIds,
            startedAt: oldest.at,
            updatedAt: newest.at,
            updates,
        })
    }
    return incidents.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
}

/** What an unresolved incident does to the services it names. */
export function statusFromIncidents(
    serviceId: string,
    incidents: readonly StatusIncident[]
): ComponentStatus {
    const states: ComponentStatus[] = ['operational']
    for (const incident of incidents) {
        if (incident.status === 'resolved' || !incident.serviceIds.includes(serviceId)) continue
        states.push(incident.status === 'monitoring' ? 'degraded' : 'partial_outage')
    }
    return worstStatus(states)
}

export function slugify(text: string): string {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
        .replace(/-+$/g, '')
}

export function isValidSlug(slug: string): boolean {
    return /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/.test(slug)
}

/** `status.example.com` or `example.com`: a hostname, no scheme, no path. */
export function isValidHostname(host: string): boolean {
    return /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host)
}

export function statusPageAddress(slug: string, customDomain: string): string {
    return customDomain.trim() === '' ? `status.deployer.example/${slug}` : customDomain.trim()
}
