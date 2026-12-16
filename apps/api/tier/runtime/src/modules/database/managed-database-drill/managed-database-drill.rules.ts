import type { ManagedDatabaseEngine } from '@deployer/contracts-entities'

/**
 * Pure planning for a managed-database restore drill.
 *
 * A drill runs INSIDE the database's own container, so it can use the engine
 * client and the credentials the container already holds (`POSTGRES_*`,
 * `MYSQL_ROOT_*`, `MARIADB_ROOT_*`, `MONGO_INITDB_ROOT_*`). The password is
 * never interpolated into a command: the script reads the environment
 * variable, and the generated scratch name is passed as a positional argument.
 *
 * The dump is base64 on stdin because the exec transport is text. The restore
 * writes it to a temp file, loads it, and removes the file on exit.
 *
 * Redis is deliberately unsupported: an RDB snapshot is a whole-server image,
 * not a logical database, so "restore into a scratch database" has no honest
 * implementation. Its backup checksum is still verified.
 */

export const MANAGED_DATABASE_DRILL_PREFIX = 'deployer_drill_'
const DRILL_TOKEN_PATTERN = /^[a-z0-9]{8,32}$/
const DRILL_DATABASE_PATTERN = /^deployer_drill_[a-z0-9]{8,32}$/
export const MANAGED_DATABASE_DRILL_MAX_ERROR = 800

export type ManagedDatabaseDrillEngine = Exclude<ManagedDatabaseEngine, 'redis'>

export function supportsManagedDatabaseDrill(
    engine: ManagedDatabaseEngine
): engine is ManagedDatabaseDrillEngine {
    return engine !== 'redis'
}

/** Typed refusal naming the engine and capability; null when supported. */
export function managedDatabaseDrillRefusal(
    engine: ManagedDatabaseEngine
): { readonly code: 'engine_unsupported'; readonly reason: string } | null {
    return supportsManagedDatabaseDrill(engine)
        ? null
        : {
              code: 'engine_unsupported',
              reason: `engine_unsupported: restore drill is not supported for '${engine}' databases (Redis stores an RDB snapshot with no logical scratch-database path)`,
          }
}

export function managedDatabaseDrillDatabase(token: string): string {
    if (!DRILL_TOKEN_PATTERN.test(token)) {
        throw new Error(`'${token}' is not a valid restore-drill token`)
    }
    return `${MANAGED_DATABASE_DRILL_PREFIX}${token}`
}

export function isSafeManagedDatabaseDrillDatabase(name: string): boolean {
    return DRILL_DATABASE_PATTERN.test(name)
}

export type ManagedDatabaseDrillStep = {
    readonly id: 'create' | 'restore' | 'probe' | 'drop'
    readonly cmd: readonly string[]
    /** Base64 dump written to the step's stdin (restore only). */
    readonly input?: string
}

export type ManagedDatabaseDrillPlan =
    | { readonly ok: true; readonly steps: readonly ManagedDatabaseDrillStep[] }
    | {
          readonly ok: false
          readonly code?: 'engine_unsupported'
          readonly reason: string
      }

/**
 * The Postgres probe returns `tables|rows` from one tuple. `query_to_xml`
 * executes a `count(*)` per base table without needing a second round trip or
 * an invented table name; an empty schema reports `0|0`, not null.
 */
export const POSTGRES_DRILL_PROBE_QUERY = [
    "SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE')::text",
    "|| '|' ||",
    "COALESCE((SELECT sum((xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'), 0)::text",
].join(' ')

function postgresSteps(input: {
    readonly scratch: string
    readonly dumpBase64: string
}): readonly ManagedDatabaseDrillStep[] {
    return [
        {
            id: 'create',
            // A previous crash can leave half a scratch database behind; the
            // create step is idempotent and starts from a clean schema.
            cmd: [
                'sh',
                '-c',
                'set -e; dropdb --if-exists --force -U "$POSTGRES_USER" "$1"; createdb -U "$POSTGRES_USER" "$1"',
                'deployer-drill-create',
                input.scratch,
            ],
        },
        {
            id: 'restore',
            cmd: [
                'sh',
                '-c',
                'set -e; f=/tmp/deployer-drill.dump; trap \'rm -f "$f"\' EXIT; base64 -d > "$f"; pg_restore --no-owner --no-privileges --exit-on-error --username="$POSTGRES_USER" --dbname="$1" "$f"',
                'deployer-drill-restore',
                input.scratch,
            ],
            input: input.dumpBase64,
        },
        {
            id: 'probe',
            cmd: [
                'sh',
                '-c',
                'psql --username="$POSTGRES_USER" --dbname="$1" --no-psqlrc --tuples-only --no-align --command "$2"',
                'deployer-drill-probe',
                input.scratch,
                POSTGRES_DRILL_PROBE_QUERY,
            ],
        },
        {
            id: 'drop',
            cmd: [
                'sh',
                '-c',
                'dropdb --if-exists --force -U "$POSTGRES_USER" "$1"',
                'deployer-drill-drop',
                input.scratch,
            ],
        },
    ]
}

function mysqlSteps(input: {
    readonly engine: 'mysql' | 'mariadb'
    readonly scratch: string
    readonly dumpBase64: string
}): readonly ManagedDatabaseDrillStep[] {
    const rootPassword =
        input.engine === 'mysql'
            ? 'MYSQL_ROOT_PASSWORD'
            : 'MARIADB_ROOT_PASSWORD'
    const client = input.engine === 'mysql' ? 'mysql' : 'mariadb'
    // The engine creates the application user with privileges on one schema,
    // not a global CREATE, so scratch provisioning uses the root account.
    const asRoot = `-u root -p"$${rootPassword}"`
    return [
        {
            id: 'create',
            cmd: [
                'sh',
                '-c',
                `set -e; ${client} ${asRoot} -e "DROP DATABASE IF EXISTS $1; CREATE DATABASE $1"`,
                'deployer-drill-create',
                input.scratch,
            ],
        },
        {
            id: 'restore',
            cmd: [
                'sh',
                '-c',
                `set -e; base64 -d | ${client} ${asRoot} "$1"`,
                'deployer-drill-restore',
                input.scratch,
            ],
            input: input.dumpBase64,
        },
        {
            id: 'probe',
            cmd: [
                'sh',
                '-c',
                `${client} -N -B ${asRoot} -e "SELECT COUNT(*), COALESCE(SUM(TABLE_ROWS), 0) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '$1'"`,
                'deployer-drill-probe',
                input.scratch,
            ],
        },
        {
            id: 'drop',
            cmd: [
                'sh',
                '-c',
                `${client} ${asRoot} -e "DROP DATABASE IF EXISTS $1"`,
                'deployer-drill-drop',
                input.scratch,
            ],
        },
    ]
}

function mongoSteps(input: {
    readonly scratch: string
    readonly databaseName: string
    readonly dumpBase64: string
}): readonly ManagedDatabaseDrillStep[] {
    const auth =
        '--username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin'
    return [
        {
            id: 'restore',
            cmd: [
                'sh',
                '-c',
                `set -e; f=/tmp/deployer-drill.archive; trap 'rm -f "$f"' EXIT; base64 -d > "$f"; mongorestore --archive="$f" --drop --nsFrom="$1.*" --nsTo="$2.*" ${auth}`,
                'deployer-drill-restore',
                input.databaseName,
                input.scratch,
            ],
            input: input.dumpBase64,
        },
        {
            id: 'probe',
            cmd: [
                'sh',
                '-c',
                `mongosh --quiet ${auth} --eval "$1"`,
                'deployer-drill-probe',
                `const d = db.getSiblingDB("${input.scratch}"); print(JSON.stringify({ tables: d.getCollectionNames().length, rows: d.stats().objects }))`,
            ],
        },
        {
            id: 'drop',
            cmd: [
                'sh',
                '-c',
                `mongosh --quiet ${auth} --eval "$1"`,
                'deployer-drill-drop',
                `db.getSiblingDB("${input.scratch}").dropDatabase()`,
            ],
        },
    ]
}

/**
 * Build the drill commands for one artifact. The caller decodes the sealed
 * artifact and passes base64; no credential or plaintext SQL appears in argv.
 */
export function planManagedDatabaseDrill(input: {
    readonly engine: ManagedDatabaseEngine
    readonly scratch: string
    readonly databaseName: string
    readonly dumpBase64: string
}): ManagedDatabaseDrillPlan {
    if (!isSafeManagedDatabaseDrillDatabase(input.scratch)) {
        return {
            ok: false,
            reason: `'${input.scratch}' is not a valid restore-drill database name`,
        }
    }
    switch (input.engine) {
        case 'postgres':
            return {
                ok: true,
                steps: postgresSteps(input),
            }
        case 'mysql':
        case 'mariadb':
            return {
                ok: true,
                steps: mysqlSteps({ ...input, engine: input.engine }),
            }
        case 'mongodb':
            return { ok: true, steps: mongoSteps(input) }
        case 'redis':
            return {
                ok: false,
                code: 'engine_unsupported',
                reason: "engine_unsupported: Redis stores an RDB snapshot, not a logical database; a restore drill into a scratch schema is not supported for 'redis'. The artifact checksum is still verified.",
            }
    }
}

export type ManagedDatabaseDrillProbe = {
    readonly tableCount: number
    readonly rowCount: number
}

function lastLine(output: string): string {
    return (
        output
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line !== '')
            .at(-1) ?? ''
    )
}

function parseInteger(value: string): number | null {
    return /^\d+$/.test(value) && Number.isSafeInteger(Number(value))
        ? Number(value)
        : null
}

/**
 * Parse the per-engine probe. Postgres prints `tables|rows`; MySQL/MariaDB
 * print `tables\trows` (TABLE_ROWS is the engine's estimate on InnoDB, and the
 * message says so); MongoDB prints a JSON object.
 */
export function parseManagedDatabaseDrillProbe(
    engine: ManagedDatabaseDrillEngine,
    output: string
): ManagedDatabaseDrillProbe | null {
    const line = lastLine(output)
    if (line === '') return null
    if (engine === 'mongodb') {
        try {
            const parsed = JSON.parse(line) as Record<string, unknown>
            const tables = parsed.tables
            const rows = parsed.rows
            if (typeof tables !== 'number' || typeof rows !== 'number') {
                return null
            }
            const tableCount = parseInteger(String(tables))
            const rowCount = parseInteger(String(rows))
            return tableCount === null || rowCount === null
                ? null
                : { tableCount, rowCount }
        } catch {
            return null
        }
    }
    const parts = line.split(engine === 'postgres' ? '|' : /\s+/)
    if (parts.length !== 2) return null
    const tableCount = parseInteger(parts[0] ?? '')
    const rowCount = parseInteger(parts[1] ?? '')
    return tableCount === null || rowCount === null
        ? null
        : { tableCount, rowCount }
}

/** A bounded, credential-free sentence for the drill history. */
export function safeManagedDatabaseDrillError(
    output: string,
    password: string
): string {
    let safe =
        password.length > 0 ? output.split(password).join('[redacted]') : output
    safe = safe
        .replace(/(postgres(?:ql)?:\/\/)[^\s/@]*@/gi, '$1[redacted]@')
        .replace(/PGPASSWORD=\S+/g, 'PGPASSWORD=[redacted]')
        .replace(/(--password[= ])\S+/gi, '$1[redacted]')
    const trimmed = safe.trim()
    if (trimmed === '') return 'the command exited without output'
    return trimmed.length > MANAGED_DATABASE_DRILL_MAX_ERROR
        ? `…${trimmed.slice(-MANAGED_DATABASE_DRILL_MAX_ERROR)}`
        : trimmed
}
