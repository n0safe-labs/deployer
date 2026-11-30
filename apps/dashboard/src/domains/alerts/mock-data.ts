/**
 * Sample data for the screens whose backend does not exist yet: alert rules, silences, alert
 * history, health check history and the public status page.
 *
 * Deterministic: the same service id gives the same history on every visit. The mutable parts
 * live in small stores (see `@/mocks/store`), so a created rule or a posted update shows up in
 * the lists until the page is reloaded.
 */

import { between, hash, int, pick, rng, series, timeline } from '@/mocks/random'
import { createStore, nextId } from '@/mocks/store'

import {
    RULE_PRESETS,
    checkResult,
    metricSpec,
    parseStatusRange,
    type AlertMetric,
    type AlertOperator,
    type AlertScope,
    type AlertSeverity,
    type CheckResult,
    type CheckType,
    type ComponentStatus,
    type StatusPost,
    type UptimeDay,
} from './model'

const DAY = 86_400_000

// ─── Alert rules ────────────────────────────────────────────────────────────

export interface AlertRule {
    id: string
    name: string
    metric: AlertMetric
    operator: AlertOperator
    threshold: number
    durationMinutes: number
    scope: AlertScope
    severity: AlertSeverity
    /** Send to every enabled channel, or only to `channelIds`. */
    allChannels: boolean
    channelIds: string[]
    renotifyMinutes: number
    autoResolve: boolean
    enabled: boolean
    lastTriggeredAt: string | null
    createdAt: string
}

export type AlertRuleInput = Omit<AlertRule, 'id' | 'lastTriggeredAt' | 'createdAt' | 'enabled'> & {
    enabled?: boolean
}

function seedRules(): AlertRule[] {
    const now = Date.now()
    const ids = ['health-failing', 'release-failed', 'high-cpu', 'memory-pressure', 'cert-expiring']
    const ago = [3, 26, 52, null, 190] as const
    return ids.flatMap((id, index) => {
        const preset = RULE_PRESETS.find((entry) => entry.id === id)
        if (!preset) return []
        const hours = ago[index] ?? null
        return [
            {
                id: `rule-${id}`,
                name: preset.name,
                metric: preset.metric,
                operator: preset.operator,
                threshold: preset.threshold,
                durationMinutes: preset.durationMinutes,
                scope: { kind: 'all' as const },
                severity: preset.severity,
                allChannels: true,
                channelIds: [],
                renotifyMinutes: preset.renotifyMinutes,
                autoResolve: true,
                enabled: true,
                lastTriggeredAt: hours === null ? null : new Date(now - hours * 3_600_000).toISOString(),
                createdAt: new Date(now - 40 * DAY).toISOString(),
            },
        ]
    })
}

export const rulesStore = createStore<AlertRule[]>(seedRules)

export function saveRule(input: AlertRuleInput, id?: string): AlertRule {
    const all = rulesStore.get()
    const existing = id === undefined ? undefined : all.find((rule) => rule.id === id)
    if (existing) {
        const updated: AlertRule = {
            ...existing,
            ...input,
            enabled: input.enabled ?? existing.enabled,
        }
        rulesStore.set(all.map((rule) => (rule.id === existing.id ? updated : rule)))
        return updated
    }
    const created: AlertRule = {
        ...input,
        id: nextId('rule'),
        enabled: input.enabled ?? true,
        lastTriggeredAt: null,
        createdAt: new Date().toISOString(),
    }
    rulesStore.set([created, ...all])
    return created
}

export function setRuleEnabled(id: string, enabled: boolean): void {
    rulesStore.update((all) => all.map((rule) => (rule.id === id ? { ...rule, enabled } : rule)))
}

export function deleteRule(id: string): void {
    rulesStore.update((all) => all.filter((rule) => rule.id !== id))
}

/** Adds the presets that are not there yet (same metric and name), on every service. */
export function addPresets(presetIds: readonly string[]): number {
    let added = 0
    rulesStore.update((all) => {
        const next = [...all]
        for (const id of presetIds) {
            const preset = RULE_PRESETS.find((entry) => entry.id === id)
            if (!preset || next.some((rule) => rule.name === preset.name)) continue
            added += 1
            next.unshift({
                id: nextId('rule'),
                name: preset.name,
                metric: preset.metric,
                operator: preset.operator,
                threshold: preset.threshold,
                durationMinutes: preset.durationMinutes,
                scope: { kind: 'all' },
                severity: preset.severity,
                allChannels: true,
                channelIds: [],
                renotifyMinutes: preset.renotifyMinutes,
                autoResolve: true,
                enabled: true,
                lastTriggeredAt: null,
                createdAt: new Date().toISOString(),
            })
        }
        return next
    })
    return added
}

/** A sample series of a metric, for "this rule would have fired N times in the last 7 days". */
export function sampleMetricSeries(metric: AlertMetric, scopeKey: string): number[] {
    const spec = metricSpec(metric)
    const seed = `${scopeKey}:${metric}:rule-preview`
    // 7 days at 15-minute steps.
    const points = 672
    if (spec.unit === 'ms') return series(seed, points, { base: 420, swing: 260, jitter: 140, min: 20 })
    if (spec.unit === 'days') return series(seed, points, { base: 40, swing: 30, jitter: 1, min: 1 })
    if (spec.kind === 'state' || spec.kind === 'event') {
        return series(seed, points, { base: 0.04, swing: 0.04, jitter: 0.1, min: 0, max: 1 }).map((v) =>
            v > 0.2 ? 1 : 0
        )
    }
    const base = metric === 'error_rate' ? 2 : metric === 'disk' ? 62 : 55
    const swing = metric === 'error_rate' ? 2.5 : 22
    return series(seed, points, { base, swing, jitter: swing * 0.5, max: 100 })
}

// ─── Silences ───────────────────────────────────────────────────────────────

export interface Silence {
    id: string
    scope: AlertScope
    reason: string
    createdAt: string
    until: string
    /** Set when someone ended it early. */
    expiredAt: string | null
}

export const silencesStore = createStore<Silence[]>(() => {
    const now = Date.now()
    return [
        {
            id: 'silence-seed-1',
            scope: { kind: 'all' },
            reason: 'Planned maintenance on the first node',
            createdAt: new Date(now - 20 * 60_000).toISOString(),
            until: new Date(now + 100 * 60_000).toISOString(),
            expiredAt: null,
        },
        {
            id: 'silence-seed-2',
            scope: { kind: 'all' },
            reason: 'Load test of the staging stack',
            createdAt: new Date(now - 2 * DAY).toISOString(),
            until: new Date(now - 2 * DAY + 4 * 3_600_000).toISOString(),
            expiredAt: null,
        },
    ]
})

export function createSilence(input: { scope: AlertScope; reason: string; minutes: number }): Silence {
    const now = Date.now()
    const silence: Silence = {
        id: nextId('silence'),
        scope: input.scope,
        reason: input.reason,
        createdAt: new Date(now).toISOString(),
        until: new Date(now + input.minutes * 60_000).toISOString(),
        expiredAt: null,
    }
    silencesStore.update((all) => [silence, ...all])
    return silence
}

export function expireSilence(id: string): void {
    silencesStore.update((all) =>
        all.map((silence) =>
            silence.id === id ? { ...silence, expiredAt: new Date().toISOString() } : silence
        )
    )
}

// ─── Alert history ──────────────────────────────────────────────────────────

export interface AlertEvent {
    id: string
    ruleName: string
    metric: AlertMetric
    severity: AlertSeverity
    scopeLabel: string
    firedAt: string
    resolvedAt: string | null
    /** Worst value seen, in the metric's unit; null for events and states. */
    peak: number | null
    acknowledgedBy: string | null
}

const SAMPLE_SERVICES = ['api-gateway', 'web', 'worker', 'postgres', 'billing'] as const
const SAMPLE_PEOPLE = ['Alex', 'Sam', 'Jordan'] as const
const HISTORY_METRICS: readonly AlertMetric[] = [
    'cpu',
    'memory',
    'p95_latency',
    'health_check_failing',
    'release_failed',
    'error_rate',
    'disk',
    'node_offline',
    'certificate_expiring',
]

function seedHistory(): AlertEvent[] {
    const now = Date.now()
    const random = rng('alerts:history')
    const events: AlertEvent[] = []
    for (let index = 0; index < 14; index += 1) {
        const metric = pick(random, HISTORY_METRICS)
        const spec = metricSpec(metric)
        const preset = RULE_PRESETS.find((entry) => entry.metric === metric)
        const firedMs =
            index === 0 ? now - 25 * 60_000 : now - (2 + index * 2 + between(random, 0, 40)) * 3_600_000 * 1.6
        const durationMin = int(random, 4, 140)
        const open = index === 0
        const peak =
            spec.unit === 'percent'
                ? int(random, 86, 99)
                : spec.unit === 'ms'
                  ? int(random, 1100, 3200)
                  : spec.unit === 'days'
                    ? int(random, 2, 13)
                    : null
        events.push({
            id: `alert-${String(index)}`,
            ruleName: preset?.name ?? spec.label,
            metric,
            severity: preset?.severity ?? 'warn',
            scopeLabel: metric === 'node_offline' ? 'yard-02' : pick(random, SAMPLE_SERVICES),
            firedAt: new Date(firedMs).toISOString(),
            resolvedAt: open ? null : new Date(firedMs + durationMin * 60_000).toISOString(),
            peak,
            acknowledgedBy: open || random() < 0.3 ? null : pick(random, SAMPLE_PEOPLE),
        })
    }
    return events
}

export const historyStore = createStore<AlertEvent[]>(seedHistory)

// ─── Health checks ──────────────────────────────────────────────────────────

export interface HealthConfig {
    type: CheckType
    path: string
    port: string
    command: string
    /** `200-299`, or a single code. */
    expectedStatus: string
    intervalSeconds: number
    timeoutSeconds: number
    retries: number
    gracePeriodSeconds: number
    /** One `Name: value` per line. */
    headers: string
}

export function defaultHealthConfig(path: string | null): HealthConfig {
    return {
        type: 'http',
        path: path ?? '/',
        port: '',
        command: '',
        expectedStatus: '200-299',
        intervalSeconds: 30,
        timeoutSeconds: 5,
        retries: 2,
        gracePeriodSeconds: 20,
        headers: '',
    }
}

/** Saved sample configurations by service id; absent until a save. */
export const healthConfigStore = createStore<Record<string, HealthConfig>>(() => ({}))

export function saveHealthConfig(serviceId: string, config: HealthConfig): void {
    healthConfigStore.update((all) => ({ ...all, [serviceId]: config }))
}

export interface CheckRun {
    id: string
    at: string
    statusCode: number | null
    latencyMs: number
    node: string
    result: CheckResult
    manual: boolean
}

export const checkRunsStore = createStore<Record<string, CheckRun[]>>(() => ({}))

const NODES = ['yard-01', 'yard-02', 'yard-03'] as const

function probe(
    serviceId: string,
    seed: string,
    config: HealthConfig,
    at: number,
    failing: boolean,
    manual: boolean
): CheckRun {
    const random = rng(`${serviceId}:${seed}`)
    const expected = parseStatusRange(config.expectedStatus) ?? { min: 200, max: 299 }
    const timeoutMs = config.timeoutSeconds * 1000
    const kind = random()
    let statusCode: number | null
    let latencyMs: number
    if (!failing) {
        statusCode = config.type === 'http' ? 200 : null
        latencyMs = Math.round(between(random, 38, 190))
    } else if (kind < 0.5) {
        statusCode = config.type === 'http' ? 503 : null
        latencyMs = Math.round(between(random, 30, 140))
    } else {
        statusCode = null
        latencyMs = timeoutMs
    }
    return {
        id: `${seed}`,
        at: new Date(at).toISOString(),
        statusCode,
        latencyMs,
        node: pick(random, NODES),
        result: checkResult({
            statusCode,
            latencyMs,
            timeoutMs,
            expected,
            connected: config.type !== 'http' && !failing,
        }),
        manual,
    }
}

/** Runs one check now, on sample data: it passes unless the service is in a sample outage. */
export function runCheckNow(serviceId: string, config: HealthConfig): CheckRun {
    const current = checkRunsStore.get()[serviceId] ?? []
    const run = probe(serviceId, nextId('manual'), config, Date.now(), false, true)
    checkRunsStore.set({ ...checkRunsStore.get(), [serviceId]: [run, ...current].slice(0, 50) })
    return run
}

function dayString(ms: number): string {
    return new Date(ms).toISOString().slice(0, 10)
}

/** `days` days of uptime, oldest first, ending today. Roughly one probe every 5 minutes. */
export function buildUptimeDays(serviceId: string, days: number, now: number = Date.now()): UptimeDay[] {
    const random = rng(`${serviceId}:uptime`)
    const outageDays = new Set<number>()
    for (let index = 0; index < 2 + (hash(serviceId) % 2); index += 1) {
        outageDays.add(int(random, 6, days - 3))
    }
    const result: UptimeDay[] = []
    const startOfToday = Math.floor(now / DAY) * DAY
    for (let back = days - 1; back >= 0; back -= 1) {
        const dayStart = startOfToday - back * DAY
        const elapsed = back === 0 ? Math.max(0.04, (now - startOfToday) / DAY) : 1
        const checks = Math.round(288 * elapsed)
        const roll = random()
        let failed = 0
        if (outageDays.has(back)) failed = int(random, 24, 90)
        else if (roll < 0.1) failed = int(random, 1, 4)
        else if (roll < 0.16) failed = int(random, 5, 12)
        result.push({ date: dayString(dayStart), checks, failed: Math.min(failed, checks) })
    }
    return result
}

export type HealthRange = '24h' | '7d' | '30d'

export const HEALTH_RANGES: readonly { value: HealthRange; label: string }[] = [
    { value: '24h', label: '24 hours' },
    { value: '7d', label: '7 days' },
    { value: '30d', label: '30 days' },
]

const HEALTH_SHAPE: Record<HealthRange, { points: number; stepMs: number; label: string }> = {
    '24h': { points: 96, stepMs: 15 * 60_000, label: 'last 24 hours' },
    '7d': { points: 84, stepMs: 2 * 3_600_000, label: 'last 7 days' },
    '30d': { points: 90, stepMs: 8 * 3_600_000, label: 'last 30 days' },
}

export interface OutageEvent {
    id: string
    at: string
    kind: 'down' | 'recovered'
    title: string
    detail: string
}

export interface HealthView {
    rangeLabel: string
    times: string[]
    latency: number[]
    uptimeDays: UptimeDay[]
    checks: CheckRun[]
    outages: OutageEvent[]
}

export function buildHealth(
    serviceId: string,
    range: HealthRange,
    config: HealthConfig,
    now: number = Date.now()
): HealthView {
    const shape = HEALTH_SHAPE[range]
    const random = rng(`${serviceId}:health-profile`)
    const base = between(random, 60, 180)
    const latency = series(`${serviceId}:latency:${range}`, shape.points, {
        base,
        swing: base * 0.25,
        jitter: base * 0.15,
        min: 12,
    })
    // A couple of slow moments, so the chart has something to read.
    const spikeRandom = rng(`${serviceId}:spikes:${range}`)
    for (let index = 0; index < 2; index += 1) {
        const at = int(spikeRandom, 4, shape.points - 2)
        latency[at] = base * between(spikeRandom, 3, 5)
    }

    const uptimeDays = buildUptimeDays(serviceId, 90, now)

    const outages: OutageEvent[] = []
    for (const day of uptimeDays) {
        if (day.failed < 12) continue
        const r = rng(`${serviceId}:outage:${day.date}`)
        const start = Date.parse(`${day.date}T00:00:00Z`) + int(r, 1, 20) * 3_600_000
        if (start > now) continue
        const minutes = day.failed * 5
        outages.push({
            id: `${day.date}-down`,
            at: new Date(start).toISOString(),
            kind: 'down',
            title: 'Health check started failing',
            detail: `${String(day.failed)} checks in a row failed (about ${String(minutes)} minutes).`,
        })
        const end = start + minutes * 60_000
        if (end < now) {
            outages.push({
                id: `${day.date}-up`,
                at: new Date(end).toISOString(),
                kind: 'recovered',
                title: 'Health check recovered',
                detail: `The service answered again after about ${String(minutes)} minutes.`,
            })
        }
    }
    outages.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))

    const interval = Math.max(10, config.intervalSeconds) * 1000
    const rows: CheckRun[] = []
    const failingEvery = 17 + (hash(serviceId) % 11)
    for (let index = 0; index < 40; index += 1) {
        const failing = index % failingEvery === failingEvery - 1
        rows.push(probe(serviceId, `row-${String(index)}`, config, now - (index + 1) * interval, failing, false))
    }
    const manual = checkRunsStore.get()[serviceId] ?? []
    const checks = [...manual, ...rows].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 60)

    return {
        rangeLabel: shape.label,
        times: timeline(shape.points, shape.stepMs, now),
        latency,
        uptimeDays,
        checks,
        outages: outages.slice(0, 12),
    }
}

// ─── Status page ────────────────────────────────────────────────────────────

export type StatusAccent = 'live' | 'ink' | 'idle'

export const ACCENT_CHOICES: readonly { value: StatusAccent; label: string }[] = [
    { value: 'live', label: 'Container green' },
    { value: 'ink', label: 'Ink' },
    { value: 'idle', label: 'Tarp grey' },
]

export interface StatusPageService {
    serviceId: string
    projectId: string
    serviceName: string
    projectName: string
    displayName: string
    group: string
}

export interface StatusPageConfig {
    enabled: boolean
    slug: string
    title: string
    logoText: string
    accent: StatusAccent
    showUptime: boolean
    customDomain: string
    services: StatusPageService[]
}

export const statusPageStore = createStore<StatusPageConfig>(() => ({
    enabled: false,
    slug: 'status',
    title: 'Service status',
    logoText: '',
    accent: 'live',
    showUptime: true,
    customDomain: '',
    services: [],
}))

export function saveStatusPage(config: StatusPageConfig): void {
    statusPageStore.set(config)
}

export const statusPostsStore = createStore<StatusPost[]>(() => {
    const now = Date.now()
    const at = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString()
    const base = { incidentId: 'status-seed-1', title: 'Slower responses on the API' }
    return [
        {
            ...base,
            id: 'status-seed-1c',
            status: 'resolved',
            message: 'Response times are back to normal. We will keep watching through the day.',
            serviceIds: [],
            at: at(70),
        },
        {
            ...base,
            id: 'status-seed-1b',
            status: 'monitoring',
            message: 'A cache was undersized after the last release. We resized it and are watching.',
            serviceIds: [],
            at: at(71.5),
        },
        {
            ...base,
            id: 'status-seed-1a',
            status: 'investigating',
            message: 'Some requests take several seconds. We are looking into it.',
            serviceIds: [],
            at: at(73),
        },
    ]
})

export function postStatusUpdate(input: {
    incidentId: string | null
    title: string
    status: StatusPost['status']
    message: string
    serviceIds: readonly string[]
}): StatusPost {
    const post: StatusPost = {
        id: nextId('status-post'),
        incidentId: input.incidentId ?? nextId('status-incident'),
        title: input.title,
        status: input.status,
        message: input.message,
        serviceIds: input.serviceIds,
        at: new Date().toISOString(),
    }
    statusPostsStore.update((all) => [post, ...all])
    return post
}

export function deleteStatusIncident(incidentId: string): void {
    statusPostsStore.update((all) => all.filter((post) => post.incidentId !== incidentId))
}

/** What the sample probes say about a service, before any announcement. */
export function sampleServiceStatus(serviceId: string): ComponentStatus {
    return hash(serviceId) % 23 === 0 ? 'degraded' : 'operational'
}
