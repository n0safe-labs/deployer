import { buildLogSecretGuard } from '@deployer/shared/core/modules/secrets/scan'

import type {
    BuildLogLine,
    BuildLogLineStream,
} from '@deployer/runtime-contracts/modules/builds'

import { redactSecrets } from '../../deployment/builders/build-output/build-output.log'

/**
 * C05 — the per-attempt build log pipeline.
 *
 * It sits between the builder's `onProgressLine` and two sinks: the live hub
 * (in-memory ring + SSE subscribers) and `build_log_chunks` (bounded persisted
 * batches). It is deliberately a plain class: the artifact builder owns it for
 * the duration of one build, with no Effect tag and no global state.
 *
 * ── REDACTION HAPPENS BEFORE EITHER SINK ──────────────────────────────────
 * Known build secrets are replaced first, then the credential-SHAPE scanner
 * runs. `redactions` counts replacements; the values never travel, and a log
 * write can never fail a build (the writer's failure is swallowed).
 *
 * ── BOUNDED TWICE ─────────────────────────────────────────────────────────
 * Per line (a runaway `RUN` can print megabytes), per chunk (an INSERT per
 * layer line is too much), and per attempt (DEPLOY-055). Hitting the attempt
 * budget drops the rest and emits ONE marker, so a truncated log never reads
 * as complete.
 */

const DEFAULT_MAX_LINES_PER_CHUNK = 32
const DEFAULT_MAX_CHUNK_BYTES = 64 * 1024
const DEFAULT_MAX_CAPTURE_BYTES = 2 * 1024 * 1024
const DEFAULT_RING_LINES = 500
const MAX_LINE_CHARS = 16_384
const MIN_SECRET_LENGTH = 4

export const BUILD_ATTEMPT_LOG_TRUNCATION_MARKER =
    '… build output truncated: the per-attempt capture limit was reached'

export type BuildLogChunkPayload = {
    readonly seq: number
    readonly lines: readonly {
        readonly seq: number
        readonly at: string
        readonly stream: string
        readonly text: string
        readonly redactions: number
    }[]
    readonly bytes: number
}

export type BuildLogPipelineOptions = {
    /** Null when no attempt row could be opened; the pipeline then only keeps the tail. */
    readonly attemptId: string | null
    readonly writeChunk?:
        ((chunk: BuildLogChunkPayload) => Promise<unknown>) | undefined
    /** Receives each line for the live hub; absent for a tail-only pipeline. */
    readonly onLine?: ((line: BuildLogLine) => void) | undefined
    readonly onTruncated?: (() => void) | undefined
    readonly onWriteError?:
        ((cause: unknown, chunk: BuildLogChunkPayload) => void) | undefined
    readonly secrets?: readonly string[] | undefined
    readonly now?: () => number
    readonly maxLinesPerChunk?: number
    readonly maxChunkBytes?: number
    readonly maxCaptureBytes?: number
    readonly ringLines?: number
}

export class BuildLogPipeline {
    private readonly attemptId: string | null
    private readonly writeChunk:
        ((chunk: BuildLogChunkPayload) => Promise<unknown>) | undefined
    private readonly onLine: ((line: BuildLogLine) => void) | undefined
    private readonly onTruncated: (() => void) | undefined
    private readonly onWriteError:
        ((cause: unknown, chunk: BuildLogChunkPayload) => void) | undefined
    private readonly secrets: readonly string[]
    private readonly now: () => number
    private readonly maxLinesPerChunk: number
    private readonly maxChunkBytes: number
    private readonly maxCaptureBytes: number
    private readonly ringLines: number

    private readonly ring: BuildLogLine[] = []
    private pending: BuildLogChunkPayload['lines'][number][] = []
    private pendingBytes = 0
    private writing: Promise<void> = Promise.resolve()
    private nextSeq = 0
    private capturedBytes = 0
    private truncated = false
    private closed = false

    constructor(options: BuildLogPipelineOptions) {
        this.attemptId = options.attemptId
        this.writeChunk = options.writeChunk
        this.onLine = options.onLine
        this.onTruncated = options.onTruncated
        this.onWriteError = options.onWriteError
        this.secrets = options.secrets ?? []
        this.now = options.now ?? Date.now
        this.maxLinesPerChunk =
            options.maxLinesPerChunk ?? DEFAULT_MAX_LINES_PER_CHUNK
        this.maxChunkBytes = options.maxChunkBytes ?? DEFAULT_MAX_CHUNK_BYTES
        this.maxCaptureBytes =
            options.maxCaptureBytes ?? DEFAULT_MAX_CAPTURE_BYTES
        this.ringLines = options.ringLines ?? DEFAULT_RING_LINES
    }

    /** The last lines captured, newest last. Used for the failure's `logTail`. */
    tail(maxLines = 40): string {
        return this.ring
            .slice(Math.max(0, this.ring.length - maxLines))
            .map((line) => line.text)
            .join('\n')
    }

    get isTruncated(): boolean {
        return this.truncated
    }

    get lastSeq(): number {
        return this.nextSeq - 1
    }

    push(text: string, stream: BuildLogLineStream = 'stdout'): void {
        if (this.closed || this.truncated) return
        const size = Buffer.byteLength(text, 'utf8') + 1
        if (this.capturedBytes + size > this.maxCaptureBytes) {
            this.truncated = true
            this.onTruncated?.()
            this.recordLine(BUILD_ATTEMPT_LOG_TRUNCATION_MARKER, 'stage', 0)
            return
        }
        this.recordRaw(text, stream)
    }

    /** A platform progress marker (`stage`), not the tool's own output. */
    pushStage(text: string): void {
        this.push(text, 'stage')
    }

    async flush(): Promise<void> {
        if (this.pending.length === 0) {
            await this.writing
            return
        }
        const lines = this.pending
        const bytes = this.pendingBytes
        this.pending = []
        this.pendingBytes = 0
        const chunk: BuildLogChunkPayload = {
            seq: lines[0]?.seq ?? this.nextSeq,
            lines,
            bytes,
        }
        await this.enqueue(chunk)
    }

    /** Flushes and stops accepting lines; the caller awaits it before the terminal write. */
    async close(): Promise<void> {
        this.closed = true
        await this.flush()
    }

    private recordRaw(text: string, stream: BuildLogLineStream): void {
        const known = this.redactKnownSecrets(text)
        const scanned = buildLogSecretGuard.scan({ message: known.text })
        const redactions = known.count + scanned.findings.length
        this.recordLine(scanned.entry.message, stream, redactions)
    }

    private recordLine(
        text: string,
        stream: BuildLogLineStream,
        redactions: number
    ): void {
        const trimmed = text.trim()
        if (trimmed.length === 0) return
        const bounded =
            trimmed.length > MAX_LINE_CHARS
                ? `${trimmed.slice(0, MAX_LINE_CHARS)}…`
                : trimmed
        const line: BuildLogLine = {
            attemptId: this.attemptId ?? '',
            seq: this.nextSeq,
            at: new Date(this.now()).toISOString(),
            stream,
            text: bounded,
            redactions,
        }
        this.nextSeq += 1
        this.capturedBytes += Buffer.byteLength(bounded, 'utf8') + 1
        this.ring.push(line)
        if (this.ring.length > this.ringLines) {
            this.ring.splice(0, this.ring.length - this.ringLines)
        }
        this.onLine?.(line)
        if (this.writeChunk === undefined) return
        this.pending.push({
            seq: line.seq,
            at: line.at,
            stream: line.stream,
            text: line.text,
            redactions: line.redactions,
        })
        this.pendingBytes += Buffer.byteLength(line.text, 'utf8') + 1
        if (
            this.pending.length >= this.maxLinesPerChunk ||
            this.pendingBytes >= this.maxChunkBytes
        ) {
            void this.flush()
        }
    }

    private redactKnownSecrets(text: string): {
        readonly text: string
        readonly count: number
    } {
        let count = 0
        for (const secret of this.secrets) {
            if (secret.length < MIN_SECRET_LENGTH) continue
            count += countOccurrences(text, secret)
        }
        return { text: redactSecrets(text, this.secrets), count }
    }

    private enqueue(chunk: BuildLogChunkPayload): Promise<void> {
        if (this.writeChunk === undefined) return Promise.resolve()
        const write = this.writeChunk
        // The chain itself never rejects: a failed write is reported through
        // `onWriteError` and dropped, so a later `flush()`/`close()` (which
        // awaits this chain) cannot re-throw an earlier chunk's failure and
        // later chunks are still attempted in order.
        this.writing = this.writing.then(async () => {
            try {
                await write(chunk)
            } catch (cause) {
                this.onWriteError?.(cause, chunk)
            }
        })
        return this.writing
    }
}

function countOccurrences(haystack: string, needle: string): number {
    let count = 0
    let index = haystack.indexOf(needle)
    while (index !== -1) {
        count += 1
        index = haystack.indexOf(needle, index + needle.length)
    }
    return count
}
