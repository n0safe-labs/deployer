import { createHash } from 'node:crypto'

import {
    PLACEHOLDER_MARKERS,
    SECRET_PATTERNS,
    type SecretConfidence,
    type SecretPattern,
    type SecretProvider,
} from './patterns'

/**
 * One credential-shaped string found in a value or a log line.
 *
 * `start`/`end` are offsets into the SCANNED text, so a caller can redact in
 * place without re-running the scan. `preview` and `fingerprint` are the only
 * forms safe to persist: enough to correlate two sightings of the same value,
 * never enough to use it.
 */
export interface SecretFinding {
    readonly provider: SecretProvider
    readonly label: string
    readonly confidence: SecretConfidence
    readonly start: number
    readonly end: number
    /** `AKIA…q7`: a recognition hint, never the credential. */
    readonly preview: string
    /** sha256 of the matched text, first 16 hex chars. */
    readonly fingerprint: string
}

/** `block` refuses the write; `redact` stores a masked literal instead. */
export type SecretScanPolicy = 'block' | 'redact'

export interface SecretScanPolicyOutcome {
    /** The value that may be persisted. */
    readonly value: string
    readonly findings: readonly SecretFinding[]
    /** True when policy was `block` and the caller must refuse the write. */
    readonly blocked: boolean
    /** True when at least one finding was replaced. */
    readonly redacted: boolean
}

const CONFIDENCE_RANK: Readonly<Record<SecretConfidence, number>> = {
    high: 0,
    medium: 1,
    low: 2,
}

/** Values below this Shannon entropy are labels (`production`, `0123456789`), not credentials. */
const MIN_GENERIC_ENTROPY = 2.75

function entropy(value: string): number {
    const counts = new Map<string, number>()
    for (const character of value) {
        counts.set(character, (counts.get(character) ?? 0) + 1)
    }
    let bits = 0
    for (const count of counts.values()) {
        const p = count / value.length
        bits -= p * Math.log2(p)
    }
    return bits
}

function isPlaceholder(value: string): boolean {
    return PLACEHOLDER_MARKERS.some((marker) => marker.test(value))
}

function previewOf(value: string): string {
    if (value.length <= 8) return '••••'
    return `${value.slice(0, 3)}…${value.slice(-2)}`
}

function fingerprintOf(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 16)
}

function findingOf(
    pattern: SecretPattern,
    value: string,
    start: number,
    end: number
): SecretFinding {
    return {
        provider: pattern.provider,
        label: pattern.label,
        confidence: pattern.confidence,
        start,
        end,
        preview: previewOf(value),
        fingerprint: fingerprintOf(value),
    }
}

function matchesOf(pattern: SecretPattern, text: string): SecretFinding[] {
    // A fresh RegExp per scan: `lastIndex` on a shared global regex is state
    // that leaks between calls and silently skips the first match.
    const flags = pattern.pattern.flags.includes('d')
        ? pattern.pattern.flags
        : `${pattern.pattern.flags}d`
    const expression = new RegExp(pattern.pattern.source, flags)
    const findings: SecretFinding[] = []
    let match: RegExpExecArray | null
    while ((match = expression.exec(text)) !== null) {
        const group = pattern.secretGroup ?? 0
        const matched = match[group]
        if (matched === undefined || matched === '') continue
        if (isPlaceholder(matched)) continue
        if (
            pattern.provider === 'generic-secret-assignment' &&
            entropy(matched) < MIN_GENERIC_ENTROPY
        ) {
            continue
        }
        const range = match.indices?.[group]
        const start = range?.[0] ?? match.index
        const end = range?.[1] ?? match.index + matched.length
        findings.push(findingOf(pattern, matched, start, end))
        // A zero-length match would loop forever; every pattern here is non-empty.
        if (match.index === expression.lastIndex) expression.lastIndex += 1
    }
    return findings
}

/**
 * Every credential shape in `text`, highest confidence first.
 *
 * Overlapping findings are collapsed to the most confident one: a `GH_TOKEN=`
 * assignment and its `ghp_…` value are one leak, reported as the provider token
 * rather than twice. The returned list is sorted by offset for redaction.
 */
export function scanSecrets(text: string): SecretFinding[] {
    if (text === '') return []
    const all = SECRET_PATTERNS.flatMap((pattern) => matchesOf(pattern, text))
    all.sort(
        (left, right) =>
            CONFIDENCE_RANK[left.confidence] -
                CONFIDENCE_RANK[right.confidence] ||
            left.start - right.start ||
            right.end - right.start - (left.end - left.start)
    )
    const accepted: SecretFinding[] = []
    for (const finding of all) {
        const overlaps = accepted.some(
            (kept) => finding.start < kept.end && kept.start < finding.end
        )
        if (!overlaps) accepted.push(finding)
    }
    return accepted.sort((left, right) => left.start - right.start)
}

/** True when a value or line carries at least one credential shape. */
export function containsSecret(text: string): boolean {
    return scanSecrets(text).length > 0
}

/**
 * Replace every finding with `[REDACTED:<provider>]`.
 *
 * The tag keeps the surrounding structure (`KEY=[REDACTED:github-token]`), so a
 * redacted log line still explains what happened and a redacted `.env` line
 * still parses. Redaction is idempotent: the marker is not a credential shape.
 */
export function redactSecrets(
    text: string,
    findings: readonly SecretFinding[] = scanSecrets(text)
): { readonly text: string; readonly findings: readonly SecretFinding[] } {
    if (findings.length === 0) return { text, findings }
    let cursor = 0
    let redacted = ''
    for (const finding of findings) {
        if (finding.start < cursor) continue
        redacted += text.slice(cursor, finding.start)
        redacted += `[REDACTED:${finding.provider}]`
        cursor = finding.end
    }
    redacted += text.slice(cursor)
    return { text: redacted, findings }
}

/**
 * Apply the write policy to one environment value.
 *
 * A value the operator explicitly marked secret is EXPECTED to be a credential:
 * it is encrypted at rest and masked on every read, so a finding is recorded but
 * never refused. An unmarked value that matches a provider shape is either a
 * mistake (block) or is sealed and flagged (redact) — the caller persists the
 * returned value and `isSecret` decision.
 */
export function applySecretScanPolicy(
    value: string,
    policy: SecretScanPolicy
): SecretScanPolicyOutcome {
    const findings = scanSecrets(value)
    if (findings.length === 0) {
        return {
            value,
            findings,
            blocked: false,
            redacted: false,
        }
    }
    if (policy === 'block') {
        return { value, findings, blocked: true, redacted: false }
    }
    return {
        value: redactSecrets(value, findings).text,
        findings,
        blocked: false,
        redacted: true,
    }
}

/** The first finding's label, for an error sentence the form can show next to its field. */
export function describeFindings(findings: readonly SecretFinding[]): string {
    return findings
        .map((finding) => finding.label)
        .filter((label, index, labels) => labels.indexOf(label) === index)
        .join(', ')
}
