import {
    applySecretScanPolicy,
    scanSecrets,
    type SecretFinding,
    type SecretScanPolicy,
} from './scan'

/**
 * The narrow port a LOG STORE implements to scan a build-log entry.
 *
 * ── WHY AN INTERFACE AND NOT A STORE EDIT ─────────────────────────────────
 * The deployment log store belongs to the runtime tier. It must be able to guard
 * every persisted line without depending on a project/workflow service, and the
 * scanner must not depend on the store's table. This shape is the seam: the
 * writer hands it the entry it is about to persist and receives the entry to
 * persist, the findings to record and whether the policy refuses the write.
 *
 * The default implementation is pure. A host that wants a different policy wraps
 * it, or provides its own guard — the interface is the contract.
 */
export interface BuildLogEntry {
    readonly message: string
    /** Structured extras (`containerLogs`, `errorStack`, …); strings are scanned. */
    readonly metadata?: Readonly<Record<string, unknown>> | null
}

export interface BuildLogScanOutcome<TEntry extends BuildLogEntry> {
    /** What may be persisted. `message`/string metadata are redacted even on `block`. */
    readonly entry: TEntry
    readonly findings: readonly SecretFinding[]
    /** `allow` = clean, `redact` = persisted with replacements, `block` = do not persist. */
    readonly action: 'allow' | 'redact' | 'block'
}

export interface BuildLogSecretGuard {
    scan<TEntry extends BuildLogEntry>(
        entry: TEntry,
        policy?: SecretScanPolicy
    ): BuildLogScanOutcome<TEntry>
}

/** Nested maps inside a build log are one level deep in practice; two is plenty to guard. */
const MAX_METADATA_DEPTH = 2

function scanUnknown(
    value: unknown,
    findings: SecretFinding[],
    depth: number
): unknown {
    if (typeof value === 'string') {
        const outcome = applySecretScanPolicy(value, 'redact')
        findings.push(...outcome.findings)
        return outcome.value
    }
    if (Array.isArray(value)) {
        return value.map((entry) => scanUnknown(entry, findings, depth))
    }
    if (value === null || typeof value !== 'object') return value
    if (depth >= MAX_METADATA_DEPTH) return value
    return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
            key,
            scanUnknown(entry, findings, depth + 1),
        ])
    )
}

/**
 * Scan one build-log entry.
 *
 * Logs are REDACTED by default: a leaked credential in a failed build is
 * evidence an operator needs, so replacing it (and recording the finding) beats
 * dropping the line. Under `block` the outcome still carries the redacted text —
 * a caller that ignores `block` cannot accidentally persist the secret.
 */
export const buildLogSecretGuard: BuildLogSecretGuard = {
    scan<TEntry extends BuildLogEntry>(
        entry: TEntry,
        policy: SecretScanPolicy = 'redact'
    ): BuildLogScanOutcome<TEntry> {
        const findings: SecretFinding[] = []
        const message = applySecretScanPolicy(entry.message, 'redact')
        findings.push(...message.findings)

        // `metadata` is optional; an absent map stays absent rather than becoming
        // `{}`, so a caller's insert sees exactly the shape it supplied.
        const metadata =
            entry.metadata === undefined || entry.metadata === null
                ? entry.metadata
                : (scanUnknown(entry.metadata, findings, 0) as Record<
                      string,
                      unknown
                  >)
        const entryWithRedactions: TEntry = {
            ...entry,
            message: message.value,
            ...(entry.metadata === undefined ? {} : { metadata }),
        }
        if (findings.length === 0) {
            return { entry, findings, action: 'allow' }
        }
        return {
            entry: entryWithRedactions,
            findings,
            action: policy === 'block' ? 'block' : 'redact',
        }
    },
}

/**
 * Redact a plain log line. The tiny surface a writer that does not use the guard
 * needs: `message` in, safe message plus findings out.
 */
export function scanBuildLogLine(message: string): {
    readonly message: string
    readonly findings: readonly SecretFinding[]
} {
    return findAndRedact(message)
}

function findAndRedact(message: string): {
    readonly message: string
    readonly findings: readonly SecretFinding[]
} {
    const findings = scanSecrets(message)
    if (findings.length === 0) return { message, findings }
    const outcome = applySecretScanPolicy(message, 'redact')
    return { message: outcome.value, findings: outcome.findings }
}
