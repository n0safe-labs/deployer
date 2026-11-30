/**
 * Sample data for the Build, Runtime and History tabs.
 *
 * No backend procedure exists yet for a service's build settings, scaling, revisions, drift or
 * deploy hook. Everything here is deterministic per service id (same numbers on every visit) and
 * lives in memory stores so the screens work end to end until a reload.
 */

import { between, hexId, int, pick, rng } from '@/mocks/random'
import { createStore } from '@/mocks/store'

import {
    normalizeBuilder,
    summarizeChange,
    toManifest,
    type BuildConfig,
    type ClusterNode,
    type Revision,
    type RuntimeConfig,
    type ServiceConfig,
    type ServiceIdentity,
} from './model'

const HOUR = 3_600_000
const DAY = 24 * HOUR

// ── seed ─────────────────────────────────────────────────────────────────────

export function seedConfig(serviceId: string, identity: ServiceIdentity): ServiceConfig {
    const random = rng(`config:${serviceId}`)
    const isWorker = identity.type === 'worker'
    const builder = normalizeBuilder(identity.builderId)
    const build: BuildConfig = {
        builder,
        rootDirectory: '',
        dockerfilePath: builder === 'compose' ? 'docker-compose.yml' : 'Dockerfile',
        installCommand: builder === 'nixpacks' || builder === 'railpack' || builder === 'static' ? 'npm ci' : '',
        buildCommand: builder === 'nixpacks' || builder === 'railpack' || builder === 'static' || builder === 'buildpacks' ? 'npm run build' : '',
        outputDirectory: builder === 'static' ? 'dist' : '',
        buildArgs: [
            { id: 'arg-node', key: 'NODE_ENV', value: 'production', secret: false },
            { id: 'arg-npm', key: 'NPM_TOKEN', value: hexId(`${serviceId}:npm`, 24), secret: true },
        ],
        cache: true,
        watchPaths: ['src/**', 'package.json'],
        autoDeploy: true,
        timeoutMinutes: 20,
        buildCpu: 2,
        buildMemoryMiB: 4096,
    }
    const memoryLimitMiB = pick(random, [512, 1024, 2048])
    const runtime: RuntimeConfig = {
        replicas: int(random, 2, 3),
        autoscale: { enabled: false, min: 2, max: 6, targetCpu: 70, scaleDownDelayMin: 5 },
        cpuLimit: pick(random, [0.5, 1, 2]),
        cpuReservation: 0.25,
        memoryLimitMiB,
        memoryReservationMiB: memoryLimitMiB / 2,
        restartPolicy: 'on-failure',
        maxRetries: 5,
        startCommand: '',
        gracefulShutdownSeconds: 30,
        update: { strategy: 'rolling', maxSurge: 1, maxUnavailable: 0, rollbackOnFailedHealth: true },
        constraints: isWorker ? [] : [{ id: 'c-role', key: 'role', op: 'equals', value: 'worker' }],
        volumes: isWorker
            ? []
            : [{ id: 'vol-uploads', mountPath: '/var/lib/uploads', sizeGiB: 10, node: null }],
    }
    return { build, runtime }
}

export const CLUSTER_NODES: readonly ClusterNode[] = [
    { name: 'edge-1', labels: { role: 'edge', zone: 'eu-west', disk: 'ssd' } },
    { name: 'worker-1', labels: { role: 'worker', zone: 'eu-west', disk: 'ssd' } },
    { name: 'worker-2', labels: { role: 'worker', zone: 'eu-west', disk: 'hdd' } },
    { name: 'worker-3', labels: { role: 'worker', zone: 'us-east', disk: 'ssd' } },
]

// ── stores ───────────────────────────────────────────────────────────────────

export const configStore = createStore<Record<string, ServiceConfig>>(() => ({}))
export const revisionStore = createStore<Record<string, Revision[]>>(() => ({}))

const AUTHORS = ['Ana Ruiz', 'Jonas Weber', 'Priya Nair', 'deploy-bot']

/** Revisions are the same config walked forward from an older state, newest first. */
function seedRevisions(serviceId: string, identity: ServiceIdentity, final: ServiceConfig): Revision[] {
    const initial: ServiceConfig = {
        build: { ...final.build, timeoutMinutes: 10, watchPaths: [], cache: false },
        runtime: {
            ...final.runtime,
            replicas: 1,
            memoryLimitMiB: 256,
            memoryReservationMiB: 128,
            restartPolicy: 'always',
            gracefulShutdownSeconds: 10,
        },
    }
    const step1: ServiceConfig = {
        ...initial,
        runtime: {
            ...initial.runtime,
            replicas: final.runtime.replicas,
            memoryLimitMiB: final.runtime.memoryLimitMiB,
            memoryReservationMiB: final.runtime.memoryReservationMiB,
        },
    }
    const step2: ServiceConfig = {
        ...step1,
        build: {
            ...step1.build,
            timeoutMinutes: final.build.timeoutMinutes,
            watchPaths: final.build.watchPaths,
            cache: true,
        },
    }
    const step3: ServiceConfig = {
        ...step2,
        runtime: { ...step2.runtime, restartPolicy: final.runtime.restartPolicy },
    }
    const chain = [initial, step1, step2, step3, final]
    const ages = [34 * DAY, 19 * DAY, 9 * DAY, 3 * DAY, 20 * HOUR]
    const now = Date.now()
    const out: Revision[] = chain.map((config, index) => {
        const previous = chain[index - 1]
        return {
            id: `rev-${hexId(`${serviceId}:rev:${String(index)}`, 7)}`,
            at: new Date(now - (ages[index] ?? 0)).toISOString(),
            author: index === 0 ? 'Service created' : (AUTHORS[(index + serviceId.length) % AUTHORS.length] ?? 'You'),
            summary: previous ? summarizeChange(previous, config) : 'Initial configuration',
            manifest: toManifest(identity, config),
            config,
        }
    })
    return out.reverse()
}

export function ensureService(serviceId: string, identity: ServiceIdentity): void {
    if (configStore.get()[serviceId] !== undefined) return
    const config = seedConfig(serviceId, identity)
    configStore.update((all) => ({ ...all, [serviceId]: config }))
    revisionStore.update((all) => ({ ...all, [serviceId]: seedRevisions(serviceId, identity, config) }))
    driftStore.update((all) => ({ ...all, [serviceId]: seedDrift(serviceId, config) }))
    hookStore.update((all) => ({ ...all, [serviceId]: seedHook(serviceId) }))
    cacheStore.update((all) => ({ ...all, [serviceId]: seedCache(serviceId) }))
}

export function readConfig(serviceId: string, identity: ServiceIdentity): ServiceConfig {
    ensureService(serviceId, identity)
    return configStore.get()[serviceId] as ServiceConfig
}

export function readRevisions(serviceId: string, identity: ServiceIdentity): Revision[] {
    ensureService(serviceId, identity)
    return revisionStore.get()[serviceId] ?? []
}

function addRevision(serviceId: string, revision: Omit<Revision, 'id' | 'at' | 'author'>): Revision {
    const created: Revision = {
        ...revision,
        id: `rev-${hexId(`${serviceId}:${String(Date.now())}:${revision.summary}`, 7)}`,
        at: new Date().toISOString(),
        author: 'You',
    }
    revisionStore.update((all) => ({ ...all, [serviceId]: [created, ...(all[serviceId] ?? [])] }))
    return created
}

/** Save a config as the new declared state and record a revision. Returns null when nothing changed. */
export function commitConfig(
    serviceId: string,
    identity: ServiceIdentity,
    next: ServiceConfig
): Revision | null {
    const current = readConfig(serviceId, identity)
    const summary = summarizeChange(current, next)
    if (JSON.stringify(current) === JSON.stringify(next)) return null
    configStore.update((all) => ({ ...all, [serviceId]: next }))
    return addRevision(serviceId, { summary, manifest: toManifest(identity, next), config: next })
}

export function restoreRevision(serviceId: string, identity: ServiceIdentity, revisionId: string): Revision {
    const source = readRevisions(serviceId, identity).find((revision) => revision.id === revisionId)
    if (!source) throw new Error('This revision no longer exists. Reload the page and pick another.')
    configStore.update((all) => ({ ...all, [serviceId]: source.config }))
    return addRevision(serviceId, {
        summary: `Restored ${source.id}`,
        manifest: source.manifest,
        config: source.config,
    })
}

export function applyManifest(serviceId: string, identity: ServiceIdentity, text: string): Revision {
    const config = readConfig(serviceId, identity)
    return addRevision(serviceId, {
        summary: 'Applied an edited manifest',
        manifest: text.endsWith('\n') ? text : `${text}\n`,
        config,
    })
}

// ── drift ────────────────────────────────────────────────────────────────────

export interface DriftItem {
    id: string
    setting: string
    declared: string
    running: string
    detectedAt: string
    note: string
}

export const driftStore = createStore<Record<string, DriftItem[]>>(() => ({}))

function seedDrift(serviceId: string, config: ServiceConfig): DriftItem[] {
    const now = Date.now()
    const items: DriftItem[] = []
    if (!config.runtime.autoscale.enabled) {
        items.push({
            id: 'drift-replicas',
            setting: 'Replicas',
            declared: String(config.runtime.replicas),
            running: String(config.runtime.replicas + 1),
            detectedAt: new Date(now - 5 * HOUR).toISOString(),
            note: 'Scaled by hand on the node, outside Deployer.',
        })
    }
    items.push({
        id: 'drift-shutdown',
        setting: 'Shutdown delay',
        declared: `${String(config.runtime.gracefulShutdownSeconds)} s`,
        running: '10 s',
        detectedAt: new Date(now - 2 * DAY).toISOString(),
        note: 'The running container still uses the image default.',
    })
    if (config.runtime.memoryLimitMiB !== null && between(rng(serviceId), 0, 1) > 0.3) {
        items.push({
            id: 'drift-memory',
            setting: 'Memory limit',
            declared: `${String(config.runtime.memoryLimitMiB)} MiB`,
            running: `${String(config.runtime.memoryLimitMiB * 2)} MiB`,
            detectedAt: new Date(now - 26 * HOUR).toISOString(),
            note: 'Raised on the node to stop out-of-memory restarts.',
        })
    }
    return items
}

export function readDrift(serviceId: string, identity: ServiceIdentity): DriftItem[] {
    ensureService(serviceId, identity)
    return driftStore.get()[serviceId] ?? []
}

export function reconcileDrift(serviceId: string, ids: readonly string[]): number {
    const before = driftStore.get()[serviceId] ?? []
    const next = before.filter((item) => !ids.includes(item.id))
    driftStore.update((all) => ({ ...all, [serviceId]: next }))
    return before.length - next.length
}

// ── deploy hook ──────────────────────────────────────────────────────────────

export interface DeployHook {
    /** Null once revoked: there is nothing to call. */
    token: string | null
    createdAt: string
    rotatedAt: string | null
    lastTriggeredAt: string | null
}

export const hookStore = createStore<Record<string, DeployHook>>(() => ({}))

function seedHook(serviceId: string): DeployHook {
    const now = Date.now()
    return {
        token: `dph_${hexId(`${serviceId}:hook`, 32)}`,
        createdAt: new Date(now - 30 * DAY).toISOString(),
        rotatedAt: null,
        lastTriggeredAt: new Date(now - 3 * HOUR).toISOString(),
    }
}

export function readHook(serviceId: string, identity: ServiceIdentity): DeployHook {
    ensureService(serviceId, identity)
    return hookStore.get()[serviceId] as DeployHook
}

function writeHook(serviceId: string, next: DeployHook): void {
    hookStore.update((all) => ({ ...all, [serviceId]: next }))
}

export function rotateHook(serviceId: string, identity: ServiceIdentity): DeployHook {
    const current = readHook(serviceId, identity)
    const now = new Date().toISOString()
    const next: DeployHook = {
        token: `dph_${hexId(`${serviceId}:${now}`, 32)}`,
        createdAt: current.token === null ? now : current.createdAt,
        rotatedAt: now,
        lastTriggeredAt: current.lastTriggeredAt,
    }
    writeHook(serviceId, next)
    return next
}

export function revokeHook(serviceId: string, identity: ServiceIdentity): void {
    const current = readHook(serviceId, identity)
    writeHook(serviceId, { ...current, token: null })
}

// ── build cache and history ──────────────────────────────────────────────────

export interface BuildCache {
    sizeMiB: number
    lastUsedAt: string | null
}

export const cacheStore = createStore<Record<string, BuildCache>>(() => ({}))

function seedCache(serviceId: string): BuildCache {
    const random = rng(`cache:${serviceId}`)
    return {
        sizeMiB: int(random, 180, 1400),
        lastUsedAt: new Date(Date.now() - int(random, 1, 20) * HOUR).toISOString(),
    }
}

export function readCache(serviceId: string, identity: ServiceIdentity): BuildCache {
    ensureService(serviceId, identity)
    return cacheStore.get()[serviceId] as BuildCache
}

export function clearCache(serviceId: string): void {
    cacheStore.update((all) => ({ ...all, [serviceId]: { sizeMiB: 0, lastUsedAt: null } }))
}

export type BuildStatus = 'succeeded' | 'failed' | 'canceled'

export interface BuildRun {
    id: string
    commit: string
    message: string
    branch: string
    status: BuildStatus
    durationMs: number
    cacheHit: boolean
    startedAt: string
}

const MESSAGES = [
    'Fix retry on 502 from the payment provider',
    'Bump dependencies',
    'Add health endpoint',
    'Refactor session middleware',
    'Handle empty cart on checkout',
    'Tune connection pool size',
    'Update README',
    'Move config loading to startup',
    'Cache catalogue lookups',
    'Fix flaky webhook test',
    'Remove unused feature flag',
    'Add request id to logs',
]

/** Newest first. Cache hits build faster; a failed build stops early. */
export function seedBuildRuns(serviceId: string, branch: string | null, count = 14): BuildRun[] {
    const random = rng(`builds:${serviceId}`)
    const now = Date.now()
    const runs: BuildRun[] = []
    let at = now - 40 * 60_000
    for (let index = 0; index < count; index += 1) {
        const cacheHit = random() > 0.35
        const roll = random()
        const status: BuildStatus = roll < 0.12 ? 'failed' : roll < 0.17 ? 'canceled' : 'succeeded'
        const full = cacheHit ? between(random, 38_000, 75_000) : between(random, 120_000, 210_000)
        runs.push({
            id: `build-${hexId(`${serviceId}:b:${String(index)}`, 8)}`,
            commit: hexId(`${serviceId}:c:${String(index)}`, 7),
            message: MESSAGES[(index * 5 + serviceId.length) % MESSAGES.length] ?? 'Update',
            branch: branch ?? 'main',
            status,
            durationMs: Math.round(status === 'succeeded' ? full : full * between(random, 0.3, 0.7)),
            cacheHit,
            startedAt: new Date(at).toISOString(),
        })
        at -= int(random, 3, 30) * HOUR
    }
    return runs
}
