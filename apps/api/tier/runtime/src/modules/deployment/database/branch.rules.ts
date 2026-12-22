import type { ManagedDatabaseEngine } from '@deployer/contracts-entities'
import {
    DATABASE_BRANCH_MAX_PER_SOURCE,
    DATABASE_BRANCH_SUFFIX_MAX_LENGTH,
    DATABASE_BRANCH_TTL_MAX_SECONDS,
    DATABASE_BRANCH_TTL_MIN_SECONDS,
    type DatabaseBranchMode,
    type DatabaseBranchStatus,
} from '@deployer/runtime-contracts/modules/database/branching'

/**
 * B06 — the pure rules of a managed-database branch.
 *
 * A branch is a REAL logical database on its source instance. These helpers
 * only decide whether the request is legal and derive the exact names and
 * commands; the service performs the dump/restore and records what happened.
 *
 * Two invariants live here because they are cheap to test and expensive to get
 * wrong in SQL or a shell:
 *
 *  1. A branch database name is derived from a validated branch name and can
 *     never carry a quote, a dollar, whitespace or a path fragment. Every
 *     command builder asserts it again before emitting a command.
 *  2. A PITR branch is never invented. The shipped PITR restore targets a
 *     whole-instance volume; when the request is otherwise valid the planner
 *     refuses it with `branch_source_unsupported` instead of reporting a copy.
 */

export const BRANCH_DATABASE_PREFIX = 'br_'
/**
 * The branch NAME is capped at 60, not 63: the generated database name adds the
 * `br_` prefix and must still fit Postgres's 63-byte identifier limit without
 * truncation. Truncation would make two different branch names derive the same
 * database name, and deleting the second would then drop the first one's data.
 */
export const BRANCH_NAME_MAX_LENGTH = 60

const BRANCH_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{1,59}$/
const BRANCH_DATABASE_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/
const BRANCH_DATABASE_NAME_MAX = 63 - BRANCH_DATABASE_PREFIX.length
const MAX_ERROR_LENGTH = 500

export type BranchIssueCode =
    | 'engine_unsupported'
    | 'branch_source_unsupported'
    | 'pitr_unavailable'
    | 'pitr_target_out_of_window'
    | 'pitr_target_missing'
    | 'source_input_conflict'
    | 'backup_missing'
    | 'backup_not_restorable'
    | 'backup_not_owned'
    | 'artifact_key_unsafe'
    | 'branch_limit_reached'
    | 'ttl_out_of_bounds'
    | 'name_invalid'
    | 'name_conflict'
    | 'database_name_unsafe'
    | 'invalid_transition'
    | 'branch_not_ready'
    | 'branch_expired'

export type BranchIssue = {
    readonly code: BranchIssueCode
    readonly detail: string
}

export type BranchDecision<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly issue: BranchIssue }

export function branchIssue(
    code: BranchIssueCode,
    detail: string
): { readonly ok: false; readonly issue: BranchIssue } {
    return { ok: false, issue: { code, detail } }
}

export function branchOk<T>(value: T): {
    readonly ok: true
    readonly value: T
} {
    return { ok: true, value }
}

// ─── Names ──────────────────────────────────────────────────────────────────

/** Lowercase, dash-separated, no leading/trailing dash. */
export function normalizeBranchSegment(raw: string): string {
    return raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
}

/**
 * `<source>-<suffix>`, bounded to 63 characters. The source is shortened first
 * so the caller's suffix survives; uniqueness is enforced by the database, not
 * by silently appending random characters.
 */
export function deriveBranchName(
    sourceName: string,
    suffix: string
): BranchDecision<string> {
    const normalizedSuffix = normalizeBranchSegment(suffix).slice(
        0,
        DATABASE_BRANCH_SUFFIX_MAX_LENGTH
    )
    if (normalizedSuffix.length === 0) {
        return branchIssue(
            'name_invalid',
            'A branch name needs at least one a-z, 0-9 or dash character'
        )
    }
    const source =
        normalizeBranchSegment(sourceName).slice(
            0,
            BRANCH_NAME_MAX_LENGTH - 1 - normalizedSuffix.length
        ) || 'db'
    const name = `${source}-${normalizedSuffix}`
        .slice(0, BRANCH_NAME_MAX_LENGTH)
        .replace(/-+$/g, '')
    if (!BRANCH_NAME_PATTERN.test(name)) {
        return branchIssue(
            'name_invalid',
            `Branch name "${name}" is not a lowercase, dash-separated name of at most 63 characters`
        )
    }
    return branchOk(name)
}

/** The Postgres database name this branch owns; derivable only from its row. */
export function deriveBranchDatabaseName(
    branchName: string
): BranchDecision<string> {
    if (branchName.length > BRANCH_DATABASE_NAME_MAX) {
        return branchIssue(
            'database_name_unsafe',
            `Branch name "${branchName}" is too long to derive a 63-character database name without truncation`
        )
    }
    const base =
        `${BRANCH_DATABASE_PREFIX}${branchName.replace(/-/g, '_')}`.toLowerCase()
    if (!BRANCH_DATABASE_PATTERN.test(base)) {
        return branchIssue(
            'database_name_unsafe',
            `Branch "${branchName}" cannot be turned into a safe Postgres database name`
        )
    }
    return branchOk(base)
}

export function isSafeBranchDatabaseName(name: string): boolean {
    return BRANCH_DATABASE_PATTERN.test(name)
}

/**
 * Double-quoted identifier for DDL. The strict regex means the value can never
 * contain a quote, so this is a validation gate, not an escaping routine.
 */
export function quoteBranchDatabaseName(name: string): string {
    if (!isSafeBranchDatabaseName(name)) {
        throw new Error(
            `"${name}" is not a safe branch database name (lowercase a-z, 0-9 and _, at most 63 characters)`
        )
    }
    return `"${name}"`
}

/**
 * True only when the stored database name is exactly the one this row's name
 * derives. A manually edited row can therefore never steer a DROP at another
 * database.
 */
export function branchDatabaseNameMatchesRow(row: {
    readonly name: string
    readonly databaseName: string
}): boolean {
    const expected = deriveBranchDatabaseName(row.name)
    return expected.ok && expected.value === row.databaseName
}

// ─── Status model ───────────────────────────────────────────────────────────

export const BRANCH_STATUS_TRANSITIONS: Readonly<
    Record<DatabaseBranchStatus, readonly DatabaseBranchStatus[]>
> = Object.freeze({
    creating: ['restoring', 'failed'],
    restoring: ['ready', 'failed'],
    ready: ['expiring', 'deleting'],
    failed: ['deleting'],
    expiring: ['expired', 'failed', 'deleting'],
    expired: ['deleting'],
    deleting: ['deleted', 'failed'],
    deleted: [],
})

export function canTransitionBranch(
    from: DatabaseBranchStatus,
    to: DatabaseBranchStatus
): boolean {
    return BRANCH_STATUS_TRANSITIONS[from].includes(to)
}

export function assertBranchTransition(
    from: DatabaseBranchStatus,
    to: DatabaseBranchStatus
): BranchDecision<null> {
    return canTransitionBranch(from, to)
        ? branchOk(null)
        : branchIssue(
              'invalid_transition',
              `A branch cannot move from "${from}" to "${to}"`
          )
}

export function isTerminalBranchStatus(status: DatabaseBranchStatus): boolean {
    return status === 'deleted'
}

/**
 * Usable means the restore actually reached `ready` AND the TTL has not
 * elapsed. A stale `ready` row whose sweeper has not run yet stays unusable.
 */
export function isBranchUsable(
    row: {
        readonly status: DatabaseBranchStatus
        readonly expiresAt: Date | null
    },
    now: Date
): boolean {
    if (row.status !== 'ready') return false
    return row.expiresAt === null || row.expiresAt.getTime() > now.getTime()
}

// ─── TTL and quota ──────────────────────────────────────────────────────────

export function planBranchExpiry(
    ttlSeconds: number | undefined,
    now: Date
): BranchDecision<{ readonly expiresAt: Date | null }> {
    if (ttlSeconds === undefined) return branchOk({ expiresAt: null })
    if (
        !Number.isInteger(ttlSeconds) ||
        ttlSeconds < DATABASE_BRANCH_TTL_MIN_SECONDS ||
        ttlSeconds > DATABASE_BRANCH_TTL_MAX_SECONDS
    ) {
        return branchIssue(
            'ttl_out_of_bounds',
            `A branch TTL must be a whole number of seconds between ${String(
                DATABASE_BRANCH_TTL_MIN_SECONDS
            )} and ${String(DATABASE_BRANCH_TTL_MAX_SECONDS)}`
        )
    }
    return branchOk({
        expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    })
}

export function assertBranchQuota(
    activeBranches: number,
    max = DATABASE_BRANCH_MAX_PER_SOURCE
): BranchDecision<null> {
    return activeBranches < max
        ? branchOk(null)
        : branchIssue(
              'branch_limit_reached',
              `This source already has ${String(
                  activeBranches
              )} branches; the limit is ${String(
                  max
              )}. Delete one before creating another.`
          )
}

// ─── Engines and sources ────────────────────────────────────────────────────

const BRANCH_ENGINES: readonly ManagedDatabaseEngine[] = [
    'postgres',
    'mysql',
    'mariadb',
    'mongodb',
]

/**
 * Engines with a real logical dump/restore adapter. Redis stores a whole-server
 * RDB with no logical database create/drop path, so it is refused explicitly
 * with the engine named.
 */
export function assertBranchEngine(
    engine: ManagedDatabaseEngine
): BranchDecision<null> {
    return BRANCH_ENGINES.includes(engine)
        ? branchOk(null)
        : branchIssue(
              'engine_unsupported',
              `engine_unsupported: database branching is not supported for '${engine}' databases on this platform`
          )
}

export type BranchPitrWindow = {
    readonly enabled: boolean
    readonly recoverableFrom: Date | null
    readonly recoverableTo: Date | null
}

export type BranchSourceInput = {
    readonly mode: DatabaseBranchMode
    readonly engine: ManagedDatabaseEngine
    readonly backupExecutionId?: string | undefined
    readonly pitrTargetAt?: Date | undefined
    readonly cloneOfBranchId?: string | undefined
    readonly pitr?: BranchPitrWindow | undefined
}

export type BranchSourcePlan =
    | { readonly kind: 'live' }
    | {
          readonly kind: 'backup'
          readonly executionId: string | null
      }
    | { readonly kind: 'clone'; readonly branchId: string }

/**
 * Validate the mode and its inputs. Every PITR path that is not structurally
 * impossible ends in `branch_source_unsupported`: the shipped recovery flow
 * restores a volume for the whole instance, so there is no branch target to
 * hand it. The recoverability window is read from the shipped read model before
 * this refusal, so an out-of-window request gets the precise reason instead.
 */
export function planBranchSource(
    input: BranchSourceInput
): BranchDecision<BranchSourcePlan> {
    const { mode } = input
    const hasBackup = input.backupExecutionId !== undefined
    const hasPitrTarget = input.pitrTargetAt !== undefined
    const hasClone = input.cloneOfBranchId !== undefined

    if (mode === 'live') {
        if (hasBackup || hasPitrTarget) {
            return branchIssue(
                'source_input_conflict',
                'A live branch copies the source now and accepts no backupExecutionId or pitrTargetAt'
            )
        }
        return hasClone
            ? branchOk({ kind: 'clone', branchId: input.cloneOfBranchId ?? '' })
            : branchOk({ kind: 'live' })
    }

    if (mode === 'backup') {
        if (hasPitrTarget || hasClone) {
            return branchIssue(
                'source_input_conflict',
                'A backup branch restores one completed artifact and accepts no pitrTargetAt or cloneOfBranchId'
            )
        }
        return branchOk({
            kind: 'backup',
            executionId: input.backupExecutionId ?? null,
        })
    }

    // mode === 'pitr'
    if (hasBackup || hasClone) {
        return branchIssue(
            'source_input_conflict',
            'A PITR branch names a target time only; it accepts no backupExecutionId or cloneOfBranchId'
        )
    }
    if (input.engine !== 'postgres') {
        return branchIssue(
            'branch_source_unsupported',
            `branch_source_unsupported: point-in-time branch (source '${input.engine}', mode 'pitr') is not supported because point-in-time recovery is only available for Postgres`
        )
    }
    const target = input.pitrTargetAt
    if (target === undefined) {
        return branchIssue(
            'pitr_target_missing',
            'A PITR branch needs a target time (pitrTargetAt)'
        )
    }
    const window = input.pitr
    if (window?.enabled !== true) {
        return branchIssue(
            'pitr_unavailable',
            'Point-in-time recovery is not enabled for this database, so there is no recoverable window to branch from'
        )
    }
    if (window.recoverableFrom === null || window.recoverableTo === null) {
        return branchIssue(
            'pitr_unavailable',
            'Point-in-time recovery reports no recoverable window yet; wait for a base backup and archived WAL'
        )
    }
    const targetMs = target.getTime()
    if (
        targetMs < window.recoverableFrom.getTime() ||
        targetMs > window.recoverableTo.getTime()
    ) {
        return branchIssue(
            'pitr_target_out_of_window',
            `The target ${target.toISOString()} is outside the recoverable window ${window.recoverableFrom.toISOString()} … ${window.recoverableTo.toISOString()}`
        )
    }
    return branchIssue(
        'branch_source_unsupported',
        `branch_source_unsupported: point-in-time branch (source '${input.engine}', mode 'pitr') is not supported because the shipped PITR restore recovers a whole-instance volume and cannot target a logical branch database. Use mode "live" or "backup" for a branch; use PITR restore for the instance itself.`
    )
}

export type BranchBackupArtifact = {
    readonly id: string
    readonly databaseId: string
    readonly status: 'running' | 'succeeded' | 'failed'
    readonly storageKey: string | null
    readonly checksum: string | null
}

export type BranchArtifactRef = {
    readonly executionId: string
    readonly storageKey: string
    readonly checksum: string
}

/** A relative artifact path with no traversal; the backup root is joined later. */
export function isSafeArtifactKey(key: string): boolean {
    if (key.length === 0 || key.startsWith('/') || key.includes('\\')) {
        return false
    }
    return key
        .split('/')
        .every((part) => part !== '' && part !== '.' && part !== '..')
}

export function assertBranchBackup(
    artifact: BranchBackupArtifact | null,
    sourceDatabaseId: string
): BranchDecision<BranchArtifactRef> {
    if (artifact === null) {
        return branchIssue(
            'backup_missing',
            'No completed backup artifact exists for this database yet'
        )
    }
    if (artifact.databaseId !== sourceDatabaseId) {
        return branchIssue(
            'backup_not_owned',
            `Backup execution "${artifact.id}" does not belong to this database`
        )
    }
    if (artifact.status !== 'succeeded') {
        return branchIssue(
            'backup_not_restorable',
            `Backup execution "${artifact.id}" is ${artifact.status}; only a succeeded artifact can be restored`
        )
    }
    if (artifact.storageKey === null || artifact.checksum === null) {
        return branchIssue(
            'backup_not_restorable',
            `Backup execution "${artifact.id}" has no stored artifact or checksum`
        )
    }
    if (!isSafeArtifactKey(artifact.storageKey)) {
        return branchIssue(
            'artifact_key_unsafe',
            `Backup execution "${artifact.id}" names an artifact path outside the backup root`
        )
    }
    return branchOk({
        executionId: artifact.id,
        storageKey: artifact.storageKey,
        checksum: artifact.checksum,
    })
}

export type BranchCloneSource = {
    readonly branchId: string
    readonly name: string
    readonly databaseName: string
    readonly status: DatabaseBranchStatus
    readonly expiresAt: Date | null
}

export function assertCloneSource(
    source: BranchCloneSource | null,
    now: Date
): BranchDecision<BranchCloneSource> {
    if (source === null) {
        return branchIssue(
            'branch_not_ready',
            'The branch to clone was not found'
        )
    }
    if (source.status !== 'ready') {
        return branchIssue(
            'branch_not_ready',
            `Branch "${source.name}" is ${source.status}; only a ready branch can be cloned`
        )
    }
    if (!isBranchUsable(source, now)) {
        return branchIssue(
            'branch_expired',
            `Branch "${source.name}" has passed its expiry and can no longer be cloned`
        )
    }
    if (!branchDatabaseNameMatchesRow(source)) {
        return branchIssue(
            'database_name_unsafe',
            `Branch "${source.name}" does not own the database name recorded on its row`
        )
    }
    return branchOk(source)
}

// ─── The create plan ────────────────────────────────────────────────────────

export type DatabaseBranchPlanInput = {
    readonly sourceDatabaseId: string
    readonly sourceName: string
    readonly sourceDatabaseName: string
    readonly engine: ManagedDatabaseEngine
    readonly suffix: string
    readonly mode: DatabaseBranchMode
    readonly now: Date
    readonly activeBranches: number
    readonly ttlSeconds?: number | undefined
    readonly backup?: BranchBackupArtifact | null
    readonly pitr?: BranchPitrWindow | undefined
    readonly pitrTargetAt?: Date | undefined
    readonly cloneSource?: BranchCloneSource | null
}

export type DatabaseBranchPlan = {
    readonly name: string
    readonly databaseName: string
    readonly engine: ManagedDatabaseEngine
    readonly sourceDatabaseName: string
    readonly mode: DatabaseBranchMode
    readonly expiresAt: Date | null
    /** `live` dumps the source now, `backup` restores an artifact, `clone` dumps a branch. */
    readonly sourceKind: 'live' | 'backup' | 'clone'
    /** The database a live/clone dump reads; null for a backup. */
    readonly copyFrom:
        'container-default' | { readonly databaseName: string } | null
    readonly backupArtifact: BranchArtifactRef | null
    readonly pitrTargetAt: Date | null
    readonly cloneOfBranchId: string | null
}

/**
 * Compose every rule into one plan. The service resolves rows, then hands the
 * plan to the executor; nothing downstream re-decides a rule.
 */
export function planDatabaseBranch(
    input: DatabaseBranchPlanInput
): BranchDecision<DatabaseBranchPlan> {
    const engine = assertBranchEngine(input.engine)
    if (!engine.ok) return engine

    const quota = assertBranchQuota(input.activeBranches)
    if (!quota.ok) return quota

    const source = planBranchSource({
        mode: input.mode,
        engine: input.engine,
        backupExecutionId:
            input.mode === 'backup'
                ? (input.backup?.id ?? undefined)
                : undefined,
        pitrTargetAt: input.pitrTargetAt,
        cloneOfBranchId:
            input.cloneSource === null || input.cloneSource === undefined
                ? undefined
                : input.cloneSource.branchId,
        pitr: input.pitr,
    })
    if (!source.ok) return source

    const name = deriveBranchName(input.sourceName, input.suffix)
    if (!name.ok) return name
    const databaseName = deriveBranchDatabaseName(name.value)
    if (!databaseName.ok) return databaseName

    const expiry = planBranchExpiry(input.ttlSeconds, input.now)
    if (!expiry.ok) return expiry

    if (source.value.kind === 'backup') {
        if (source.value.executionId === null) {
            return branchIssue(
                'backup_missing',
                'A backup branch needs an explicit artifact or a newest succeeded backup'
            )
        }
        const artifact = assertBranchBackup(
            input.backup ?? null,
            input.sourceDatabaseId
        )
        if (!artifact.ok) return artifact
        if (artifact.value.executionId !== source.value.executionId) {
            return branchIssue(
                'backup_not_restorable',
                `Backup execution "${source.value.executionId}" does not match the artifact that was read`
            )
        }
        return branchOk({
            name: name.value,
            databaseName: databaseName.value,
            engine: input.engine,
            sourceDatabaseName: input.sourceDatabaseName,
            mode: input.mode,
            expiresAt: expiry.value.expiresAt,
            sourceKind: 'backup',
            copyFrom: null,
            backupArtifact: artifact.value,
            pitrTargetAt: null,
            cloneOfBranchId: null,
        })
    }

    if (source.value.kind === 'clone') {
        const clone = assertCloneSource(input.cloneSource ?? null, input.now)
        if (!clone.ok) return clone
        return branchOk({
            name: name.value,
            databaseName: databaseName.value,
            engine: input.engine,
            sourceDatabaseName: clone.value.databaseName,
            mode: 'live',
            expiresAt: expiry.value.expiresAt,
            sourceKind: 'clone',
            copyFrom: { databaseName: clone.value.databaseName },
            backupArtifact: null,
            pitrTargetAt: null,
            cloneOfBranchId: clone.value.branchId,
        })
    }

    return branchOk({
        name: name.value,
        databaseName: databaseName.value,
        engine: input.engine,
        sourceDatabaseName: input.sourceDatabaseName,
        mode: input.mode,
        expiresAt: expiry.value.expiresAt,
        sourceKind: 'live',
        copyFrom: 'container-default',
        backupArtifact: null,
        pitrTargetAt: null,
        cloneOfBranchId: null,
    })
}

// ─── Commands ───────────────────────────────────────────────────────────────

export type BranchCommand = {
    readonly cmd: readonly string[]
    readonly input?: string
}

const PSQL_MAINTENANCE: readonly string[] = [
    'sh',
    '-c',
    'exec psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1',
]

function mysqlRootEnv(engine: 'mysql' | 'mariadb'): string {
    return engine === 'mysql' ? 'MYSQL_ROOT_PASSWORD' : 'MARIADB_ROOT_PASSWORD'
}

function mysqlClient(engine: 'mysql' | 'mariadb'): string {
    return engine === 'mysql' ? 'mysql' : 'mariadb'
}

function mongoAuth(): string {
    return '--username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin'
}

function safeMongoName(databaseName: string): string {
    if (!isSafeBranchDatabaseName(databaseName)) {
        throw new Error(
            `"${databaseName}" is not a safe branch database name (lowercase a-z, 0-9 and _, at most 63 characters)`
        )
    }
    return databaseName
}

/**
 * Create the target logical database on the source engine. MongoDB has no
 * separate database-create DDL (the first restore creates it), so its adapter
 * confirms the target namespace is reachable instead of inventing DDL.
 */
export function branchCreateCommand(
    databaseName: string,
    engine: ManagedDatabaseEngine = 'postgres'
): BranchCommand {
    if (engine === 'mongodb') {
        const name = safeMongoName(databaseName)
        return {
            cmd: [
                'sh',
                '-c',
                `mongosh --quiet ${mongoAuth()} --eval 'db.getSiblingDB("${name}").runCommand({ping:1}).ok'`,
            ],
        }
    }
    if (engine === 'mysql' || engine === 'mariadb') {
        const name = safeMongoName(databaseName)
        const root = mysqlRootEnv(engine)
        return {
            cmd: [
                'sh',
                '-c',
                `set -e; ${mysqlClient(engine)} -u root -p"$${root}" -e "CREATE DATABASE IF NOT EXISTS ${name}"`,
            ],
        }
    }
    return {
        cmd: PSQL_MAINTENANCE,
        input: `CREATE DATABASE ${quoteBranchDatabaseName(databaseName)} TEMPLATE template0;`,
    }
}

/** Terminate this branch's connections, then drop only the name this row owns. */
export function branchDropCommand(
    databaseName: string,
    engine: ManagedDatabaseEngine = 'postgres'
): BranchCommand {
    if (engine === 'mongodb') {
        const name = safeMongoName(databaseName)
        return {
            cmd: [
                'sh',
                '-c',
                `mongosh --quiet ${mongoAuth()} --eval 'db.getSiblingDB("${name}").dropDatabase()'`,
            ],
        }
    }
    if (engine === 'mysql' || engine === 'mariadb') {
        const name = safeMongoName(databaseName)
        const root = mysqlRootEnv(engine)
        return {
            cmd: [
                'sh',
                '-c',
                `set -e; ${mysqlClient(engine)} -u root -p"$${root}" -e "DROP DATABASE IF EXISTS ${name}"`,
            ],
        }
    }
    const quoted = quoteBranchDatabaseName(databaseName)
    const literal = databaseName
    return {
        cmd: PSQL_MAINTENANCE,
        input:
            `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${literal}' AND pid <> pg_backend_pid();\n` +
            `DROP DATABASE IF EXISTS ${quoted} WITH (FORCE);`,
    }
}

/**
 * A real data copy: `pg_dump -Fc` to a file, then `pg_restore` into the new
 * database. The dump goes to a file first so a failed/half dump leaves a
 * non-zero exit instead of a successful-looking truncated pipe. `$POSTGRES_DB`
 * is the source instance's own database; a clone names the branch database.
 */
export function branchLiveCopyCommand(
    source: 'container-default' | { readonly databaseName: string },
    targetDatabaseName: string,
    options: {
        readonly engine?: ManagedDatabaseEngine
        readonly sourceDatabaseName?: string
    } = {}
): string[] {
    const engine = options.engine ?? 'postgres'
    const targetName = safeMongoName(targetDatabaseName)
    /**
     * Per-branch dump path: two concurrent branch creations on the SAME source
     * container must not share (and trap-delete) one temporary file. The target
     * name is validated to `[a-z_][a-z0-9_]*`, so it is safe in the path.
     */
    const dumpPath = `/tmp/deployer-branch-${targetName}.dump`
    if (engine === 'mysql' || engine === 'mariadb') {
        const client = mysqlClient(engine)
        const dumpTool = engine === 'mysql' ? 'mysqldump' : 'mariadb-dump'
        const root = mysqlRootEnv(engine)
        const sourceName =
            source === 'container-default'
                ? `"$${engine === 'mysql' ? 'MYSQL_DATABASE' : 'MARIADB_DATABASE'}"`
                : `"${safeMongoName(source.databaseName)}"`
        const target = targetName
        return [
            'sh',
            '-c',
            `set -e; dump=${dumpPath}; trap 'rm -f "$dump"' EXIT; ${dumpTool} --single-transaction -u root -p"$${root}" ${sourceName} > "$dump"; ${client} -u root -p"$${root}" ${target} < "$dump"`,
        ]
    }
    if (engine === 'mongodb') {
        const sourceName =
            source === 'container-default'
                ? `"$MONGO_INITDB_DATABASE"`
                : `"${safeMongoName(source.databaseName)}"`
        const script =
            `set -e; dump=${dumpPath}; trap 'rm -f "$dump"' EXIT; src=${sourceName}; ` +
            `mongodump ${mongoAuth()} --db "$src" --archive="$dump"; ` +
            `mongorestore ${mongoAuth()} --archive="$dump" --drop --nsInclude="$src.*" --nsFrom="$src.*" --nsTo="${targetName}.*"`
        return ['sh', '-c', script]
    }
    const target = quoteBranchDatabaseName(targetDatabaseName)
    const sourceExpression =
        source === 'container-default'
            ? '"$POSTGRES_DB"'
            : quoteBranchDatabaseName(source.databaseName)
    return [
        'sh',
        '-c',
        `set -e; dump=${dumpPath}; trap 'rm -f "$dump"' EXIT; pg_dump -U "$POSTGRES_USER" --no-owner --no-privileges -Fc -d ${sourceExpression} > "$dump"; pg_restore -U "$POSTGRES_USER" --no-owner --no-privileges --exit-on-error -d ${target} "$dump"`,
    ]
}

/**
 * Restore a completed artifact from base64 stdin into the branch database.
 * `--exit-on-error` / `--stopOnError` make a partially restorable artifact
 * fail the branch instead of recording a misleading `ready` row.
 */
export function branchBackupRestoreCommand(
    databaseName: string,
    options: {
        readonly engine?: ManagedDatabaseEngine
        readonly sourceDatabaseName?: string
    } = {}
): string[] {
    const engine = options.engine ?? 'postgres'
    const targetName = safeMongoName(databaseName)
    if (engine === 'mysql' || engine === 'mariadb') {
        const client = mysqlClient(engine)
        const root = mysqlRootEnv(engine)
        return [
            'sh',
            '-c',
            `set -e; base64 -d | ${client} -u root -p"$${root}" "${targetName}"`,
        ]
    }
    if (engine === 'mongodb') {
        const sourceName = safeMongoName(options.sourceDatabaseName ?? '')
        return [
            'sh',
            '-c',
            `set -e; f=/tmp/deployer-branch-restore-${targetName}.archive; trap 'rm -f "$f"' EXIT; base64 -d > "$f"; mongorestore ${mongoAuth()} --archive="$f" --drop --stopOnError --nsInclude="${sourceName}.*" --nsFrom="${sourceName}.*" --nsTo="${targetName}.*"`,
        ]
    }
    return [
        'sh',
        '-c',
        `base64 -d | pg_restore -U "$POSTGRES_USER" --no-owner --no-privileges --exit-on-error -d ${quoteBranchDatabaseName(databaseName)}`,
    ]
}

/**
 * Confirm the database exists and accepts a query, then print its size. A
 * non-zero exit is the only path out; the last line is the numeric size.
 */
export function branchVerifyCommand(
    databaseName: string,
    engine: ManagedDatabaseEngine = 'postgres'
): string[] {
    const literal = databaseName
    if (engine === 'mysql' || engine === 'mariadb') {
        const name = safeMongoName(databaseName)
        const client = mysqlClient(engine)
        const root = mysqlRootEnv(engine)
        return [
            'sh',
            '-c',
            `set -e; c=$(${client} -u root -p"$${root}" -N -B -e "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name='${name}'"); test "$c" = "1"; ${client} -u root -p"$${root}" -N -B -e "SELECT COALESCE(SUM(data_length+index_length),0) FROM information_schema.tables WHERE table_schema='${name}'"`,
        ]
    }
    if (engine === 'mongodb') {
        const name = safeMongoName(databaseName)
        return [
            'sh',
            '-c',
            `mongosh --quiet ${mongoAuth()} --eval 'const d=db.getSiblingDB("${name}"); print(d.stats().dataSize)'`,
        ]
    }
    const quoted = quoteBranchDatabaseName(databaseName)
    return [
        'sh',
        '-c',
        `set -e; psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -tAc "SELECT 1 FROM pg_database WHERE datname = '${literal}'" | grep -qx 1; psql -U "$POSTGRES_USER" -d ${quoted} -v ON_ERROR_STOP=1 -tAc "SELECT 1" | grep -qx 1; psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -tAc "SELECT pg_database_size('${literal}')"`,
    ]
}

/** The last non-empty output line from {@link branchVerifyCommand}, or null. */
export function parseBranchDatabaseSize(output: string): number | null {
    const lines = output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
    const last = lines.at(-1)
    if (last === undefined) return null
    const size = Number(last)
    return Number.isSafeInteger(size) && size >= 0 ? size : null
}

/** Keep a failure sentence safe and bounded before it becomes `last_error`. */
export function safeBranchError(reason: unknown): string {
    const text = reason instanceof Error ? reason.message : String(reason)
    const redacted = text
        .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, 'postgresql://<redacted>')
        .replace(/mongodb(?:\+srv)?:\/\/[^\s]+/gi, 'mongodb://<redacted>')
        .replace(/(password|secret|token|key)\s*=\s*[^\s;]+/gi, '$1=<redacted>')
        .replace(
            /--(?:password|username)\s+\S+/gi,
            (match) => `${match.split(/\s/)[0] ?? match} <redacted>`
        )
    return redacted.slice(0, MAX_ERROR_LENGTH)
}

/** Default 60 s; the configured value is clamped so a typo cannot busy-loop. */
export function branchSweepIntervalSeconds(
    raw: string | undefined,
    fallback = 60
): number {
    if (raw === undefined || raw.trim() === '') return fallback
    const value = Number(raw)
    if (!Number.isInteger(value) || value < 5) return fallback
    return Math.min(value, 3600)
}
