/**
 * Build-output capture (DEPLOY-044): the engine emits one line per progress event; a
 * deployment's logs get them in batches, with the values of the deployment's environment
 * variables redacted. Nothing here talks to the engine or the database — the worker
 * passes the writer, so the logic is testable without either.
 */

/** Batching bounds: a chatty build must not turn into one INSERT per layer line. */
const DEFAULT_MAX_LINES = 32
const DEFAULT_MAX_INTERVAL_MS = 1_000

/** Values shorter than this are not redacted: replacing every `1` in output would hide the build. */
const MIN_SECRET_LENGTH = 4

/**
 * DEPLOY-055: a build's captured output is bounded per deployment. A runaway build (a dev server
 * printing every request, a retry loop) must not fill `deployment_logs`; once the budget is
 * spent the rest is dropped and ONE marker line says so, so a reader is never told a truncated
 * log is complete.
 */
export const MAX_BUILD_LOG_BYTES = 2 * 1024 * 1024

export const BUILD_LOG_TRUNCATION_MARKER =
    '… build output truncated: the per-deployment capture limit was reached'

const byteLength = (value: string): number => Buffer.byteLength(value, 'utf8')

export type BuildOutputLogSink = {
    /** Records one line; flushes asynchronously when a batch is full or old enough. */
    readonly push: (line: string) => void
    /** Writes whatever is pending. The caller awaits it before the deployment's next phase. */
    readonly flush: () => Promise<void>
}

export function redactSecrets(
    line: string,
    secrets: readonly string[]
): string {
    return secrets.reduce((redacted, secret) => {
        if (secret.length < MIN_SECRET_LENGTH) return redacted
        return redacted.split(secret).join('***')
    }, line)
}

/**
 * Batches lines into one log row: a build's output stays readable without one INSERT
 * per layer line.
 *
 * A write failure is swallowed on purpose: logging must never fail a build that
 * otherwise succeeded. `flush` still resolves, so awaiting it is always safe.
 */
export function createBuildOutputLogSink(options: {
    readonly write: (message: string, lineCount: number) => Promise<unknown>
    readonly secrets?: readonly string[] | undefined
    readonly maxLines?: number
    readonly maxIntervalMs?: number
    readonly maxBytes?: number
    readonly now?: () => number
}): BuildOutputLogSink {
    const maxLines = options.maxLines ?? DEFAULT_MAX_LINES
    const maxIntervalMs = options.maxIntervalMs ?? DEFAULT_MAX_INTERVAL_MS
    const maxBytes = options.maxBytes ?? MAX_BUILD_LOG_BYTES
    const now = options.now ?? Date.now
    const secrets = options.secrets ?? []

    let pending: string[] = []
    let lastFlushAt = now()
    let writing: Promise<void> = Promise.resolve()
    let writtenBytes = 0
    let truncated = false

    const flush = (): Promise<void> => {
        if (pending.length === 0) return writing
        const lines = pending
        pending = []
        lastFlushAt = now()
        const message = lines.join('\n')
        writing = writing
            .then(() => options.write(message, lines.length))
            .then(
                () => undefined,
                () => undefined
            )
        return writing
    }

    const push = (line: string): void => {
        if (truncated) return
        const redacted = redactSecrets(line, secrets).trim()
        if (redacted.length === 0) return
        const size = byteLength(redacted) + 1
        if (writtenBytes + size > maxBytes) {
            // The marker itself is part of the budget; dropping it too would leave a log that
            // looks complete but is not.
            truncated = true
            if (
                writtenBytes + byteLength(BUILD_LOG_TRUNCATION_MARKER) <=
                maxBytes
            ) {
                pending.push(BUILD_LOG_TRUNCATION_MARKER)
            }
            void flush()
            return
        }
        writtenBytes += size
        pending.push(redacted)
        if (
            pending.length >= maxLines ||
            now() - lastFlushAt >= maxIntervalMs
        ) {
            void flush()
        }
        // ponytail: no timer — a quiet build exposes its tail on the next line or on
        // `flush` (completion/failure). Add a scheduled flush if live tailing matters.
    }

    return { push, flush }
}
