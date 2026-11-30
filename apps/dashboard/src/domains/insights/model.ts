import { between, hash, hexId, int, pick, rng, series, timeline } from '@/mocks/random'

import type {
    FleetNode,
    FleetTask,
    ReleaseDetail,
    ReleaseInsights,
} from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * Pure models for the Board, the release page and the Fleet screens: what is derived from real
 * data, and the sample data for what no procedure returns yet. No React here, so it has a spec.
 */

// ─── Capacity gauges ────────────────────────────────────────────────────────

/** A capacity bar is `fault` above 90 % and `live` otherwise: orange stays for work in flight. */
export function gaugeTone(percent: number): Tone {
    return percent > 90 ? 'fault' : 'live'
}

/** Fraction (0 to 1) to a whole percent; null stays null (no sample is not 0 %). */
export function percentOf(fraction: number | null): number | null {
    return fraction === null ? null : Math.round(Math.min(1, Math.max(0, fraction)) * 100)
}

// ─── Resource history (sample) ──────────────────────────────────────────────

export interface ResourceHistory {
    times: string[]
    cpu: number[]
    memory: number[]
}

export const HISTORY_POINTS = 30
export const HISTORY_STEP_MS = 2 * 60_000

/**
 * The last hour of CPU and memory for a scope (the fleet, one node), as percent. Sample data:
 * it hovers around the live reading when there is one, so it does not contradict the gauges.
 */
export function resourceHistory(
    seed: string,
    anchor: { cpu: number | null; memory: number | null },
    now: number = Date.now()
): ResourceHistory {
    const cpuBase = anchor.cpu ?? 32
    const memoryBase = anchor.memory ?? 52
    return {
        times: timeline(HISTORY_POINTS, HISTORY_STEP_MS, now),
        cpu: series(`${seed}:cpu`, HISTORY_POINTS, {
            base: cpuBase,
            swing: Math.max(3, cpuBase * 0.25),
            jitter: 2.5,
            min: 1,
            max: 99,
        }),
        memory: series(`${seed}:memory`, HISTORY_POINTS, {
            base: memoryBase,
            swing: Math.max(2, memoryBase * 0.08),
            jitter: 1.2,
            min: 1,
            max: 99,
        }),
    }
}

/** The mean of the readings that exist; null when none does. */
export function meanPercent(fractions: readonly (number | null)[]): number | null {
    const known = fractions.filter((value): value is number => value !== null)
    if (known.length === 0) return null
    const mean = known.reduce((sum, value) => sum + value, 0) / known.length
    return Math.round(mean * 100 * 10) / 10
}

/** Disk use of a node, percent. No procedure reports it yet: stable sample per node. */
export function sampleDiskPercent(nodeId: string): number {
    return 36 + (hash(`disk:${nodeId}`) % 52)
}

// ─── Release activity (real) ────────────────────────────────────────────────

export interface ActivityDay {
    /** UTC day, `2026-11-25`. */
    day: string
    total: number
    succeeded: number
    failed: number
    /** Started but with no finished outcome to count (success rate unknown). */
    open: number
}

/**
 * The last `days` UTC days ending today, filled from the insights series. A day the series does
 * not mention had no releases. Success and failure are derived from the day's success rate:
 * `releases` counts everything started, `successRate` only what finished.
 */
export function activityDays(
    points: ReleaseInsights['series'],
    days = 14,
    now: number = Date.now()
): ActivityDay[] {
    const byDay = new Map<string, ReleaseInsights['series'][number]>()
    for (const point of points) byDay.set(point.at.slice(0, 10), point)
    const out: ActivityDay[] = []
    for (let offset = days - 1; offset >= 0; offset -= 1) {
        const day = new Date(now - offset * 86_400_000).toISOString().slice(0, 10)
        const point = byDay.get(day)
        const total = point?.releases ?? 0
        if (point === undefined || total === 0) {
            out.push({ day, total: 0, succeeded: 0, failed: 0, open: 0 })
            continue
        }
        if (point.successRate === null) {
            out.push({ day, total, succeeded: 0, failed: 0, open: total })
            continue
        }
        const succeeded = Math.min(total, Math.round((total * point.successRate) / 100))
        out.push({ day, total, succeeded, failed: total - succeeded, open: 0 })
    }
    return out
}

/** "14 days: 22 releases, 19 live, 3 failed. Busiest day …": the text twin of the strip. */
export function activitySummary(days: readonly ActivityDay[]): string {
    const total = days.reduce((sum, day) => sum + day.total, 0)
    const succeeded = days.reduce((sum, day) => sum + day.succeeded, 0)
    const failed = days.reduce((sum, day) => sum + day.failed, 0)
    if (total === 0) return `No releases in the last ${String(days.length)} days.`
    const busiest = days.reduce((best, day) => (day.total > best.total ? day : best), days[0] as ActivityDay)
    return `Last ${String(days.length)} days: ${String(total)} ${total === 1 ? 'release' : 'releases'}, ${String(succeeded)} live, ${String(failed)} failed. Busiest day ${busiest.day} with ${String(busiest.total)}.`
}

// ─── Release pipeline (derived, with sample stage durations) ────────────────

export type StageState = 'done' | 'running' | 'failed' | 'cancelled' | 'waiting'

export interface PipelineStage {
    id: 'queued' | 'cloning' | 'building' | 'pushing' | 'deploying' | 'health' | 'live'
    label: string
    state: StageState
    durationMs: number | null
    /** True when the duration is not a measurement (the runtime reports the build as one phase). */
    estimated: boolean
}

const BUILD_PARTS = [
    { id: 'cloning', label: 'Cloning' },
    { id: 'building', label: 'Building' },
    { id: 'pushing', label: 'Pushing image' },
] as const

function phaseOf(release: ReleaseDetail, id: ReleaseDetail['phases'][number]['id']) {
    return release.phases.find((phase) => phase.id === id)
}

/**
 * The seven stages of a release. The runtime reports four phases (queued, build, deploy,
 * outcome); the build is split into cloning, building and pushing the image with sample
 * proportions, and the health check takes its state from the last probe. Everything the runtime
 * did measure (queue time, deploy time, the build's total) is kept as measured.
 */
export function buildPipeline(release: ReleaseDetail, now: number = Date.now()): PipelineStage[] {
    const random = rng(`pipeline:${release.id}`)
    const queued = phaseOf(release, 'queued')
    const build = phaseOf(release, 'build')
    const deploy = phaseOf(release, 'deploy')
    const outcome = phaseOf(release, 'outcome')

    const sampleParts = [between(random, 3_000, 9_000), between(random, 30_000, 110_000), between(random, 8_000, 24_000)]
    const sampleTotal = sampleParts.reduce((sum, part) => sum + part, 0)

    // Time spent in the build so far, to place a running or failed build inside its three parts.
    const buildElapsed =
        build?.durationMs ??
        (build?.startedAt != null ? Math.max(0, now - new Date(build.startedAt).getTime()) : 0)
    const buildMs = build?.durationMs ?? null

    let active = 0
    if (build?.state === 'done') active = BUILD_PARTS.length
    else if (build?.state === 'running' || build?.state === 'failed' || build?.state === 'cancelled') {
        let spent = 0
        active = BUILD_PARTS.length - 1
        for (let index = 0; index < sampleParts.length; index += 1) {
            spent += sampleParts[index] as number
            if (buildElapsed <= spent) {
                active = index
                break
            }
        }
    }

    const stages: PipelineStage[] = []
    stages.push({
        id: 'queued',
        label: 'Queued',
        state: queued?.state ?? 'waiting',
        durationMs: queued?.durationMs ?? null,
        estimated: false,
    })

    BUILD_PARTS.forEach((part, index) => {
        let state: StageState = 'waiting'
        if (build?.state === 'done') state = 'done'
        else if (build?.state === 'running' || build?.state === 'failed' || build?.state === 'cancelled') {
            if (index < active) state = 'done'
            else if (index === active) state = build.state === 'running' ? 'running' : build.state
        }
        const share = (sampleParts[index] as number) / sampleTotal
        const durationMs =
            state === 'waiting'
                ? null
                : buildMs !== null && state === 'done'
                  ? Math.round(buildMs * share)
                  : state === 'done'
                    ? Math.round(sampleParts[index] as number)
                    : null
        stages.push({ id: part.id, label: part.label, state, durationMs, estimated: durationMs !== null })
    })

    stages.push({
        id: 'deploying',
        label: 'Deploying',
        state: deploy?.state ?? 'waiting',
        durationMs: deploy?.durationMs ?? null,
        estimated: false,
    })

    const deployed = deploy?.state === 'done'
    let health: StageState = 'waiting'
    if (deployed) {
        if (release.verification !== null && !release.verification.ok) health = 'failed'
        else if (outcome?.state === 'failed') health = 'failed'
        else if (outcome?.state === 'cancelled') health = 'cancelled'
        else if (outcome?.state === 'done' || release.verification?.ok === true) health = 'done'
        else health = release.inFlight ? 'running' : 'waiting'
    }
    stages.push({
        id: 'health',
        label: 'Health check',
        state: health,
        durationMs: health === 'done' ? int(random, 900, 4_200) : null,
        estimated: health === 'done',
    })

    stages.push({
        id: 'live',
        label: 'Live',
        state: outcome?.state === 'done' ? 'done' : 'waiting',
        durationMs: null,
        estimated: false,
    })
    return stages
}

// ─── Comparison with the previous release (sample diff) ─────────────────────

export interface EnvChange {
    key: string
    change: 'added' | 'changed' | 'removed'
}

const ENV_KEYS = [
    'LOG_LEVEL',
    'API_TIMEOUT_MS',
    'CACHE_TTL_SECONDS',
    'FEATURE_NEW_CHECKOUT',
    'SENTRY_SAMPLE_RATE',
    'MAX_UPLOAD_MB',
    'WORKER_CONCURRENCY',
] as const

/** A stable sample of environment changes between two releases. */
export function sampleEnvChanges(currentId: string, previousId: string): EnvChange[] {
    const random = rng(`env:${currentId}:${previousId}`)
    const count = int(random, 1, 4)
    const keys = [...ENV_KEYS]
    const out: EnvChange[] = []
    for (let index = 0; index < count && keys.length > 0; index += 1) {
        const key = pick(random, keys)
        keys.splice(keys.indexOf(key), 1)
        out.push({ key, change: pick(random, ['added', 'changed', 'changed', 'removed'] as const) })
    }
    return out
}

/** The same image repository with the previous release's tag: a sample, the runtime keeps no history of it. */
export function samplePreviousImage(image: string | null, previousId: string): string | null {
    if (image === null) return null
    const colon = image.lastIndexOf(':')
    const base = colon > image.lastIndexOf('/') ? image.slice(0, colon) : image
    return `${base}:${hexId(previousId, 7)}`
}

// ─── Placement (real) ───────────────────────────────────────────────────────

export interface PlacementRow {
    service: string
    images: string[]
    tasks: number
    running: number
    failing: number
}

/** The node's tasks grouped by service: where each service has replicas. */
export function placementRows(tasks: readonly FleetTask[]): PlacementRow[] {
    const byService = new Map<string, PlacementRow>()
    for (const task of tasks) {
        const row = byService.get(task.serviceName) ?? {
            service: task.serviceName,
            images: [],
            tasks: 0,
            running: 0,
            failing: 0,
        }
        row.tasks += 1
        if (task.state === 'running') row.running += 1
        if (task.error !== null || task.state === 'failed' || task.state === 'rejected') row.failing += 1
        if (!row.images.includes(task.image)) row.images.push(task.image)
        byService.set(task.serviceName, row)
    }
    return [...byService.values()].sort((a, b) => a.service.localeCompare(b.service))
}

/** Nodes that can be measured: registered ones report usage. */
export function nodeUsage(node: FleetNode): { cpu: number | null; memory: number | null; disk: number } {
    return { cpu: percentOf(node.cpuUsage), memory: percentOf(node.memoryUsage), disk: sampleDiskPercent(node.id) }
}
