import { randomUUID } from 'node:crypto'
import {
    mkdir,
    readFile,
    readdir,
    rename,
    unlink,
    writeFile,
} from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { ManagedDatabaseEngine } from '@deployer/contracts-entities'
import type {
    DatabaseImportExecution,
    DatabaseImportMode,
    DatabaseImportStatus,
} from '@deployer/runtime-contracts'

import { RuntimeConflict, RuntimeNotFound } from '../../../core/runtime.errors'

export interface DatabaseImportStoreOptions {
    /** Overridable in a spec; defaults to `DATABASE_IMPORT_DIR` or `storage/imports`. */
    readonly root?: string
    readonly now?: () => Date
    readonly generateId?: () => string
}

export type DatabaseImportStoreShape = DatabaseImportStoreImpl

/** The sentence a running row gets when the process that owned it is gone. */
export const DATABASE_IMPORT_INTERRUPTED =
    'The runtime stopped before the import finished. Start the import again.'

interface StoredImportExecution {
    readonly id: string
    readonly databaseId: string
    readonly engine: ManagedDatabaseEngine
    readonly filename: string
    readonly sizeBytes: number
    readonly mode: DatabaseImportMode
    readonly status: DatabaseImportStatus
    readonly startedAt: string
    readonly finishedAt: string | null
    readonly error: string | null
    /** The client retry key, or null for a one-off request. */
    readonly idempotencyKey: string | null
}

function defaultImportRoot(): string {
    // eslint-disable-next-line turbo/no-undeclared-env-vars
    const configured = process.env.DATABASE_IMPORT_DIR
    return resolve(configured ?? join(process.cwd(), 'storage', 'imports'))
}

function reasonOf(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}

function isEngine(value: unknown): value is ManagedDatabaseEngine {
    return (
        value === 'postgres' ||
        value === 'mysql' ||
        value === 'mariadb' ||
        value === 'mongodb' ||
        value === 'redis'
    )
}

function isStatus(value: unknown): value is DatabaseImportStatus {
    return value === 'running' || value === 'succeeded' || value === 'failed'
}

function isMode(value: unknown): value is DatabaseImportMode {
    return value === 'append' || value === 'replace'
}

function parseExecution(value: unknown): DatabaseImportExecution | null {
    if (typeof value !== 'object' || value === null) return null
    const row = value as Record<string, unknown>
    if (
        typeof row.id !== 'string' ||
        typeof row.databaseId !== 'string' ||
        typeof row.filename !== 'string' ||
        typeof row.sizeBytes !== 'number' ||
        typeof row.startedAt !== 'string' ||
        !isEngine(row.engine) ||
        !isStatus(row.status) ||
        !isMode(row.mode)
    ) {
        return null
    }
    const startedAt = new Date(row.startedAt)
    if (Number.isNaN(startedAt.getTime())) return null
    const finishedAt =
        typeof row.finishedAt === 'string' ? new Date(row.finishedAt) : null
    if (finishedAt !== null && Number.isNaN(finishedAt.getTime())) return null
    return {
        id: row.id,
        databaseId: row.databaseId,
        engine: row.engine,
        filename: row.filename,
        sizeBytes: row.sizeBytes,
        mode: row.mode,
        status: row.status,
        startedAt,
        finishedAt,
        error: typeof row.error === 'string' ? row.error : null,
        // Rows written before the key existed simply have no retry identity.
        idempotencyKey:
            typeof row.idempotencyKey === 'string' ? row.idempotencyKey : null,
    }
}

function toStored(execution: DatabaseImportExecution): StoredImportExecution {
    return {
        id: execution.id,
        databaseId: execution.databaseId,
        engine: execution.engine,
        filename: execution.filename,
        sizeBytes: execution.sizeBytes,
        mode: execution.mode,
        status: execution.status,
        startedAt: execution.startedAt.toISOString(),
        finishedAt: execution.finishedAt?.toISOString() ?? null,
        error: execution.error,
        idempotencyKey: execution.idempotencyKey,
    }
}

/**
 * A small file-backed ledger for dump imports (FEAT-007, phase 1).
 *
 * A dump import is not a backup: it has no artifact, no retention policy and no
 * schedule, so it deliberately does not share `database_backup_executions`.
 * Writing a new table would need a global migration and an ownership claim; the
 * runtime already owns a durable local directory for backups, and one JSON file
 * per execution is enough for the only query the screen needs (this database's
 * recent imports). The row holds status, size, timestamps, mode and a bounded
 * error sentence — never the dump, a statement from it, or a credential.
 */
export class DatabaseImportStoreImpl {
    private readonly root: string
    private readonly now: () => Date
    private readonly generateId: () => string

    constructor(options: DatabaseImportStoreOptions = {}) {
        this.root = resolve(options.root ?? defaultImportRoot())
        this.now = options.now ?? (() => new Date())
        this.generateId = options.generateId ?? (() => randomUUID())
    }

    private pathFor(id: string): string {
        return join(this.root, `${id}.json`)
    }

    private write(execution: DatabaseImportExecution) {
        return Effect.gen({ self: this }, function* () {
            yield* fromAbortable(
                async (signal) => {
                    signal.throwIfAborted()
                    await mkdir(this.root, { recursive: true, mode: 0o700 })
                    const target = this.pathFor(execution.id)
                    const temporary = `${target}.${randomUUID()}.tmp`
                    try {
                        await writeFile(
                            temporary,
                            `${JSON.stringify(toStored(execution))}\n`,
                            { mode: 0o600, signal }
                        )
                        // `rename` has no AbortSignal, so cancellation is only
                        // observed at the boundary: before the call starts.
                        signal.throwIfAborted()
                        await rename(temporary, target)
                    } finally {
                        await unlink(temporary).catch(() => undefined)
                    }
                },
                (cause) =>
                    new RuntimeConflict({
                        reason: `The import execution could not be recorded: ${reasonOf(cause)}`,
                    })
            )
        })
    }

    read(id: string) {
        return Effect.gen({ self: this }, function* () {
            const contents = yield* fromAbortable(
                (signal) =>
                    readFile(this.pathFor(id), { encoding: 'utf8', signal }),
                (cause) =>
                    new RuntimeConflict({
                        reason: `The import execution could not be read: ${reasonOf(cause)}`,
                    })
            ).pipe(
                Effect.catch((cause) =>
                    cause.reason.includes('ENOENT')
                        ? Effect.succeed(null)
                        : Effect.fail(cause)
                )
            )
            if (contents === null) return null
            try {
                return parseExecution(JSON.parse(contents) as unknown)
            } catch {
                return null
            }
        })
    }

    /** The ledger files in the store, or an empty list when the directory does not exist yet. */
    private files() {
        return fromAbortable(
            async (signal) => {
                // `readdir` has no AbortSignal option, so cancellation is only
                // observed at the boundary: before the call and after it returns.
                signal.throwIfAborted()
                let names: string[]
                try {
                    names = await readdir(this.root)
                } catch (cause) {
                    if (
                        cause instanceof Error &&
                        'code' in cause &&
                        cause.code === 'ENOENT'
                    ) {
                        return []
                    }
                    throw cause
                }
                signal.throwIfAborted()
                return names
            },
            (cause) =>
                new RuntimeConflict({
                    reason: `The import history could not be read: ${reasonOf(cause)}`,
                })
        )
    }

    start(input: {
        readonly databaseId: string
        readonly engine: ManagedDatabaseEngine
        readonly filename: string
        readonly sizeBytes: number
        readonly mode: DatabaseImportMode
        readonly idempotencyKey?: string | null
    }) {
        return Effect.gen({ self: this }, function* () {
            const execution: DatabaseImportExecution = {
                id: this.generateId(),
                databaseId: input.databaseId,
                engine: input.engine,
                filename: input.filename,
                sizeBytes: input.sizeBytes,
                mode: input.mode,
                status: 'running',
                startedAt: this.now(),
                finishedAt: null,
                error: null,
                idempotencyKey: input.idempotencyKey ?? null,
            }
            yield* this.write(execution)
            return execution
        })
    }

    /**
     * The first row accepted for a client retry key. Scoped to the database so
     * the same key on two databases cannot return another database's history.
     */
    findByIdempotencyKey(databaseId: string, key: string) {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* this.list(databaseId, 1_000)
            return (
                rows.find((execution) => execution.idempotencyKey === key) ??
                null
            )
        })
    }

    /** Rows still marked `running`; the boot cleanup reads container/volume names from them. */
    listRunning() {
        return Effect.gen({ self: this }, function* () {
            const names = yield* this.files()
            const executions: DatabaseImportExecution[] = []
            for (const name of names) {
                if (!name.endsWith('.json')) continue
                const raw = yield* fromAbortable(
                    (signal) =>
                        readFile(join(this.root, name), {
                            encoding: 'utf8',
                            signal,
                        }),
                    () => null
                ).pipe(Effect.catch(() => Effect.succeed(null)))
                if (raw === null) continue
                let parsed: unknown
                try {
                    parsed = JSON.parse(raw)
                } catch {
                    continue
                }
                const execution = parseExecution(parsed)
                if (execution?.status === 'running') {
                    executions.push(execution)
                }
            }
            return executions
        })
    }

    finish(
        id: string,
        result: {
            readonly status: 'succeeded' | 'failed'
            readonly error?: string | null
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const current = yield* this.read(id)
            if (current === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Import execution "${id}" was not found`,
                    })
                )
            }
            const updated: DatabaseImportExecution = {
                ...current,
                status: result.status,
                finishedAt: this.now(),
                error: result.error ?? null,
            }
            yield* this.write(updated)
            return updated
        })
    }

    /**
     * Mark every `running` row failed. A runtime process that stops cannot run
     * an in-process finalizer, so the next boot is the only place that can turn
     * the previous process's abandoned rows into terminal history.
     */
    reapRunning(error = DATABASE_IMPORT_INTERRUPTED) {
        return Effect.gen({ self: this }, function* () {
            const names = yield* this.files()
            let reaped = 0
            for (const name of names) {
                if (!name.endsWith('.json')) continue
                const raw = yield* fromAbortable(
                    (signal) =>
                        readFile(join(this.root, name), {
                            encoding: 'utf8',
                            signal,
                        }),
                    () => null
                ).pipe(Effect.catch(() => Effect.succeed(null)))
                if (raw === null) continue
                let parsed: unknown
                try {
                    parsed = JSON.parse(raw)
                } catch {
                    continue
                }
                const execution = parseExecution(parsed)
                if (execution?.status !== 'running') continue
                yield* this.write({
                    ...execution,
                    status: 'failed',
                    finishedAt: this.now(),
                    error,
                })
                reaped += 1
            }
            return reaped
        })
    }

    list(databaseId: string, limit = 20) {
        return Effect.gen({ self: this }, function* () {
            const names = yield* this.files()

            const executions: DatabaseImportExecution[] = []
            for (const name of names) {
                if (!name.endsWith('.json')) continue
                const raw = yield* fromAbortable(
                    (signal) =>
                        readFile(join(this.root, name), {
                            encoding: 'utf8',
                            signal,
                        }),
                    () => null
                ).pipe(Effect.catch(() => Effect.succeed(null)))
                if (raw === null) continue
                let parsed: unknown
                try {
                    parsed = JSON.parse(raw)
                } catch {
                    continue
                }
                const execution = parseExecution(parsed)
                if (execution?.databaseId !== databaseId) {
                    continue
                }
                executions.push(execution)
            }

            return executions
                .sort(
                    (left, right) =>
                        right.startedAt.getTime() - left.startedAt.getTime()
                )
                .slice(0, limit)
        })
    }
}

export class DatabaseImportStore extends Context.Service<
    DatabaseImportStore,
    DatabaseImportStoreShape
>()('runtime/DatabaseImportStore') {
    static readonly live = DatabaseImportStoreImpl
}
