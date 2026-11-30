import { hexId, int, rng, series, timeline } from '@/mocks/random'
import { createStore, nextId } from '@/mocks/store'

/**
 * Preview data for managed databases. There is no `databases` procedure in the bff yet, so the
 * screens read from these in-memory stores through `./hooks.ts`. When the procedures exist,
 * only that file changes: the row shapes below are what the screens render.
 */

export type DatabaseEngine = 'postgres' | 'mysql' | 'redis' | 'mongodb'

export type DatabaseStatus =
    | 'running'
    | 'stopped'
    | 'starting'
    | 'backing_up'
    | 'restoring'

export const KIB = 1024
export const MIB = 1024 * KIB
export const GIB = 1024 * MIB

export const ENGINES: Record<
    DatabaseEngine,
    {
        label: string
        versions: readonly string[]
        port: number
        user: string
        database: string
        maxConnections: number
        blurb: string
    }
> = {
    postgres: {
        label: 'Postgres',
        versions: ['17', '16', '15', '14'],
        port: 5432,
        user: 'app',
        database: 'app',
        maxConnections: 100,
        blurb: 'Relational, the safe default.',
    },
    mysql: {
        label: 'MySQL',
        versions: ['8.4', '8.0'],
        port: 3306,
        user: 'app',
        database: 'app',
        maxConnections: 150,
        blurb: 'Relational, for apps built on it.',
    },
    redis: {
        label: 'Redis',
        versions: ['7.4', '7.2', '6.2'],
        port: 6379,
        user: 'default',
        database: '0',
        maxConnections: 10000,
        blurb: 'In-memory cache and queues.',
    },
    mongodb: {
        label: 'MongoDB',
        versions: ['8.0', '7.0', '6.0'],
        port: 27017,
        user: 'app',
        database: 'app',
        maxConnections: 500,
        blurb: 'Documents, schema on read.',
    },
}

export const ENGINE_ORDER: readonly DatabaseEngine[] = ['postgres', 'mysql', 'redis', 'mongodb']

export interface MockNode {
    id: string
    name: string
    region: string
    freeMemoryBytes: number
}

export const NODES: readonly MockNode[] = [
    { id: 'node-fra-01', name: 'fra-01', region: 'Frankfurt', freeMemoryBytes: 6.2 * GIB },
    { id: 'node-par-02', name: 'par-02', region: 'Paris', freeMemoryBytes: 3.4 * GIB },
    { id: 'node-ams-03', name: 'ams-03', region: 'Amsterdam', freeMemoryBytes: 11.8 * GIB },
]

export function nodeName(id: string): string {
    return NODES.find((node) => node.id === id)?.name ?? 'Unknown node'
}

export interface BackupSchedule {
    /** Five-field cron, UTC. */
    cron: string
    retentionDays: number
}

export interface DatabaseRow {
    id: string
    projectId: string
    name: string
    engine: DatabaseEngine
    version: string
    status: DatabaseStatus
    /** Provisioned disk. */
    storageBytes: number
    /** What the data takes. */
    usedBytes: number
    memoryBytes: number
    connections: number
    maxConnections: number
    nodeId: string
    createdAt: string
    host: string
    port: number
    user: string
    database: string
    password: string
    backupSchedule: BackupSchedule | null
}

export type BackupStatus = 'completed' | 'running' | 'failed'

export interface BackupRow {
    id: string
    databaseId: string
    status: BackupStatus
    trigger: 'manual' | 'scheduled'
    sizeBytes: number | null
    durationMs: number | null
    createdAt: string
    /** Epoch ms, only while the backup runs: progress is derived from it. */
    startedAt: number | null
}

/** How long a preview backup takes. */
export const BACKUP_MS = 3000

export const SCHEDULE_PRESETS = [
    { value: '0 * * * *', label: 'Every hour' },
    { value: '0 */6 * * *', label: 'Every 6 hours' },
    { value: '0 2 * * *', label: 'Daily at 02:00 UTC' },
    { value: '0 3 * * 0', label: 'Weekly, Sunday at 03:00 UTC' },
] as const

export const RETENTION_OPTIONS = [3, 7, 14, 30, 90] as const

export function describeCron(cron: string): string {
    return SCHEDULE_PRESETS.find((preset) => preset.value === cron)?.label ?? `Cron ${cron}`
}

export function isValidCron(cron: string): boolean {
    const fields = cron.trim().split(/\s+/)
    return fields.length === 5 && fields.every((field) => /^[\d*/,\-]+$/.test(field))
}

export function hostFor(name: string): string {
    return `${name}.db.internal`
}

// ── stores ───────────────────────────────────────────────────────────────────

export const databasesStore = createStore<DatabaseRow[]>(() => [])
export const backupsStore = createStore<BackupRow[]>(() => [])
const seeded = new Set<string>()

const DAY = 86_400_000

const SEEDS = [
    {
        name: 'main-postgres',
        engine: 'postgres',
        version: '16',
        status: 'running',
        storageGib: 20,
        used: 0.42,
        memoryMib: 1024,
        days: 96,
        node: 'node-fra-01',
        schedule: { cron: '0 2 * * *', retentionDays: 14 },
    },
    {
        name: 'sessions-cache',
        engine: 'redis',
        version: '7.4',
        status: 'running',
        storageGib: 2,
        used: 0.31,
        memoryMib: 256,
        days: 54,
        node: 'node-par-02',
        schedule: null,
    },
    {
        name: 'legacy-mysql',
        engine: 'mysql',
        version: '8.0',
        status: 'running',
        storageGib: 10,
        used: 0.67,
        memoryMib: 1024,
        days: 210,
        node: 'node-fra-01',
        schedule: { cron: '0 3 * * 0', retentionDays: 30 },
    },
    {
        name: 'analytics-mongo',
        engine: 'mongodb',
        version: '7.0',
        status: 'stopped',
        storageGib: 50,
        used: 0.18,
        memoryMib: 2048,
        days: 18,
        node: 'node-ams-03',
        schedule: { cron: '0 */6 * * *', retentionDays: 7 },
    },
] as const satisfies readonly {
    name: string
    engine: DatabaseEngine
    version: string
    status: DatabaseStatus
    storageGib: number
    used: number
    memoryMib: number
    days: number
    node: string
    schedule: BackupSchedule | null
}[]

function idleConnections(id: string, max: number): number {
    return int(rng(id), 2, Math.max(3, Math.round(max * 0.12)))
}

export function newPassword(seed: string): string {
    return hexId(seed, 24)
}

/** Adds this project's sample databases once. Called from a query function, never from render. */
export function ensureSeeded(projectId: string): void {
    if (seeded.has(projectId)) return
    seeded.add(projectId)
    const now = Date.now()
    const rows: DatabaseRow[] = []
    const backups: BackupRow[] = []

    for (const seed of SEEDS) {
        const engine = ENGINES[seed.engine]
        const id = `db-${hexId(`${projectId}:${seed.name}`, 10)}`
        const storageBytes = seed.storageGib * GIB
        const usedBytes = Math.round(storageBytes * seed.used)
        rows.push({
            id,
            projectId,
            name: seed.name,
            engine: seed.engine,
            version: seed.version,
            status: seed.status,
            storageBytes,
            usedBytes,
            memoryBytes: seed.memoryMib * MIB,
            connections: seed.status === 'running' ? idleConnections(id, engine.maxConnections) : 0,
            maxConnections: engine.maxConnections,
            nodeId: seed.node,
            createdAt: new Date(now - seed.days * DAY).toISOString(),
            host: hostFor(seed.name),
            port: engine.port,
            user: engine.user,
            database: engine.database,
            password: newPassword(`${id}:password`),
            backupSchedule: seed.schedule,
        })

        const random = rng(`${id}:backups`)
        const count = seed.schedule ? 6 : 2
        for (let index = 0; index < count; index += 1) {
            const sizeBytes = Math.round(usedBytes * (0.34 + random() * 0.1))
            const failed = seed.name === 'main-postgres' && index === 3
            backups.push({
                id: `bk-${hexId(`${id}:${String(index)}`, 10)}`,
                databaseId: id,
                status: failed ? 'failed' : 'completed',
                trigger: seed.schedule && index > 0 ? 'scheduled' : 'manual',
                sizeBytes: failed ? null : sizeBytes,
                durationMs: failed
                    ? 4200
                    : Math.round(8000 + (sizeBytes / GIB) * 6000 + random() * 4000),
                createdAt: new Date(now - index * DAY - 2 * 3_600_000).toISOString(),
                startedAt: null,
            })
        }
    }

    databasesStore.update((all) => [...all, ...rows])
    backupsStore.update((all) => [...all, ...backups])
}

// ── commands ─────────────────────────────────────────────────────────────────

function patchDatabase(id: string, change: Partial<DatabaseRow>): void {
    databasesStore.update((all) =>
        all.map((row) => (row.id === id ? { ...row, ...change } : row))
    )
}

function findDatabase(id: string): DatabaseRow {
    const row = databasesStore.get().find((entry) => entry.id === id)
    if (!row) throw new Error('This database no longer exists. Refresh the list and try again.')
    return row
}

/** Show `interim` for `ms`, then `final`, unless something else changed the status meanwhile. */
function settle(id: string, interim: DatabaseStatus, ms: number, final: DatabaseStatus = 'running') {
    patchDatabase(id, { status: interim, connections: 0 })
    setTimeout(() => {
        const row = databasesStore.get().find((entry) => entry.id === id)
        if (row?.status !== interim) return
        patchDatabase(id, {
            status: final,
            connections: final === 'running' ? idleConnections(nextId('c'), row.maxConnections) : 0,
        })
    }, ms)
}

export function startDatabase(id: string): void {
    const row = findDatabase(id)
    if (row.status !== 'stopped') throw new Error('Only a stopped database can be started.')
    settle(id, 'starting', 2200)
}

export function stopDatabase(id: string): void {
    const row = findDatabase(id)
    if (row.status === 'stopped') return
    patchDatabase(id, { status: 'stopped', connections: 0 })
}

export function restartDatabase(id: string): void {
    const row = findDatabase(id)
    if (row.status !== 'running') throw new Error('Start the database before restarting it.')
    settle(id, 'starting', 2800)
}

export interface NewDatabaseInput {
    projectId: string
    name: string
    engine: DatabaseEngine
    version: string
    storageGib: number
    memoryMib: number
    nodeId: string
    backups: boolean
}

export function createDatabase(input: NewDatabaseInput): DatabaseRow {
    const engine = ENGINES[input.engine]
    const id = nextId('db')
    const row: DatabaseRow = {
        id,
        projectId: input.projectId,
        name: input.name,
        engine: input.engine,
        version: input.version,
        status: 'starting',
        storageBytes: input.storageGib * GIB,
        usedBytes: Math.round(40 * MIB),
        memoryBytes: input.memoryMib * MIB,
        connections: 0,
        maxConnections: engine.maxConnections,
        nodeId: input.nodeId,
        createdAt: new Date().toISOString(),
        host: hostFor(input.name),
        port: engine.port,
        user: engine.user,
        database: engine.database,
        password: newPassword(`${id}:password`),
        backupSchedule: input.backups ? { cron: '0 2 * * *', retentionDays: 7 } : null,
    }
    databasesStore.update((all) => [...all, row])
    settle(id, 'starting', 2600)
    return row
}

export function removeDatabase(id: string): void {
    databasesStore.update((all) => all.filter((row) => row.id !== id))
    backupsStore.update((all) => all.filter((backup) => backup.databaseId !== id))
}

export function renameDatabase(id: string, name: string): void {
    patchDatabase(id, { name, host: hostFor(name) })
}

export function resizeDatabase(id: string, storageBytes: number): void {
    const row = findDatabase(id)
    if (storageBytes <= row.storageBytes) {
        throw new Error('Storage can grow but not shrink. Enter a larger size.')
    }
    patchDatabase(id, { storageBytes })
}

export function rotatePassword(id: string): void {
    patchDatabase(id, { password: newPassword(nextId('pw')) })
}

export function setBackupSchedule(id: string, schedule: BackupSchedule | null): void {
    patchDatabase(id, { backupSchedule: schedule })
}

export function startBackup(id: string): void {
    const row = findDatabase(id)
    if (row.status !== 'running') {
        throw new Error('Start the database before backing it up.')
    }
    if (backupsStore.get().some((b) => b.databaseId === id && b.status === 'running')) {
        throw new Error('A backup is already running. Wait for it to finish.')
    }
    const backupId = nextId('bk')
    backupsStore.update((all) => [
        {
            id: backupId,
            databaseId: id,
            status: 'running',
            trigger: 'manual',
            sizeBytes: null,
            durationMs: null,
            createdAt: new Date().toISOString(),
            startedAt: Date.now(),
        },
        ...all,
    ])
    patchDatabase(id, { status: 'backing_up' })
    setTimeout(() => {
        const current = databasesStore.get().find((entry) => entry.id === id)
        backupsStore.update((all) =>
            all.map((backup) =>
                backup.id === backupId
                    ? {
                          ...backup,
                          status: 'completed' as const,
                          sizeBytes: Math.round((current?.usedBytes ?? row.usedBytes) * 0.38),
                          durationMs: BACKUP_MS + int(rng(backupId), 120, 900),
                          startedAt: null,
                      }
                    : backup
            )
        )
        if (current?.status === 'backing_up') patchDatabase(id, { status: 'running' })
    }, BACKUP_MS)
}

export function restoreBackup(databaseId: string, backupId: string): void {
    const backup = backupsStore.get().find((entry) => entry.id === backupId)
    if (backup?.status !== 'completed') throw new Error('Only a completed backup can be restored.')
    findDatabase(databaseId)
    settle(databaseId, 'restoring', 3500)
}

export function removeBackup(backupId: string): void {
    backupsStore.update((all) => all.filter((backup) => backup.id !== backupId))
}

// ── connection strings ───────────────────────────────────────────────────────

export const MASK = '••••••••••••'

export function connectionUrl(db: DatabaseRow, reveal: boolean): string {
    const password = reveal ? db.password : MASK
    switch (db.engine) {
        case 'postgres':
            return `postgresql://${db.user}:${password}@${db.host}:${String(db.port)}/${db.database}`
        case 'mysql':
            return `mysql://${db.user}:${password}@${db.host}:${String(db.port)}/${db.database}`
        case 'redis':
            return `redis://${db.user}:${password}@${db.host}:${String(db.port)}`
        case 'mongodb':
            return `mongodb://${db.user}:${password}@${db.host}:${String(db.port)}/${db.database}?authSource=admin`
    }
}

export function connectionCommand(db: DatabaseRow, reveal: boolean): string {
    const url = connectionUrl(db, reveal)
    const password = reveal ? db.password : MASK
    switch (db.engine) {
        case 'postgres':
            return `psql "${url}"`
        case 'mysql':
            return `mysql --host=${db.host} --port=${String(db.port)} --user=${db.user} --password='${password}' ${db.database}`
        case 'redis':
            return `redis-cli -u ${url}`
        case 'mongodb':
            return `mongosh "${url}"`
    }
}

export function connectionEnv(db: DatabaseRow, reveal: boolean): string {
    const url = connectionUrl(db, reveal)
    const password = reveal ? db.password : MASK
    const port = String(db.port)
    switch (db.engine) {
        case 'postgres':
            return [
                `DATABASE_URL=${url}`,
                `PGHOST=${db.host}`,
                `PGPORT=${port}`,
                `PGUSER=${db.user}`,
                `PGPASSWORD=${password}`,
                `PGDATABASE=${db.database}`,
            ].join('\n')
        case 'mysql':
            return [
                `DATABASE_URL=${url}`,
                `MYSQL_HOST=${db.host}`,
                `MYSQL_TCP_PORT=${port}`,
                `MYSQL_USER=${db.user}`,
                `MYSQL_PWD=${password}`,
                `MYSQL_DATABASE=${db.database}`,
            ].join('\n')
        case 'redis':
            return [
                `REDIS_URL=${url}`,
                `REDIS_HOST=${db.host}`,
                `REDIS_PORT=${port}`,
                `REDIS_PASSWORD=${password}`,
            ].join('\n')
        case 'mongodb':
            return [
                `MONGODB_URI=${url}`,
                `MONGODB_HOST=${db.host}`,
                `MONGODB_PORT=${port}`,
                `MONGODB_USER=${db.user}`,
                `MONGODB_PASSWORD=${password}`,
            ].join('\n')
    }
}

// ── metrics ──────────────────────────────────────────────────────────────────

export interface DatabaseMetrics {
    connectionTimes: string[]
    connections: number[]
    storageTimes: string[]
    storageGib: number[]
}

/** Last 24 hours of connections (30 min steps) and 30 days of storage (daily), ending at "now". */
export function databaseMetrics(
    db: Pick<DatabaseRow, 'id' | 'connections' | 'maxConnections' | 'usedBytes' | 'status'>
): DatabaseMetrics {
    const base = Math.max(3, db.connections || Math.round(db.maxConnections * 0.06))
    const connections = series(`${db.id}:connections`, 48, {
        base,
        swing: base * 0.45,
        jitter: base * 0.15,
        min: 0,
        max: db.maxConnections,
    }).map(Math.round)
    if (db.status === 'stopped') {
        for (let index = connections.length - 6; index < connections.length; index += 1) {
            connections[index] = 0
        }
    }
    const usedGib = db.usedBytes / GIB
    const growth = series(`${db.id}:storage`, 30, { base: 0, swing: 0, jitter: usedGib * 0.012 })
    let running = usedGib * 0.62
    const step = (usedGib - running) / 29
    const storageGib = growth.map((noise, index) => {
        running += index === 0 ? 0 : step
        return index === 29 ? usedGib : Math.max(0, running + noise)
    })
    return {
        connectionTimes: timeline(48, 30 * 60_000),
        connections,
        storageTimes: timeline(30, DAY),
        storageGib,
    }
}
