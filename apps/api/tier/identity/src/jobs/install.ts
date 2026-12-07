/**
 * First-install job: global migrations, then the first super-admin.
 *
 * Run in a one-shot container from the identity image (`bun run provision`). No Nest, no HTTP server, no gate.
 * Input comes ONLY from environment variables (never argv, which shows up in process listings). Output is the JSON
 * Lines protocol of `install-protocol.ts` on stdout; diagnostics go to stderr. Exit 0 only after `done`.
 *
 * Neither the admin password nor the database credentials ever reach an output: every message passes `redact`.
 */

import { emit } from './install-protocol'

import type {
    InstallEvent,
    InstallStepId,
    InstallStepStatus,
} from './install-protocol'

export type InstallInput = {
    readonly databaseUrl: string
    readonly adminName: string
    readonly adminEmail: string
    readonly adminPassword: string
    /** `undefined` means the folder exported by `@deployer/nest-schema`. */
    readonly migrationsDir: string | undefined
}

export type EnvParseResult =
    | { readonly ok: true; readonly input: InstallInput }
    | { readonly ok: false; readonly problems: readonly string[] }

type Env = Readonly<Record<string, string | undefined>>

/**
 * Validate the environment. Problems name the VARIABLE, never its value.
 */
export function parseInstallEnv(env: Env): EnvParseResult {
    const problems: string[] = []
    const required = (name: string): string => {
        const value = env[name]?.trim() ?? ''
        if (value.length === 0) problems.push(`${name} is required`)
        return value
    }

    const databaseUrl = required('INSTALL_DATABASE_URL')
    if (databaseUrl.length > 0 && !/^postgres(ql)?:\/\//i.test(databaseUrl)) {
        problems.push('INSTALL_DATABASE_URL must be a postgresql:// URL')
    }
    const adminName = required('INSTALL_ADMIN_NAME')
    const adminEmail = required('INSTALL_ADMIN_EMAIL')
    if (adminEmail.length > 0 && !/^[^\s@]+@[^\s@]+$/.test(adminEmail)) {
        problems.push('INSTALL_ADMIN_EMAIL must be an email address')
    }
    // The password is taken as given (no trimming): whitespace may be part of it.
    const adminPassword = env.INSTALL_ADMIN_PASSWORD ?? ''
    if (adminPassword.length === 0) {
        problems.push('INSTALL_ADMIN_PASSWORD is required')
    }
    const dir = env.GLOBAL_MIGRATIONS_DIR?.trim()

    if (problems.length > 0) return { ok: false, problems }
    return {
        ok: true,
        input: {
            databaseUrl,
            adminName,
            adminEmail,
            adminPassword,
            migrationsDir: dir === undefined || dir === '' ? undefined : dir,
        },
    }
}

/** Replace every secret and every `://user:pass@` credential in `text`. */
export function redact(text: string, secrets: readonly string[]): string {
    let out = text.replace(/:\/\/[^/\s@]*@/g, '://***@')
    for (const secret of secrets) {
        if (secret.length > 0) out = out.split(secret).join('***')
    }
    return out
}

/** What the database looks like before the install touches it. */
export type DatabaseState = {
    /** Base tables in schema `public`. */
    readonly tables: readonly string[]
    /** The migration bookkeeping table exists (in `public` or in drizzle's own schema). */
    readonly migrated: boolean
    /** An account with the admin's email already exists. */
    readonly adminExists: boolean
}

/** The database operations the plan needs, injected so the plan is testable without a database. */
export type InstallOps = {
    /**
     * Take the platform's bootstrap lock and return how to release it. The API tier runs its own
     * boot-time migrations under the SAME lock, so without this the job and a booting API race on the
     * same DDL (the loser fails with "relation already exists"). Optional so a plan can be specified
     * without a database.
     */
    readonly lock?: () => Promise<() => Promise<void>>
    readonly inspect: (email: string) => Promise<DatabaseState>
    readonly runMigrations: (migrationsDir: string | undefined) => Promise<void>
    /** `existed` when the email was already registered. */
    readonly seedAdmin: (input: InstallInput) => Promise<'created' | 'existed'>
}

export type InstallResult =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly stepId: InstallStepId
          readonly reason: string
      }

/**
 * The text of a caught value. A driver may throw a plain object (`pg`'s errors carry a `code`),
 * so JSON is used before the base `Object#toString`, which would print `[object Object]`.
 */
function causeText(value: unknown): string {
    if (typeof value === 'string') return value
    try {
        // `JSON.stringify` returns `undefined` at runtime for a function or a symbol even though
        // its declaration says `string`, so it is read as `unknown`.
        const json: unknown = JSON.stringify(value)
        return typeof json === 'string' ? json : `[${typeof value}]`
    } catch {
        return `[unserialisable ${typeof value}]`
    }
}

/**
 * An error with the database's own message attached. A driver wraps the real cause ("relation
 * \"account\" already exists") inside a message that is only the failed SQL, so the cause chain is
 * walked (a few levels, de-duplicated) and appended: the person reading the failure needs the reason,
 * not just the statement. The caller redacts the result.
 */
export function describeError(error: unknown): string {
    const parts: string[] = []
    let current: unknown = error
    for (
        let depth = 0;
        depth < 4 && current !== undefined && current !== null;
        depth += 1
    ) {
        const text =
            current instanceof Error ? current.message : causeText(current)
        if (text !== '' && !parts.includes(text)) parts.push(text)
        current =
            current instanceof Error
                ? (current as { cause?: unknown }).cause
                : undefined
    }
    if (parts.length === 0) return 'Unknown error'
    const [head, ...causes] = parts
    return causes.length === 0
        ? (head ?? '')
        : `${head ?? ''} (cause: ${causes.join(' <- ')})`
}

/**
 * The plan, in order: ensure_empty, run_migrations, seed_initial_data.
 *
 * - empty database: all three run.
 * - non-empty, migrated by us, admin present: all three are `skipped`, exit 0.
 * - non-empty, migrated, admin missing (an earlier run died halfway): ensure_empty is `skipped`, the rest run.
 * - non-empty and never migrated by us: `ensure_empty` fails.
 *
 * Every message is redacted. Returns instead of throwing; the caller maps it to the exit code.
 */
export async function runInstall(
    ops: InstallOps,
    input: InstallInput,
    out: (event: InstallEvent) => void
): Promise<InstallResult> {
    if (ops.lock === undefined) return runPlan(ops, input, out)

    out({
        type: 'log',
        stepId: 'ensure_empty',
        line: 'Taking the bootstrap lock (the API tier migrates under the same one)…',
    })
    let release: () => Promise<void>
    try {
        release = await ops.lock()
    } catch (error: unknown) {
        const reason = redact(describeError(error), [
            input.adminPassword,
            input.databaseUrl,
        ])
        out({
            type: 'step',
            id: 'ensure_empty',
            status: 'failed',
            detail: reason,
        })
        return { ok: false, stepId: 'ensure_empty', reason }
    }
    try {
        return await runPlan(ops, input, out)
    } finally {
        // A lost unlock only lasts as long as the session, which ends with the process.
        await release().catch(() => undefined)
    }
}

async function runPlan(
    ops: InstallOps,
    input: InstallInput,
    out: (event: InstallEvent) => void
): Promise<InstallResult> {
    const secrets = [input.adminPassword, input.databaseUrl]
    const say = (text: string): string => redact(text, secrets)
    const step = (
        id: InstallStepId,
        status: InstallStepStatus,
        detail?: string
    ): void => {
        out(
            detail === undefined
                ? { type: 'step', id, status }
                : { type: 'step', id, status, detail: say(detail) }
        )
    }
    const fail = (id: InstallStepId, error: unknown): InstallResult => {
        const reason = say(describeError(error))
        step(id, 'failed', reason)
        return { ok: false, stepId: id, reason }
    }

    let state: DatabaseState
    step('ensure_empty', 'in_progress')
    try {
        state = await ops.inspect(input.adminEmail)
    } catch (error: unknown) {
        return fail('ensure_empty', error)
    }

    const installed = state.tables.length > 0
    if (installed && !state.migrated) {
        return fail(
            'ensure_empty',
            `Database is not empty and was not migrated by this installer (found ${String(state.tables.length)} tables in schema public)`
        )
    }
    if (!installed) {
        step('ensure_empty', 'completed', 'Database is empty')
    } else {
        step('ensure_empty', 'skipped', 'Database is already initialized')
    }

    if (installed && state.adminExists) {
        step('run_migrations', 'skipped', 'Already migrated')
        step('seed_initial_data', 'skipped', 'Admin account already exists')
        out({ type: 'done' })
        return { ok: true }
    }

    step('run_migrations', 'in_progress')
    try {
        await ops.runMigrations(input.migrationsDir)
    } catch (error: unknown) {
        return fail('run_migrations', error)
    }
    step('run_migrations', 'completed')

    step('seed_initial_data', 'in_progress')
    try {
        const outcome = await ops.seedAdmin(input)
        if (outcome === 'existed') {
            step('seed_initial_data', 'skipped', 'Admin account already exists')
        } else {
            step('seed_initial_data', 'completed', 'Super-admin created')
        }
    } catch (error: unknown) {
        return fail('seed_initial_data', error)
    }

    out({ type: 'done' })
    return { ok: true }
}

/** The API tier's bootstrap advisory lock key (`BootstrapAdvisoryLockService`). Keep them equal. */
const BOOTSTRAP_LOCK_CLASS = 0x0001_5eed
const BOOTSTRAP_LOCK_OBJECT = 1
const LOCK_WAIT_MS = 120_000
const LOCK_POLL_MS = 500

/** Wire the real operations over a `pg` pool. Heavy imports are lazy so the pure parts above load without them. */
async function realOps(pool: import('pg').Pool): Promise<InstallOps> {
    const { drizzle } = await import('drizzle-orm/node-postgres')
    const { defineRelations } = await import('drizzle-orm')
    const globalSchema = await import('@deployer/nest-schema/global')
    const { applyGlobalMigrations } =
        await import('@deployer/shared/core/modules/database/migrations/global-migrations')
    const { ensureDefaultAdmin } =
        await import('@deployer/shared/core/admin-bootstrap/default-admin.bootstrap')

    return {
        lock: async () => {
            // The key the API tier's bootstrap takes (`BootstrapAdvisoryLockService`:
            // class 0x00015eed, object 1). A SESSION lock, so it needs its own connection held to the
            // end. The API uses the try variant and skips when it loses; this job must be the one to
            // finish, so it polls for the lock instead of skipping.
            const client = await pool.connect()
            const deadline = Date.now() + LOCK_WAIT_MS
            for (;;) {
                const result = await client.query<{ locked: boolean }>(
                    'SELECT pg_try_advisory_lock($1, $2) AS locked',
                    [BOOTSTRAP_LOCK_CLASS, BOOTSTRAP_LOCK_OBJECT]
                )
                if (result.rows[0]?.locked === true) break
                if (Date.now() > deadline) {
                    client.release()
                    throw new Error(
                        `Another process held the bootstrap lock for ${String(LOCK_WAIT_MS / 1000)} seconds`
                    )
                }
                await new Promise((resolve) =>
                    setTimeout(resolve, LOCK_POLL_MS)
                )
            }
            return async () => {
                try {
                    await client.query('SELECT pg_advisory_unlock($1, $2)', [
                        BOOTSTRAP_LOCK_CLASS,
                        BOOTSTRAP_LOCK_OBJECT,
                    ])
                } finally {
                    client.release()
                }
            }
        },
        inspect: async (email) => {
            const tables = await pool.query<{ table_name: string }>(
                `select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`
            )
            const names = tables.rows.map((row) => row.table_name)
            const journal = await pool.query(
                `select 1 from information_schema.tables where table_schema = 'drizzle' and table_name = '__drizzle_migrations'`
            )
            const migrated =
                journal.rows.length > 0 ||
                names.includes('__drizzle_migrations') ||
                names.includes('schema_version')
            let adminExists = false
            if (names.includes('user')) {
                const found = await pool.query(
                    `select 1 from "user" where email = $1 limit 1`,
                    [email]
                )
                adminExists = found.rows.length > 0
            }
            return { tables: names, migrated, adminExists }
        },
        runMigrations: async (dir) => {
            const migrationsFolder =
                dir ??
                (await import('@deployer/nest-schema')).GLOBAL_MIGRATIONS_DIR
            const db = drizzle({
                client: pool,
                relations: defineRelations(globalSchema),
            })
            await applyGlobalMigrations(db, { migrationsFolder })
        },
        seedAdmin: async (input) => {
            const result = await ensureDefaultAdmin(input.databaseUrl, {
                email: input.adminEmail,
                password: input.adminPassword,
                name: input.adminName,
            })
            if (result.outcome === 'failed') throw new Error(result.error)
            return result.outcome === 'created' || result.outcome === 'promoted'
                ? 'created'
                : 'existed'
        },
    }
}

async function main(): Promise<number> {
    const parsed = parseInstallEnv(process.env)
    if (!parsed.ok) {
        const reason = `Invalid environment: ${parsed.problems.join('; ')}`
        process.stderr.write(`${reason}\n`)
        emit({ type: 'failed', stepId: 'ensure_empty', reason })
        return 1
    }
    const { input } = parsed
    const secrets = [input.adminPassword, input.databaseUrl]

    let pool: import('pg').Pool | undefined
    try {
        const { registerSchemaCodecs } =
            await import('@deployer/shared/config/drizzle/schema-codecs')
        registerSchemaCodecs()
        const { Pool } = await import('pg')
        pool = new Pool({ connectionString: input.databaseUrl, max: 4 })
        // An idle-client error must not crash the process with an unredacted stack.
        pool.on('error', (error) => {
            process.stderr.write(`${redact(error.message, secrets)}\n`)
        })
        const ops = await realOps(pool)
        const result = await runInstall(ops, input, emit)
        if (!result.ok) {
            process.stderr.write(`${result.stepId}: ${result.reason}\n`)
            emit({
                type: 'failed',
                stepId: result.stepId,
                reason: result.reason,
            })
            return 1
        }
        return 0
    } catch (error: unknown) {
        // Setup failed before any step could report (codecs, import, pool).
        const reason = redact(
            error instanceof Error ? error.message : String(error),
            secrets
        )
        process.stderr.write(`${reason}\n`)
        emit({ type: 'failed', stepId: 'ensure_empty', reason })
        return 1
    } finally {
        await pool?.end().catch(() => undefined)
    }
}

if (import.meta.main) {
    void main().then((code) => {
        process.exitCode = code
    })
}
