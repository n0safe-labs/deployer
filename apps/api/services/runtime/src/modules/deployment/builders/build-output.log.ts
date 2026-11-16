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
    readonly now?: () => number
}): BuildOutputLogSink {
    const maxLines = options.maxLines ?? DEFAULT_MAX_LINES
    const maxIntervalMs = options.maxIntervalMs ?? DEFAULT_MAX_INTERVAL_MS
    const now = options.now ?? Date.now
    const secrets = options.secrets ?? []

    let pending: string[] = []
    let lastFlushAt = now()
    let writing: Promise<void> = Promise.resolve()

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
        const redacted = redactSecrets(line, secrets).trim()
        if (redacted.length === 0) return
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
