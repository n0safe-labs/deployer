import { createStore } from '@/mocks/store'
import { hash, hexId, int, pick, rng, series, timeline } from '@/mocks/random'

export type MetricsRange = '1h' | '6h' | '24h' | '7d'

export const METRIC_RANGES: readonly { value: MetricsRange; label: string }[] = [
    { value: '1h', label: '1 hour' },
    { value: '6h', label: '6 hours' },
    { value: '24h', label: '24 hours' },
    { value: '7d', label: '7 days' },
]

const RANGE_SHAPE: Record<MetricsRange, { points: number; stepMs: number; label: string }> = {
    '1h': { points: 60, stepMs: 60_000, label: 'last hour' },
    '6h': { points: 72, stepMs: 5 * 60_000, label: 'last 6 hours' },
    '24h': { points: 96, stepMs: 15 * 60_000, label: 'last 24 hours' },
    '7d': { points: 84, stepMs: 2 * 3_600_000, label: 'last 7 days' },
}

export interface ReplicaRow {
    id: string
    name: string
    node: string
    state: 'running' | 'starting'
    cpu: number
    memoryMiB: number
    restarts: number
    startedAt: string
}

export interface ServiceMetrics {
    rangeLabel: string
    times: string[]
    cpu: number[]
    memory: number[]
    memoryLimitMiB: number
    networkIn: number[]
    networkOut: number[]
    requests: number[]
    latencyP95: number[]
    replicas: ReplicaRow[]
}

interface ReplicaOverride {
    serviceId: string
    replicaId: string
    at: number
}

export const replicaOverridesStore = createStore<ReplicaOverride[]>(() => [])

export function markReplicaRestarted(serviceId: string, replicaId: string): void {
    replicaOverridesStore.update((all) => [
        ...all.filter((o) => !(o.serviceId === serviceId && o.replicaId === replicaId)),
        { serviceId, replicaId, at: Date.now() },
    ])
}

const NODES = ['yard-01', 'yard-02', 'yard-03'] as const

export function buildMetrics(
    serviceId: string,
    range: MetricsRange,
    overrides: readonly ReplicaOverride[],
    now: number = Date.now()
): ServiceMetrics {
    const shape = RANGE_SHAPE[range]
    const seed = (name: string) => `${serviceId}:${name}:${range}`
    const random = rng(`${serviceId}:profile`)
    const load = 0.6 + random() * 0.9
    const memoryLimitMiB = pick(random, [512, 512, 1024] as const)
    const n = shape.points

    const cpu = series(seed('cpu'), n, { base: 22 * load, swing: 9 * load, jitter: 4, max: 100 })
    const memory = series(seed('mem'), n, {
        base: memoryLimitMiB * 0.5,
        swing: memoryLimitMiB * 0.06,
        jitter: memoryLimitMiB * 0.02,
        max: memoryLimitMiB,
    })
    const networkIn = series(seed('in'), n, { base: 140 * load, swing: 60, jitter: 25 })
    const networkOut = series(seed('out'), n, { base: 420 * load, swing: 150, jitter: 60 })
    const requests = series(seed('rps'), n, { base: 38 * load, swing: 16, jitter: 6 })
    const latencyP95 = series(seed('p95'), n, { base: 120 / load, swing: 30, jitter: 14, min: 8 })

    const count = 2 + (hash(serviceId) % 2)
    const replicas: ReplicaRow[] = []
    for (let index = 0; index < count; index += 1) {
        const r = rng(`${serviceId}:replica:${String(index)}`)
        const id = hexId(`${serviceId}:replica-id:${String(index)}`, 12)
        const override = overrides.find((o) => o.serviceId === serviceId && o.replicaId === id)
        const baseStart = now - int(r, 2, 190) * 3_600_000
        const startedMs = override ? override.at : baseStart
        replicas.push({
            id,
            name: `${id.slice(0, 8)}`,
            node: NODES[index % NODES.length] ?? 'yard-01',
            state: override && now - override.at < 20_000 ? 'starting' : 'running',
            cpu: Math.round((cpu[n - 1 - index] ?? 20) * 10) / 10,
            memoryMiB: Math.round(memory[n - 1 - index] ?? 200),
            restarts: int(r, 0, 2) + (override ? 1 : 0),
            startedAt: new Date(startedMs).toISOString(),
        })
    }

    return {
        rangeLabel: shape.label,
        times: timeline(n, shape.stepMs, now),
        cpu,
        memory,
        memoryLimitMiB,
        networkIn,
        networkOut,
        requests,
        latencyP95,
        replicas,
    }
}

export function stats(values: readonly number[]): { latest: number; average: number; peak: number } {
    if (values.length === 0) return { latest: 0, average: 0, peak: 0 }
    const sum = values.reduce((a, b) => a + b, 0)
    return {
        latest: values[values.length - 1] ?? 0,
        average: sum / values.length,
        peak: Math.max(...values),
    }
}
