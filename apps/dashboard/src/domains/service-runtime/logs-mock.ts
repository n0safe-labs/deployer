import { hexId, int, pick, rng } from '@/mocks/random'

export type RuntimeLogLevel = 'debug' | 'info' | 'warn' | 'error'
export type RuntimeLogSource = 'stdout' | 'stderr'

export interface RuntimeLogEntry {
    id: number
    /** Epoch milliseconds. */
    at: number
    level: RuntimeLogLevel
    source: RuntimeLogSource
    text: string
}

const PATHS = [
    '/api/v1/projects',
    '/api/v1/releases',
    '/api/v1/session',
    '/api/v1/users/me',
    '/api/v1/orders?limit=20',
    '/api/v1/search?q=invoice',
    '/healthz',
    '/assets/app.css',
] as const
const METHODS = ['GET', 'GET', 'GET', 'POST', 'PUT', 'DELETE'] as const
const TABLES = ['sessions', 'orders', 'releases', 'users', 'audit_events'] as const

/** One line, fully determined by `(seed, sequence)`. */
export function generateLogEntry(seed: string, sequence: number, at: number): RuntimeLogEntry {
    const random = rng(`${seed}:log:${String(sequence)}`)
    const roll = random()
    let level: RuntimeLogLevel = 'info'
    let source: RuntimeLogSource = 'stdout'
    let text: string

    if (roll < 0.52) {
        const method = pick(random, METHODS)
        const path = pick(random, PATHS)
        const status = random() < 0.9 ? pick(random, [200, 200, 200, 201, 204, 304] as const) : pick(random, [400, 401, 404] as const)
        const ms = int(random, 2, status === 200 ? 180 : 40)
        if (status >= 400) level = 'warn'
        text = `${method} ${path} ${String(status)} ${String(ms)}ms req=${hexId(`${seed}${String(sequence)}`, 8)}`
    } else if (roll < 0.64) {
        text = 'health check ok: GET /healthz 200 1ms'
        level = 'debug'
    } else if (roll < 0.78) {
        const table = pick(random, TABLES)
        const ms = int(random, 1, 60)
        text = `db query on ${table} took ${String(ms)}ms rows=${String(int(random, 0, 200))}`
        level = 'debug'
    } else if (roll < 0.88) {
        text = pick(random, [
            'worker pool at 80% of capacity, queueing new jobs',
            'slow query on orders took 1240ms, consider an index',
            'cache miss ratio above 40% over the last minute',
            'retrying upstream call to payments after timeout (attempt 2 of 3)',
        ] as const)
        level = 'warn'
        source = 'stderr'
    } else if (roll < 0.93) {
        text = pick(random, [
            'unhandled error in POST /api/v1/orders: connection reset by peer',
            'failed to publish event release.finished: broker unavailable',
            'TypeError: cannot read properties of undefined (reading "id") at handleSession',
        ] as const)
        level = 'error'
        source = 'stderr'
    } else {
        text = pick(random, [
            'config reloaded, 14 variables in effect',
            'metrics flushed to collector in 8ms',
            'job reindex-search finished in 2.4s',
            'connection pool: 6 idle, 2 in use',
        ] as const)
    }
    return { id: sequence, at, level, source, text }
}

/** The last `count` lines before `now`, about a second apart, oldest first. */
export function seedLogEntries(seed: string, count: number, now: number): RuntimeLogEntry[] {
    const entries: RuntimeLogEntry[] = []
    for (let index = 0; index < count; index += 1) {
        const sequence = index - count
        const at = now - (count - index) * 1100
        entries.push(generateLogEntry(seed, sequence, at))
    }
    return entries
}

export function formatLogClock(at: number): string {
    const date = new Date(at)
    const pad = (value: number, size = 2) => String(value).padStart(size, '0')
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

/** The text of a download: ISO time, level, source, message. */
export function logsToText(entries: readonly RuntimeLogEntry[]): string {
    return `${entries
        .map(
            (entry) =>
                `${new Date(entry.at).toISOString()} ${entry.level.toUpperCase().padEnd(5)} ${entry.source} ${entry.text}`
        )
        .join('\n')}\n`
}
