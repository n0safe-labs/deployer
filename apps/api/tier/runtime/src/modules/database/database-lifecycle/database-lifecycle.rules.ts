import type { ManagedDatabaseEngine } from '@deployer/contracts-entities'
import type { DatabaseHealthStatus } from '@deployer/runtime-contracts'

/**
 * Pure rules for the managed-database lifecycle (C08).
 *
 * Nothing here talks to Docker or a repository: the service yields those and
 * passes values in. The image parser refuses to guess a version, the bounds are
 * one definition shared by the contract and the runtime, and every engine
 * command runs INSIDE the database container so it can reuse the environment
 * the engine was created with (never a credential in a label or an argv).
 */

export const DATABASE_RESIZE_BOUNDS = Object.freeze({
    minCpuMillicores: 100,
    maxCpuMillicores: 8_000,
    minMemoryMb: 128,
    maxMemoryMb: 65_536,
})

/** `null` when the pair is in bounds; otherwise the sentence to put in the refusal. */
export function resizeBoundsViolation(input: {
    readonly cpuMillicores: number
    readonly memoryMb: number
}): string | null {
    const { cpuMillicores, memoryMb } = input
    if (
        !Number.isInteger(cpuMillicores) ||
        cpuMillicores < DATABASE_RESIZE_BOUNDS.minCpuMillicores ||
        cpuMillicores > DATABASE_RESIZE_BOUNDS.maxCpuMillicores
    ) {
        return `cpuMillicores must be a whole number between ${String(DATABASE_RESIZE_BOUNDS.minCpuMillicores)} and ${String(DATABASE_RESIZE_BOUNDS.maxCpuMillicores)}`
    }
    if (
        !Number.isInteger(memoryMb) ||
        memoryMb < DATABASE_RESIZE_BOUNDS.minMemoryMb ||
        memoryMb > DATABASE_RESIZE_BOUNDS.maxMemoryMb
    ) {
        return `memoryMb must be a whole number between ${String(DATABASE_RESIZE_BOUNDS.minMemoryMb)} and ${String(DATABASE_RESIZE_BOUNDS.maxMemoryMb)}`
    }
    return null
}

/**
 * Swarm resources are typed in nano-CPUs and bytes; the API speaks millicores
 * and MiB. Both limits AND reservations are set: a limit alone lets the
 * scheduler pack the node so tightly that a database is throttled before it
 * ever starts, which is not what "give this database 2 CPUs" means.
 */
export function databaseResourceShape(input: {
    readonly cpuMillicores: number
    readonly memoryMb: number
}): {
    readonly limits: {
        readonly nanoCpus: number
        readonly memoryBytes: number
    }
    readonly reservations: {
        readonly nanoCpus: number
        readonly memoryBytes: number
    }
} {
    const nanoCpus = input.cpuMillicores * 1_000_000
    const memoryBytes = input.memoryMb * 1024 * 1024
    return {
        limits: { nanoCpus, memoryBytes },
        reservations: { nanoCpus, memoryBytes },
    }
}

/**
 * The repository name an image reference points at (registry and tag removed).
 * The tag belongs to the LAST path segment: a registry may carry a port
 * (`localhost:5000/postgres:16`), where the first colon is not the tag's.
 */
function repositoryOf(image: string): string {
    const withoutDigest = image.split('@')[0] ?? image
    const segments = withoutDigest.split('/')
    const last = segments[segments.length - 1] ?? withoutDigest
    return (last.split(':')[0] ?? last).toLowerCase()
}

const ENGINE_REPOSITORY_PREFIXES = Object.freeze({
    postgres: ['postgres'],
    mysql: ['mysql'],
    mariadb: ['mariadb'],
    mongodb: ['mongo'],
    redis: ['redis'],
} satisfies Record<ManagedDatabaseEngine, readonly string[]>)

/** The engine an image reference belongs to, or null when it is not a known engine. */
export function databaseEngineOfImage(
    image: string
): ManagedDatabaseEngine | null {
    const repository = repositoryOf(image)
    if (repository.length === 0) return null
    for (const [engine, prefixes] of Object.entries(
        ENGINE_REPOSITORY_PREFIXES
    ) as [ManagedDatabaseEngine, readonly string[]][]) {
        if (prefixes.some((prefix) => repository.startsWith(prefix))) {
            return engine
        }
    }
    return null
}

/**
 * The major version a tag names (`16-alpine` → 16, `8.4` → 8, `7` → 7).
 * `latest`, a digest, or a tag with no leading number is null: the callers
 * must not compare a guess.
 */
export function databaseImageMajor(image: string): number | null {
    if (image.includes('@')) return null
    // The tag rides on the last path segment; a registry port
    // (`localhost:5000/postgres:16`) must not be read as the major.
    const segments = image.split('/')
    const last = segments[segments.length - 1] ?? image
    const tag = last.split(':')[1]
    if (tag === undefined || tag.length === 0) return null
    const match = /^(\d+)/.exec(tag)
    if (match === null) return null
    const major = Number(match[1])
    return Number.isSafeInteger(major) ? major : null
}

/** The probe that answers only when the engine itself is accepting work. */
export function databasePingCommand(engine: ManagedDatabaseEngine): string[] {
    switch (engine) {
        case 'postgres':
            return [
                'sh',
                '-c',
                'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
            ]
        case 'mysql':
            return ['sh', '-c', 'mysqladmin ping -h 127.0.0.1 --silent']
        case 'mariadb':
            return ['sh', '-c', 'mysqladmin ping -h 127.0.0.1 --silent']
        case 'mongodb':
            return [
                'sh',
                '-c',
                'mongosh --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval \'db.adminCommand({ping:1}).ok\'',
            ]
        case 'redis':
            return [
                'sh',
                '-c',
                'redis-cli --no-auth-warning -a "$REDIS_PASSWORD" ping',
            ]
    }
}

/** One line the parser below can read: `active|max`. */
export function databaseConnectionStatsCommand(
    engine: ManagedDatabaseEngine
): string[] {
    switch (engine) {
        case 'postgres':
            return [
                'sh',
                '-c',
                'a=$(psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc \'SELECT count(*) FROM pg_stat_activity\'); m=$(psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc \'SHOW max_connections\'); printf "%s|%s" "$a" "$m"',
            ]
        case 'mysql':
            return [
                'sh',
                '-c',
                'MYSQL_PWD="$MYSQL_PASSWORD" mysql -N -B -u "$MYSQL_USER" -e "SHOW STATUS LIKE \'Threads_connected\'; SHOW VARIABLES LIKE \'max_connections\';"',
            ]
        case 'mariadb':
            return [
                'sh',
                '-c',
                'MYSQL_PWD="$MARIADB_PASSWORD" mariadb -N -B -u "$MARIADB_USER" -e "SHOW STATUS LIKE \'Threads_connected\'; SHOW VARIABLES LIKE \'max_connections\';"',
            ]
        case 'mongodb':
            return [
                'sh',
                '-c',
                'mongosh --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval \'JSON.stringify(db.serverStatus().connections)\'',
            ]
        case 'redis':
            return [
                'sh',
                '-c',
                'c=$(redis-cli --no-auth-warning -a "$REDIS_PASSWORD" INFO clients | tr -d "\\r" | sed -n "s/^connected_clients://p"); m=$(redis-cli --no-auth-warning -a "$REDIS_PASSWORD" CONFIG GET maxclients | tr -d "\\r" | tail -1); printf "%s|%s" "$c" "$m"',
            ]
    }
}

/** Parse the engine-specific connection line; null when it is not readable. */
export function parseDatabaseConnectionStats(
    engine: ManagedDatabaseEngine,
    output: string
): { active: number; max: number } | null {
    if (engine === 'mongodb') {
        try {
            const parsed: unknown = JSON.parse(output.trim())
            if (typeof parsed !== 'object' || parsed === null) return null
            const record = parsed as Record<string, unknown>
            const current = record.current
            const available = record.available
            if (
                typeof current !== 'number' ||
                typeof available !== 'number' ||
                !Number.isFinite(current) ||
                !Number.isFinite(available)
            ) {
                return null
            }
            return {
                active: Math.max(0, Math.trunc(current)),
                max: Math.max(0, Math.trunc(current + available)),
            }
        } catch {
            return null
        }
    }
    if (engine === 'mysql' || engine === 'mariadb') {
        const values = new Map<string, number>()
        for (const line of output.split(/\r?\n/)) {
            const [name, raw] = line.split('\t')
            if (name === undefined || raw === undefined) continue
            const value = Number(raw.trim())
            if (Number.isFinite(value)) values.set(name.trim(), value)
        }
        const active = values.get('Threads_connected')
        const max = values.get('max_connections')
        if (active === undefined || max === undefined) return null
        return { active: Math.trunc(active), max: Math.trunc(max) }
    }
    const [rawActive, rawMax] = output.trim().split('|')
    const active = Number(rawActive?.trim())
    const max = Number(rawMax?.trim())
    if (!Number.isFinite(active) || !Number.isFinite(max)) return null
    return { active: Math.trunc(active), max: Math.trunc(max) }
}

/**
 * The restore command for an artifact. The dump arrives base64-encoded on
 * stdin (the exec channel transports text, and a Postgres custom-format dump is
 * binary), is decoded into a temp file, used, and removed by the trap.
 *
 * Redis has no logical restore: an RDB replaces the server's memory and has no
 * per-database restore path, so this refuses instead of pretending.
 */
export function databaseRestoreCommand(
    engine: ManagedDatabaseEngine
):
    | { readonly supported: true; readonly command: readonly string[] }
    | { readonly supported: false; readonly reason: string } {
    const shell = (script: string) => ['sh', '-c', script]
    switch (engine) {
        case 'postgres':
            return {
                supported: true,
                command: shell(
                    'set -e; f=/tmp/deployer-restore.dump; trap \'rm -f "$f"\' EXIT; base64 -d > "$f"; PGPASSWORD="$POSTGRES_PASSWORD" pg_restore --clean --if-exists --single-transaction --no-owner --no-privileges --exit-on-error --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" "$f"'
                ),
            }
        case 'mysql':
            return {
                supported: true,
                command: shell(
                    'set -e; f=/tmp/deployer-restore.sql; trap \'rm -f "$f"\' EXIT; base64 -d > "$f"; MYSQL_PWD="$MYSQL_PASSWORD" mysql -u "$MYSQL_USER" "$MYSQL_DATABASE" < "$f"'
                ),
            }
        case 'mariadb':
            return {
                supported: true,
                command: shell(
                    'set -e; f=/tmp/deployer-restore.sql; trap \'rm -f "$f"\' EXIT; base64 -d > "$f"; MYSQL_PWD="$MARIADB_PASSWORD" mariadb -u "$MARIADB_USER" "$MARIADB_DATABASE" < "$f"'
                ),
            }
        case 'mongodb':
            return {
                supported: true,
                command: shell(
                    'set -e; f=/tmp/deployer-restore.archive; trap \'rm -f "$f"\' EXIT; base64 -d > "$f"; mongorestore --drop --archive="$f" --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin'
                ),
            }
        case 'redis':
            return {
                supported: false,
                reason: 'Redis stores an RDB snapshot of the whole server; there is no logical restore path for a single Redis database on this platform',
            }
    }
}

/** The probe a restore must pass before the operation may be a success. */
export function databaseRestoreProbeCommand(
    engine: ManagedDatabaseEngine
): string[] | null {
    switch (engine) {
        case 'postgres':
            return [
                'sh',
                '-c',
                'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN (\'pg_catalog\', \'information_schema\')"',
            ]
        case 'mysql':
            return [
                'sh',
                '-c',
                'MYSQL_PWD="$MYSQL_PASSWORD" mysql -N -B -u "$MYSQL_USER" -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()"',
            ]
        case 'mariadb':
            return [
                'sh',
                '-c',
                'MYSQL_PWD="$MARIADB_PASSWORD" mariadb -N -B -u "$MARIADB_USER" -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()"',
            ]
        case 'mongodb':
            return [
                'sh',
                '-c',
                'mongosh --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval \'db.stats().collections\'',
            ]
        case 'redis':
            return null
    }
}

/** The table/collection count the restore probe printed, or null. */
export function parseRestoreProbeCount(output: string): number | null {
    const raw = output.trim().split(/\r?\n/).pop()
    // Empty output is no answer, not zero tables (`Number('')` is 0).
    if (raw === undefined || raw.trim().length === 0) return null
    const value = Number(raw.trim())
    return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : null
}

/**
 * The status a health read reports. `ready` requires a successful probe: the
 * recorded row says a task was asked for, never that the engine answered.
 */
export function databaseHealthStatusOf(input: {
    readonly recordedStatus:
        'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'
    readonly desiredReplicas: number
    readonly runningReplicas: number
    readonly probeOk: boolean | null
}): DatabaseHealthStatus {
    if (input.runningReplicas > 0) {
        if (input.probeOk === true) return 'ready'
        return input.recordedStatus === 'provisioning'
            ? 'starting'
            : 'unreachable'
    }
    switch (input.recordedStatus) {
        case 'stopped':
        case 'removing':
            return 'stopped'
        case 'failed':
            return 'failed'
        case 'provisioning':
            return 'starting'
        case 'running':
            return 'unreachable'
    }
    // A desired replica with no task is still not ready: report the row.
    return input.desiredReplicas > 0 ? 'unreachable' : 'stopped'
}
