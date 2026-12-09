/**
 * Build-output capture (DEPLOY-044): the engine emits one line per progress event; a
 * deployment's logs get them in batches, with the values of the deployment's environment
 * variables redacted. Nothing here talks to the engine or the database — the worker
 * passes the writer, so the logic is testable without either.
 *
 * ── THE SHAPE GUARD IS ALWAYS ON ────────────────────────────────────────────
 * Environment-value redaction only catches values the caller still had. A build can
 * print a token from a dependency, a CLI, or a Dockerfile it never saw. Every line
 * is therefore also passed through `scanBuildLogLine`, which finds credential
 * SHAPES (provider tokens, private keys, high-entropy assignments) and replaces
 * them. Findings are reported to the caller so the deployment log can carry the
 * evidence (`provider`, `preview`, `fingerprint`) without the value.
 */
import {
    buildLogSecretGuard,
    type SecretFinding,
} from '@deployer/shared/core/modules/secrets/scan'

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

export type BuildLogSecretReport = {
    /** The credential shapes found in this batch, never the values. */
    readonly findings: readonly SecretFinding[]
    /** How many lines had at least one replacement. */
    readonly redactedLines: number
}

/**
 * Batches lines into one log row: a build's output stays readable without one INSERT
 * per layer line.
 *
 * A write failure is swallowed on purpose: logging must never fail a build that
 * otherwise succeeded. `flush` still resolves, so awaiting it is always safe.
 *
 * `onSecretFindings` is called BEFORE the write is queued, so the deployment log
 * can record the evidence even when the line write itself later fails.
 */
export function createBuildOutputLogSink(options: {
    readonly write: (message: string, lineCount: number) => Promise<unknown>
    readonly secrets?: readonly string[] | undefined
    readonly maxLines?: number
    readonly maxIntervalMs?: number
    readonly maxBytes?: number
    readonly now?: () => number
    readonly onSecretFindings?:
        ((report: BuildLogSecretReport) => void | Promise<void>) | undefined
}): BuildOutputLogSink {
    const maxLines = options.maxLines ?? DEFAULT_MAX_LINES
    const maxIntervalMs = options.maxIntervalMs ?? DEFAULT_MAX_INTERVAL_MS
    const maxBytes = options.maxBytes ?? MAX_BUILD_LOG_BYTES
    const now = options.now ?? Date.now
    const secrets = options.secrets ?? []

    let pending: string[] = []
    let pendingFindings: SecretFinding[] = []
    let pendingRedactedLines = 0
    let lastFlushAt = now()
    let writing: Promise<void> = Promise.resolve()
    let writtenBytes = 0
    let truncated = false

    const reportFindings = (finding: SecretFinding): void => {
        const duplicate = pendingFindings.some(
            (kept) =>
                kept.provider === finding.provider &&
                kept.fingerprint === finding.fingerprint
        )
        if (!duplicate) pendingFindings.push(finding)
    }

    const flush = (): Promise<void> => {
        const report: BuildLogSecretReport | null =
            pendingFindings.length > 0
                ? {
                      findings: pendingFindings,
                      redactedLines: pendingRedactedLines,
                  }
                : null
        pendingFindings = []
        pendingRedactedLines = 0
        const reporting: Promise<void> =
            report === null || options.onSecretFindings === undefined
                ? Promise.resolve()
                : Promise.resolve(options.onSecretFindings(report)).then(
                      () => undefined,
                      () => undefined
                  )
        if (pending.length === 0) {
            writing = writing.then(() => reporting)
            return writing
        }
        const lines = pending
        pending = []
        lastFlushAt = now()
        const message = lines.join('\n')
        writing = writing
            .then(() => reporting)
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
        const scanned = buildLogSecretGuard.scan({ message: redacted })
        if (scanned.findings.length > 0) {
            pendingRedactedLines += 1
            for (const finding of scanned.findings) reportFindings(finding)
        }
        const safe = scanned.entry.message
        if (safe.length === 0) return
        const size = byteLength(safe) + 1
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
        pending.push(safe)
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

export type BuildInputScan = {
    /** Provider-shaped findings in the plan/build inputs; values are never copied out. */
    readonly findings: readonly SecretFinding[]
    /** Build-arg / command names whose value carried a finding. */
    readonly redactedKeys: readonly string[]
    /** True when the compose file content (when supplied) carried a finding. */
    readonly composeFileHit: boolean
}

/**
 * Scan the plan values a build is about to consume.
 *
 * Compose content, the Dockerfile path, build args and custom commands are the
 * places a value can enter a build without passing through the log sink. The
 * caller records the returned findings as evidence and must NOT log the raw
 * values; `redactedKeys` names the keys, never the values.
 */
export function scanBuildInputs(input: {
    readonly dockerfilePath?: string | null
    readonly composeFile?: string | null
    readonly composeContent?: string | null
    readonly composeProfiles?: readonly string[] | null
    readonly buildArgs?: Readonly<Record<string, string>> | null
    readonly customCommands?: {
        readonly buildCommand?: string | undefined
        readonly runCommand?: string | undefined
    } | null
}): BuildInputScan {
    const findings: SecretFinding[] = []
    const redactedKeys: string[] = []
    let composeFileHit = false

    const scanValue = (
        value: string,
        key: string,
        onHit?: () => void
    ): void => {
        const outcome = buildLogSecretGuard.scan({ message: value })
        if (outcome.findings.length === 0) return
        findings.push(...outcome.findings)
        redactedKeys.push(key)
        onHit?.()
    }

    if (input.dockerfilePath !== undefined && input.dockerfilePath !== null) {
        scanValue(input.dockerfilePath, 'dockerfilePath')
    }
    if (input.composeFile !== undefined && input.composeFile !== null) {
        scanValue(input.composeFile, 'composeFile')
    }
    for (const profile of input.composeProfiles ?? []) {
        scanValue(profile, 'composeProfile')
    }
    if (input.composeContent !== undefined && input.composeContent !== null) {
        scanValue(input.composeContent, 'composeContent', () => {
            composeFileHit = true
        })
    }
    for (const [key, value] of Object.entries(input.buildArgs ?? {})) {
        scanValue(`${key}=${value}`, `buildArg:${key}`)
    }
    if (input.customCommands?.buildCommand !== undefined) {
        scanValue(input.customCommands.buildCommand, 'buildCommand')
    }
    if (input.customCommands?.runCommand !== undefined) {
        scanValue(input.customCommands.runCommand, 'runCommand')
    }

    const seen = new Set<string>()
    const uniqueFindings = findings.filter((finding) => {
        const key = `${finding.provider}:${finding.fingerprint}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
    })

    return {
        findings: uniqueFindings,
        redactedKeys: [...new Set(redactedKeys)],
        composeFileHit,
    }
}
