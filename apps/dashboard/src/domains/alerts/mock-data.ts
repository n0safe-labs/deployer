/**
 * Sample data for the screens whose backend does not exist yet: alert rules, silences, alert
 * history and the public status page.
 *
 * Deterministic: the same service id gives the same history on every visit. The mutable parts
 * live in small stores (see `@/mocks/store`), so a created rule or a posted update shows up in
 * the lists until the page is reloaded.
 */

import { between, hash, int, pick, rng, series } from '@/mocks/random'
import { createStore, nextId } from '@/mocks/store'

import {
    RULE_PRESETS,
    metricSpec,
    type AlertMetric,
    type AlertOperator,
    type AlertScope,
    type AlertSeverity,
    type ComponentStatus,
    type StatusPost,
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
