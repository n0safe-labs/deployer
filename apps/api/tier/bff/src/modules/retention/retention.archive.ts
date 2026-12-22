import { Context, Effect } from 'effect'

import {
    RUNTIME_LOG_ARCHIVE_DEPENDENCY,
    RUNTIME_LOG_ARCHIVE_MANUAL_PATH,
} from './retention.rules'

export const RUNTIME_LOG_ARCHIVE_DIR_ENV = 'RUNTIME_LOG_ARCHIVE_DIR'
export const RUNTIME_LOG_ARCHIVE_MAX_BATCH_LINES = 5_000

export type RuntimeLogArchiveRecord = {
    readonly id: string
    readonly organizationId: string | null
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly occurredAt: string
    readonly fingerprint: string
    readonly containerId: string
    readonly containerName: string
    readonly stream: string
    readonly level: string
    readonly message: string
    readonly source: string
}

export type RuntimeLogArchiveStatusView = {
    readonly available: boolean
    readonly dependency: string
    readonly manualPath: string
    readonly detail: string
}

export type RuntimeLogArchiveFailureCode =
    'unconfigured' | 'misconfigured' | 'write_failed'

export class RuntimeLogArchiveFailure extends Error {
    readonly code: RuntimeLogArchiveFailureCode
    readonly reason: string

    constructor(code: RuntimeLogArchiveFailureCode, reason: string) {
        super(reason)
        this.name = 'RuntimeLogArchiveFailure'
        this.code = code
        this.reason = reason
    }
}

export type RuntimeLogArchivePortShape = {
    readonly status: () => Effect.Effect<RuntimeLogArchiveStatusView>
    readonly append: (
        records: readonly RuntimeLogArchiveRecord[]
    ) => Effect.Effect<{ readonly appended: number }, RuntimeLogArchiveFailure>
}

/** Archive sink port; enforcement requires it only when archiveBeforeDelete is enabled. */
export class RuntimeLogArchivePort extends Context.Service<
    RuntimeLogArchivePort,
    RuntimeLogArchivePortShape
>()('bff/RuntimeLogArchivePort') {}

export type RuntimeLogArchiveOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly appendFile?: (
        path: string,
        data: string,
        options: { readonly encoding: 'utf8'; readonly flag: 'a' }
    ) => Promise<void>
    readonly mkdir?: (
        path: string,
        options: { readonly recursive: true }
    ) => Promise<string | undefined>
    readonly access?: (path: string, mode: number) => Promise<void>
}

function errorMessage(cause: unknown): string {
    if (cause instanceof Error) return cause.message
    return String(cause)
}

function safeFileSegment(value: string): string {
    return value.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)
}

function unavailableDetail(
    env: Readonly<Record<string, string | undefined>>
): string {
    const dir = env[RUNTIME_LOG_ARCHIVE_DIR_ENV]?.trim() ?? ''
    if (dir === '') {
        return `${RUNTIME_LOG_ARCHIVE_DIR_ENV} is not set.`
    }
    return `${RUNTIME_LOG_ARCHIVE_DIR_ENV} is not a writable directory: ${dir}`
}

export function createRuntimeLogArchivePort(
    options: RuntimeLogArchiveOptions = {}
): RuntimeLogArchivePortShape {
    const env = options.env ?? process.env
    const appendFile =
        options.appendFile ??
        (async (path, data, writeOptions) => {
            const { appendFile: nodeAppendFile } =
                await import('node:fs/promises')
            await nodeAppendFile(path, data, writeOptions)
        })
    const mkdir =
        options.mkdir ??
        (async (path, mkdirOptions) => {
            const { mkdir: nodeMkdir } = await import('node:fs/promises')
            return nodeMkdir(path, mkdirOptions)
        })
    const access =
        options.access ??
        (async (path, mode) => {
            const { access: nodeAccess } = await import('node:fs/promises')
            await nodeAccess(path, mode)
        })

    const resolveDir = (): string | null => {
        const dir = env[RUNTIME_LOG_ARCHIVE_DIR_ENV]?.trim() ?? ''
        return dir === '' ? null : dir
    }

    const status = (): Effect.Effect<RuntimeLogArchiveStatusView> =>
        Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const dir = resolveDir()
                if (dir === null) {
                    return {
                        available: false,
                        dependency: RUNTIME_LOG_ARCHIVE_DEPENDENCY,
                        manualPath: RUNTIME_LOG_ARCHIVE_MANUAL_PATH,
                        detail: unavailableDetail(env),
                    }
                }
                try {
                    await mkdir(dir, { recursive: true })
                    await access(dir, 2)
                    return {
                        available: true,
                        dependency: RUNTIME_LOG_ARCHIVE_DEPENDENCY,
                        manualPath: RUNTIME_LOG_ARCHIVE_MANUAL_PATH,
                        detail: `Archive directory ${dir} is writable.`,
                    }
                } catch (cause) {
                    return {
                        available: false,
                        dependency: RUNTIME_LOG_ARCHIVE_DEPENDENCY,
                        manualPath: RUNTIME_LOG_ARCHIVE_MANUAL_PATH,
                        detail: `${unavailableDetail(env)} (${errorMessage(cause)})`,
                    }
                }
            },
            catch: () => new Error('archive status failed'),
        }).pipe(
            Effect.catch(() =>
                Effect.succeed({
                    available: false,
                    dependency: RUNTIME_LOG_ARCHIVE_DEPENDENCY,
                    manualPath: RUNTIME_LOG_ARCHIVE_MANUAL_PATH,
                    detail: unavailableDetail(env),
                })
            )
        )

    const append = (
        records: readonly RuntimeLogArchiveRecord[]
    ): Effect.Effect<{ readonly appended: number }, RuntimeLogArchiveFailure> =>
        Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const dir = resolveDir()
                if (dir === null) {
                    throw new RuntimeLogArchiveFailure(
                        'unconfigured',
                        `${RUNTIME_LOG_ARCHIVE_DIR_ENV} is not set; archive sink ${RUNTIME_LOG_ARCHIVE_DEPENDENCY} is unavailable.`
                    )
                }
                if (records.length === 0) return { appended: 0 }
                if (records.length > RUNTIME_LOG_ARCHIVE_MAX_BATCH_LINES) {
                    throw new RuntimeLogArchiveFailure(
                        'write_failed',
                        `Archive batch of ${String(records.length)} lines exceeds the bounded maximum of ${String(RUNTIME_LOG_ARCHIVE_MAX_BATCH_LINES)}.`
                    )
                }
                const organizationId =
                    records[0]?.organizationId ?? 'unknown-org'
                const file = `${dir.replace(/\/+$/, '')}/runtime-logs-${safeFileSegment(organizationId)}.jsonl`
                const archivedAt = new Date().toISOString()
                const body = records
                    .map((record) => JSON.stringify({ archivedAt, ...record }))
                    .join('\n')
                try {
                    await mkdir(dir, { recursive: true })
                    await appendFile(file, `${body}\n`, {
                        encoding: 'utf8',
                        flag: 'a',
                    })
                } catch (cause) {
                    throw new RuntimeLogArchiveFailure(
                        'write_failed',
                        `Archive write to ${file} failed: ${errorMessage(cause)}`
                    )
                }
                return { appended: records.length }
            },
            catch: (cause) =>
                cause instanceof RuntimeLogArchiveFailure
                    ? cause
                    : new RuntimeLogArchiveFailure(
                          'write_failed',
                          errorMessage(cause)
                      ),
        })

    return { status, append }
}
