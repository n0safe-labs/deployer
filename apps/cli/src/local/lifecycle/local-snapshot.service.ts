import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

import { Context, Effect } from 'effect'

import { CliError } from '../../runtime/output-errors/errors'

import { BackupGate, type BackupRecord } from './backup-gate'
import {
    CommandRunner,
    type CommandRunnerShape,
    type ProcessOutput,
} from '../install/install-preflight'
import { resolveBackupDir } from '../state/project-paths'

import type { CommandResult } from '../../runtime/output-errors/cli-output'

/**
 * Local verified snapshots for disaster recovery.
 *
 * `scripts/backup.sh` is the only snapshot writer and `scripts/restore.sh` the
 * only restorer; this service never reimplements either. What it adds is a
 * drill that proves a snapshot restores into a scratch Postgres and that the
 * recovered schema can answer the platform's first queries, and a restore that
 * refuses to run when that drill fails or when the snapshot was taken by a
 * newer schema than this checkout supports.
 */

export type SnapshotCheckOutcome = 'passed' | 'failed' | 'skipped'

export type SnapshotCheck = {
    readonly id: string
    readonly outcome: SnapshotCheckOutcome
    readonly detail: string
}

export type SnapshotSchema = {
    /** Applied migrations in the snapshot's `drizzle.__drizzle_migrations`. */
    readonly applied: number | null
    readonly latestMigrationAt: string | null
    /** Migration directories in this checkout; null when the checkout is absent. */
    readonly supported: number | null
}

export type SnapshotDrillResult = {
    readonly status: 'passed' | 'failed'
    readonly snapshot: string
    readonly checks: readonly SnapshotCheck[]
    readonly schema: SnapshotSchema
}

export type SnapshotRestoreResult = {
    readonly snapshot: string
    /** True only when the drill ran and passed before the destructive step. */
    readonly verified: boolean
    readonly schema: SnapshotSchema
    readonly restored: true
}

export type LocalSnapshotOptions = {
    readonly env: NodeJS.ProcessEnv
    readonly productRoot: string
    /** Injected for specs; defaults to the real process runner. */
    readonly runner?: CommandRunnerShape
    /** Milliseconds before a restore/drill script or container call is killed. */
    readonly timeoutMs?: number
    readonly readyAttempts?: number
    readonly retryDelayMs?: number
}

export type LocalSnapshotShape = {
    readonly backup: (input?: {
        readonly label?: string
    }) => Effect.Effect<CommandResult<BackupRecord>, CliError, BackupGate>
    readonly drill: (input?: {
        readonly snapshot?: string
    }) => Effect.Effect<CommandResult<SnapshotDrillResult>, CliError>
    readonly restore: (input: {
        readonly snapshot?: string
        readonly yes: boolean
        readonly stop?: boolean
        readonly skipDrill?: boolean
    }) => Effect.Effect<CommandResult<SnapshotRestoreResult>, CliError>
}

export const SNAPSHOT_TIMESTAMP_PATTERN = /^\d{8}T\d{6}Z(?:-|$)/

const DEFAULT_TIMEOUT_MS = 20 * 60_000
const DEFAULT_READY_ATTEMPTS = 90
const DEFAULT_RETRY_DELAY_MS = 1_000
const DEFAULT_PG_IMAGE = 'postgres:16-alpine'

function positiveInteger(value: string | undefined, fallback: number): number {
    const parsed = Number(value)
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

function firstLine(value: string): string {
    return (
        value
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find((line) => line.length > 0) ?? ''
    )
}

function outputDetail(output: ProcessOutput): string {
    return (
        firstLine(output.stderr) ||
        firstLine(output.stdout) ||
        (output.failure === 'missing'
            ? 'the command is not available'
            : output.failure === 'timeout'
              ? 'the command timed out'
              : `the command exited ${String(output.code)}`)
    )
}

/** The last value for `key` in `manifest.env` (restore.sh reads the same way). */
export function manifestValue(text: string, key: string): string | undefined {
    const pattern = new RegExp(
        `^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}=(.*)$`
    )
    let found: string | undefined
    for (const line of text.split(/\r?\n/)) {
        const match = pattern.exec(line.trim())
        if (match !== null) found = match[1]?.trim()
    }
    return found
}

/** Migration directories this checkout can apply; null when the checkout is absent. */
export function countSupportedMigrations(productRoot: string): number | null {
    const directory = join(
        productRoot,
        'packages',
        'nest',
        'schema',
        'migrations',
        'global'
    )
    if (!existsSync(directory)) return null
    try {
        return readdirSync(directory, { withFileTypes: true }).filter((entry) =>
            entry.isDirectory()
        ).length
    } catch {
        return null
    }
}

/** The newest timestamp-named snapshot under the backup root, or null. */
export function latestSnapshot(backupRoot: string): string | null {
    if (!existsSync(backupRoot)) return null
    const candidates = readdirSync(backupRoot, { withFileTypes: true })
        .filter(
            (entry) =>
                entry.isDirectory() &&
                SNAPSHOT_TIMESTAMP_PATTERN.test(entry.name)
        )
        .map((entry) => ({
            name: entry.name,
            path: join(backupRoot, entry.name),
        }))
        .filter(
            (entry) =>
                existsSync(join(entry.path, 'manifest.env')) &&
                existsSync(join(entry.path, 'SHA256SUMS'))
        )
        .sort((left, right) => {
            if (left.name === right.name) {
                return mtimeOf(right.path) - mtimeOf(left.path)
            }
            return right.name.localeCompare(left.name)
        })
    return candidates[0]?.path ?? null
}

function mtimeOf(path: string): number {
    try {
        return statSync(path).mtimeMs
    } catch {
        return 0
    }
}

function migrationTimestamp(value: string): string | null {
    const trimmed = value.trim()
    if (trimmed.length === 0) return null
    const numeric = Number(trimmed)
    if (Number.isFinite(numeric) && numeric > 0) {
        const date = new Date(numeric)
        return Number.isNaN(date.getTime()) ? null : date.toISOString()
    }
    const parsed = new Date(trimmed)
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

class LocalSnapshotImpl implements LocalSnapshotShape {
    private readonly options: LocalSnapshotOptions

    constructor(options: LocalSnapshotOptions) {
        this.options = options
    }

    backup(
        input: { readonly label?: string } = {}
    ): ReturnType<LocalSnapshotShape['backup']> {
        return Effect.gen(function* () {
            const gate = yield* BackupGate
            const record = yield* gate.run(
                input.label === undefined ? {} : { label: input.label }
            )
            return {
                data: record,
                human: `Snapshot ${record.path}\nCreated ${record.createdAt} · checksums verified · project ${record.project}`,
            }
        }).pipe(Effect.withSpan('cli.snapshot.backup'))
    }

    drill(
        input: { readonly snapshot?: string } = {}
    ): ReturnType<LocalSnapshotShape['drill']> {
        return Effect.gen({ self: this }, function* () {
            const snapshot = yield* this.resolveSnapshot(input.snapshot)
            const result = yield* this.runDrill(snapshot)
            return {
                data: result,
                human: renderDrill(result),
                ...(result.status === 'passed' ? {} : { exitCode: 4 as const }),
            }
        }).pipe(Effect.withSpan('cli.snapshot.drill'))
    }

    restore(input: {
        readonly snapshot?: string
        readonly yes: boolean
        readonly stop?: boolean
        readonly skipDrill?: boolean
    }): ReturnType<LocalSnapshotShape['restore']> {
        return Effect.gen({ self: this }, function* () {
            if (!input.yes) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'RESTORE_NOT_CONFIRMED',
                        exitCode: 2,
                        reason: "Restoring replaces this node's volumes and database and needs explicit confirmation.",
                        hint: 'Re-run with --yes after verifying the snapshot (`deployer drill <snapshot>`).',
                    })
                )
            }

            const snapshot = yield* this.resolveSnapshot(input.snapshot)
            const script = this.restoreScript()
            if (!existsSync(script)) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'SNAPSHOT_SCRIPT_UNAVAILABLE',
                        exitCode: 5,
                        reason: `No restore script at ${script}.`,
                        hint: 'Install the release checkout (which contains scripts/restore.sh) before restoring.',
                    })
                )
            }
            let drill: SnapshotDrillResult | undefined
            if (input.skipDrill !== true) {
                drill = yield* this.runDrill(snapshot)
                if (drill.status !== 'passed') {
                    return yield* Effect.fail(
                        new CliError({
                            code: 'RESTORE_DRILL_FAILED',
                            exitCode: 4,
                            reason: `The drill failed, so nothing was restored: ${failedDetail(drill)}`,
                            hint: 'The destructive step was not run. Fix or replace the snapshot, then retry.',
                            details: drill,
                        })
                    )
                }
                const { applied, supported } = drill.schema
                if (
                    applied !== null &&
                    supported !== null &&
                    applied > supported
                ) {
                    return yield* Effect.fail(
                        new CliError({
                            code: 'RESTORE_SCHEMA_TOO_NEW',
                            exitCode: 1,
                            reason: `The snapshot has ${String(applied)} applied migrations but this deployer supports ${String(supported)}; restoring a newer schema onto an older deployer is refused.`,
                            hint: 'Upgrade this deployer to a release that supports the snapshot, then retry. Nothing was restored.',
                            details: {
                                snapshot,
                                applied,
                                supported,
                            },
                        })
                    )
                }
            }

            const args = [
                script,
                snapshot,
                '--yes',
                ...(input.stop === true ? ['--stop'] : []),
            ]
            const output = yield* this.runner().run('bash', args, {
                cwd: this.options.productRoot,
                env: this.options.env,
                timeoutMs: this.timeoutMs(),
            })
            if (output.failure === 'missing') {
                return yield* Effect.fail(
                    new CliError({
                        code: 'SNAPSHOT_SCRIPT_UNAVAILABLE',
                        exitCode: 5,
                        reason: `No restore script at ${script}.`,
                        hint: 'Install the release checkout (which contains scripts/restore.sh) before restoring.',
                    })
                )
            }
            if (output.code !== 0) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'RESTORE_FAILED',
                        exitCode: 4,
                        reason: `scripts/restore.sh failed: ${outputDetail(output)}`,
                        hint: 'The snapshot is intact; inspect the output above and retry. Nothing else was changed by the CLI.',
                        details: {
                            snapshot,
                            exitCode: output.code,
                        },
                    })
                )
            }

            const supported = countSupportedMigrations(this.options.productRoot)
            const schema: SnapshotSchema = drill?.schema ?? {
                applied: null,
                latestMigrationAt: null,
                supported,
            }
            return {
                data: {
                    snapshot,
                    verified: drill !== undefined,
                    schema,
                    restored: true as const,
                },
                human: [
                    `Restored ${snapshot}`,
                    drill === undefined
                        ? 'The drill was skipped (--skip-drill); the snapshot was not re-verified.'
                        : `Drill passed · ${describeSchema(schema)}`,
                ].join('\n'),
            }
        }).pipe(Effect.withSpan('cli.snapshot.restore'))
    }

    private runDrill(
        snapshot: string
    ): Effect.Effect<SnapshotDrillResult, CliError> {
        return Effect.gen({ self: this }, function* () {
            const checks: SnapshotCheck[] = []
            const script = this.restoreScript()
            if (!existsSync(script)) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'SNAPSHOT_SCRIPT_UNAVAILABLE',
                        exitCode: 5,
                        reason: `No restore script at ${script}; a snapshot cannot be verified.`,
                        hint: 'Install the release checkout (which contains scripts/restore.sh) before drilling.',
                    })
                )
            }

            const verified = yield* this.runner().run(
                'bash',
                [script, snapshot, '--verify-only'],
                {
                    cwd: this.options.productRoot,
                    env: this.options.env,
                    timeoutMs: this.timeoutMs(),
                }
            )
            if (verified.failure === 'missing') {
                return yield* Effect.fail(
                    new CliError({
                        code: 'SNAPSHOT_SCRIPT_UNAVAILABLE',
                        exitCode: 5,
                        reason: 'bash is not available to run scripts/restore.sh.',
                    })
                )
            }
            if (verified.code !== 0) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'SNAPSHOT_VERIFY_FAILED',
                        exitCode: 4,
                        reason: `The snapshot failed verification: ${outputDetail(verified)}`,
                        hint: 'The checksums or manifest are damaged. Take a new snapshot with `deployer backup`; the destructive step was not run.',
                        details: { snapshot, exitCode: verified.code },
                    })
                )
            }
            checks.push({
                id: 'verify',
                outcome: 'passed',
                detail: 'checksums and manifest verified',
            })

            const manifestPath = join(snapshot, 'manifest.env')
            let manifest: string
            try {
                manifest = readFileSync(manifestPath, 'utf8')
            } catch {
                return yield* Effect.fail(
                    new CliError({
                        code: 'SNAPSHOT_INVALID',
                        exitCode: 4,
                        reason: `Cannot read ${manifestPath}.`,
                        hint: 'Point the command at a snapshot directory written by `deployer backup`.',
                    })
                )
            }
            const database = manifestValue(manifest, 'PG_DATABASE')
            const user = manifestValue(manifest, 'PG_USER')
            const dumpName = manifestValue(manifest, 'PG_DUMP')
            if (
                database === undefined ||
                user === undefined ||
                dumpName === undefined
            ) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'SNAPSHOT_INVALID',
                        exitCode: 4,
                        reason: `${manifestPath} is incomplete (PG_DATABASE/PG_USER/PG_DUMP).`,
                        hint: 'Take a new snapshot with `deployer backup`.',
                    })
                )
            }
            const image =
                manifestValue(manifest, 'PG_IMAGE') ?? DEFAULT_PG_IMAGE
            const dump = join(snapshot, dumpName)
            if (!existsSync(dump)) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'SNAPSHOT_INVALID',
                        exitCode: 4,
                        reason: `The dump named by the manifest is missing: ${dump}.`,
                        hint: 'The snapshot is incomplete; take a new one with `deployer backup`.',
                    })
                )
            }

            const container = `deployer-drill-${randomBytes(6).toString('hex')}`
            const password = randomBytes(24).toString('base64')
            const created = yield* this.runner().run(
                'docker',
                [
                    'run',
                    '-d',
                    '--name',
                    container,
                    '-e',
                    `POSTGRES_USER=${user}`,
                    '-e',
                    `POSTGRES_PASSWORD=${password}`,
                    '-e',
                    `POSTGRES_DB=${database}`,
                    image,
                ],
                {
                    cwd: this.options.productRoot,
                    env: this.options.env,
                    timeoutMs: this.timeoutMs(),
                }
            )
            if (created.failure === 'missing') {
                return yield* Effect.fail(
                    new CliError({
                        code: 'DOCKER_UNAVAILABLE',
                        exitCode: 5,
                        reason: 'The docker CLI is not available; a drill needs a scratch Postgres container.',
                        hint: 'Install Docker (or run the drill on a node that has it).',
                    })
                )
            }
            if (created.code !== 0) {
                checks.push({
                    id: 'temp-database',
                    outcome: 'failed',
                    detail: `${image} could not start: ${outputDetail(created)}`,
                })
                checks.push({
                    id: 'schema-supported',
                    ...this.supportedCheck(),
                })
                return finishDrill(snapshot, checks, this.unknownSchema())
            }

            const inspected = yield* Effect.gen({ self: this }, function* () {
                const ready = yield* this.waitForDatabase(
                    container,
                    user,
                    database
                )
                if (!ready.ok) {
                    checks.push({
                        id: 'temp-database',
                        outcome: 'failed',
                        detail: ready.detail,
                    })
                    return finishDrill(snapshot, checks, this.unknownSchema())
                }
                checks.push({
                    id: 'temp-database',
                    outcome: 'passed',
                    detail: `${image} accepted connections`,
                })

                const restoredDump = yield* this.runner().run(
                    'docker',
                    [
                        'exec',
                        '-i',
                        '-u',
                        'postgres',
                        container,
                        'pg_restore',
                        '-U',
                        user,
                        '-d',
                        database,
                        '--clean',
                        '--if-exists',
                    ],
                    {
                        cwd: this.options.productRoot,
                        env: this.options.env,
                        stdinFile: dump,
                        timeoutMs: this.timeoutMs(),
                    }
                )
                if (restoredDump.code !== 0) {
                    checks.push({
                        id: 'restore',
                        outcome: 'failed',
                        detail: `pg_restore failed: ${outputDetail(restoredDump)}`,
                    })
                    return finishDrill(snapshot, checks, this.unknownSchema())
                }
                checks.push({
                    id: 'restore',
                    outcome: 'passed',
                    detail: `pg_restore --clean --if-exists loaded ${dumpName}`,
                })

                const migrations = yield* this.query(
                    container,
                    user,
                    database,
                    'SELECT count(*) FROM drizzle.__drizzle_migrations'
                )
                const latestRow = yield* this.query(
                    container,
                    user,
                    database,
                    'SELECT max(created_at) FROM drizzle.__drizzle_migrations'
                )
                const applied =
                    migrations.ok && /^\d+$/.test(migrations.value.trim())
                        ? Number(migrations.value.trim())
                        : null
                const latest =
                    latestRow.ok && applied !== null && applied > 0
                        ? migrationTimestamp(latestRow.value)
                        : null
                checks.push({
                    id: 'schema-migrations',
                    outcome: migrations.ok ? 'passed' : 'failed',
                    detail: migrations.ok
                        ? `${String(applied ?? 0)} applied migrations${latest === null ? '' : `, latest ${latest}`}`
                        : migrations.detail,
                })

                const users = yield* this.query(
                    container,
                    user,
                    database,
                    'SELECT count(*) FROM "user"'
                )
                checks.push({
                    id: 'table-user',
                    outcome: users.ok ? 'passed' : 'failed',
                    detail: users.ok
                        ? `${users.value.trim()} rows`
                        : users.detail,
                })

                const projects = yield* this.query(
                    container,
                    user,
                    database,
                    'SELECT count(*) FROM projects'
                )
                checks.push({
                    id: 'table-projects',
                    outcome: projects.ok ? 'passed' : 'failed',
                    detail: projects.ok
                        ? `${projects.value.trim()} rows`
                        : projects.detail,
                })

                checks.push({
                    id: 'schema-supported',
                    ...this.supportedCheck(),
                })

                return finishDrill(snapshot, checks, {
                    applied,
                    latestMigrationAt: latest,
                    supported: countSupportedMigrations(
                        this.options.productRoot
                    ),
                })
            }).pipe(Effect.ensuring(this.removeContainer(container)))

            return inspected
        }).pipe(Effect.withSpan('cli.snapshot.drill'))
    }

    private waitForDatabase(
        container: string,
        user: string,
        database: string
    ): Effect.Effect<
        { readonly ok: true } | { readonly ok: false; readonly detail: string }
    > {
        return Effect.gen({ self: this }, function* () {
            let last = 'the temporary Postgres did not answer'
            for (
                let attempt = 0;
                attempt < this.readyAttempts();
                attempt += 1
            ) {
                const probe = yield* this.runner().run(
                    'docker',
                    [
                        'exec',
                        container,
                        'pg_isready',
                        '-U',
                        user,
                        '-d',
                        database,
                    ],
                    {
                        cwd: this.options.productRoot,
                        env: this.options.env,
                        timeoutMs: 15_000,
                    }
                )
                if (probe.code === 0) return { ok: true as const }
                last = outputDetail(probe)
                yield* Effect.sleep(this.retryDelayMs())
            }
            return {
                ok: false as const,
                detail: `the temporary Postgres did not become ready: ${last}`,
            }
        }).pipe(Effect.withSpan('cli.snapshot.ready'))
    }

    private query(
        container: string,
        user: string,
        database: string,
        sql: string
    ): Effect.Effect<
        | { readonly ok: true; readonly value: string }
        | {
              readonly ok: false
              readonly detail: string
          }
    > {
        return Effect.gen({ self: this }, function* () {
            const output = yield* this.runner().run(
                'docker',
                [
                    'exec',
                    container,
                    'psql',
                    '-U',
                    user,
                    '-d',
                    database,
                    '-A',
                    '-t',
                    '-c',
                    sql,
                ],
                {
                    cwd: this.options.productRoot,
                    env: this.options.env,
                    timeoutMs: this.timeoutMs(),
                }
            )
            if (output.code !== 0) {
                return { ok: false as const, detail: outputDetail(output) }
            }
            return { ok: true as const, value: output.stdout.trim() }
        }).pipe(Effect.withSpan('cli.snapshot.query'))
    }

    private unknownSchema(): SnapshotSchema {
        return {
            applied: null,
            latestMigrationAt: null,
            supported: countSupportedMigrations(this.options.productRoot),
        }
    }

    private supportedCheck(): {
        readonly outcome: SnapshotCheckOutcome
        readonly detail: string
    } {
        const supported = countSupportedMigrations(this.options.productRoot)
        if (supported === null) {
            return {
                outcome: 'skipped',
                detail: 'this install has no schema checkout, so the supported migration count cannot be compared',
            }
        }
        return {
            outcome: 'passed',
            detail: `${String(supported)} migrations in this checkout`,
        }
    }

    private removeContainer(container: string): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            yield* this.runner().run('docker', ['rm', '-f', container], {
                cwd: this.options.productRoot,
                env: this.options.env,
                timeoutMs: 60_000,
            })
        }).pipe(
            Effect.catchCause(() => Effect.void),
            Effect.withSpan('cli.snapshot.cleanup')
        )
    }

    private resolveSnapshot(
        reference: string | undefined
    ): Effect.Effect<string, CliError> {
        return Effect.gen({ self: this }, function* () {
            const backupRoot = resolveBackupDir(
                this.options.env,
                this.options.productRoot
            )
            if (reference === undefined || reference === 'latest') {
                const latest = latestSnapshot(backupRoot)
                if (latest === null) {
                    return yield* Effect.fail(
                        new CliError({
                            code: 'SNAPSHOT_NOT_FOUND',
                            exitCode: 1,
                            reason: `No timestamp-named snapshot under ${backupRoot}.`,
                            hint: 'Take one with `deployer backup`, or pass the snapshot directory explicitly.',
                        })
                    )
                }
                return latest
            }

            const path = isAbsolute(reference)
                ? reference
                : resolve(process.cwd(), reference)
            const isDirectory = (() => {
                try {
                    return statSync(path).isDirectory()
                } catch {
                    return false
                }
            })()
            if (!isDirectory) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'SNAPSHOT_NOT_FOUND',
                        exitCode: 1,
                        reason: `No snapshot directory at ${path}.`,
                        hint: 'Pass a directory written by `deployer backup`, or `latest`.',
                    })
                )
            }
            const missing = ['manifest.env', 'SHA256SUMS'].filter(
                (file) => !existsSync(join(path, file))
            )
            if (missing.length > 0) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'SNAPSHOT_INVALID',
                        exitCode: 4,
                        reason: `${path} is not a snapshot: ${missing.join(', ')} missing.`,
                        hint: 'Use a directory written by `deployer backup`.',
                    })
                )
            }
            return path
        }).pipe(Effect.withSpan('cli.snapshot.resolve'))
    }

    private restoreScript(): string {
        return join(this.options.productRoot, 'scripts', 'restore.sh')
    }

    private runner(): CommandRunnerShape {
        return this.options.runner ?? new CommandRunner.live()
    }

    private timeoutMs(): number {
        return (
            this.options.timeoutMs ??
            positiveInteger(
                this.options.env.DEPLOYER_SNAPSHOT_TIMEOUT_MS,
                DEFAULT_TIMEOUT_MS
            )
        )
    }

    private readyAttempts(): number {
        return this.options.readyAttempts ?? DEFAULT_READY_ATTEMPTS
    }

    private retryDelayMs(): number {
        return this.options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
    }
}

function finishDrill(
    snapshot: string,
    checks: readonly SnapshotCheck[],
    schema: SnapshotSchema
): SnapshotDrillResult {
    return {
        status: checks.some((check) => check.outcome === 'failed')
            ? 'failed'
            : 'passed',
        snapshot,
        checks,
        schema,
    }
}

function failedDetail(result: SnapshotDrillResult): string {
    const failed = result.checks.filter((check) => check.outcome === 'failed')
    return failed.length === 0
        ? 'a check failed'
        : failed.map((check) => `${check.id}: ${check.detail}`).join('; ')
}

function describeSchema(schema: SnapshotSchema): string {
    return [
        `applied ${schema.applied === null ? 'unknown' : String(schema.applied)}`,
        `supported ${schema.supported === null ? 'unknown (no checkout)' : String(schema.supported)}`,
        ...(schema.latestMigrationAt === null
            ? []
            : [`latest ${schema.latestMigrationAt}`]),
    ].join(' · ')
}

function renderDrill(result: SnapshotDrillResult): string {
    const lines = [`Snapshot ${result.snapshot}`, `Drill: ${result.status}`]
    for (const check of result.checks) {
        const mark =
            check.outcome === 'passed'
                ? '✓'
                : check.outcome === 'failed'
                  ? '✗'
                  : '-'
        lines.push(`${mark} ${check.id}: ${check.detail}`)
    }
    lines.push(`Schema: ${describeSchema(result.schema)}`)
    return lines.join('\n')
}

/** Local backup/drill/restore over the repository's own snapshot scripts. */
export class LocalSnapshotService extends Context.Service<
    LocalSnapshotService,
    LocalSnapshotShape
>()('cli/LocalSnapshotService') {
    static readonly live = LocalSnapshotImpl
}
