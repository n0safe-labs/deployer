import type {
    BuildArtifact,
    BuildAttempt,
    BuildAttemptState,
    BuildCapabilities,
    BuildFailure,
    BuildLogLine,
    BuildProvenance,
    BuildRegistryCredential,
    BuildRegistryGcResult,
    BuildRegistryImage,
    BuildSbom,
    BuildStage,
    BuildVulnerabilitySummary,
} from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The builds screen's vocabulary: the only place a contract value becomes a word,
 * a tone or a bounded window.
 *
 * Nothing here invents a verdict. A missing digest is `missing`, an unscanned
 * digest is `unavailable`, and a builder that could not run is `Unavailable`
 * with its own word rather than a failed build. Counts and statuses are the
 * server's; this file only formats them.
 */

// ─── View vocabulary ─────────────────────────────────────────────────────────

export const BUILD_TAB_OPTIONS = [
    { value: 'attempts', label: 'Attempts' },
    { value: 'artifacts', label: 'Artifacts' },
    { value: 'registry', label: 'Registry' },
    { value: 'capabilities', label: 'Capabilities' },
] as const

export type BuildTab = (typeof BUILD_TAB_OPTIONS)[number]['value']

export const BUILD_TAB_VALUES: readonly BuildTab[] = BUILD_TAB_OPTIONS.map(
    (option) => option.value
)

export const BUILD_STATE_OPTIONS = [
    { value: 'all', label: 'Any state' },
    { value: 'queued', label: 'Queued' },
    { value: 'running', label: 'Running' },
    { value: 'succeeded', label: 'Succeeded' },
    { value: 'failed', label: 'Failed' },
    { value: 'cancelled', label: 'Cancelled' },
    { value: 'unavailable', label: 'Unavailable' },
] as const

export const BUILD_STATE_VALUES: readonly (BuildAttemptState | 'all')[] =
    BUILD_STATE_OPTIONS.map((option) => option.value)

/** A URL value as a tab, or null when it is not one of the four views. */
export function buildTabOf(value: string): BuildTab | null {
    return BUILD_TAB_VALUES.find((tab) => tab === value) ?? null
}

/** A URL value as a state filter, or null when it is not one the screen offers. */
export function buildStateFilterOf(
    value: string
): BuildAttemptState | 'all' | null {
    return BUILD_STATE_VALUES.find((state) => state === value) ?? null
}

export interface AttemptStateView {
    tone: Tone
    word: string
    /** A refusal: the builder could not run here, which is not a failed build. */
    refusal: boolean
}

const ATTEMPT_STATE: Record<BuildAttemptState, AttemptStateView> = {
    queued: { tone: 'idle', word: 'Queued', refusal: false },
    running: { tone: 'motion', word: 'Running', refusal: false },
    succeeded: { tone: 'live', word: 'Succeeded', refusal: false },
    failed: { tone: 'fault', word: 'Failed', refusal: false },
    cancelled: { tone: 'idle', word: 'Cancelled', refusal: false },
    unavailable: { tone: 'idle', word: 'Unavailable', refusal: true },
}

export function attemptStateView(state: BuildAttemptState): AttemptStateView {
    return ATTEMPT_STATE[state]
}

const BUILDER_LABELS: Readonly<Record<string, string>> = {
    dockerfile: 'Dockerfile',
    nixpacks: 'Nixpacks',
    railpack: 'Railpack',
    buildpack: 'Buildpacks',
    docker_compose: 'Compose',
    static: 'Static',
}

/** A builder key as the person reads it. An unknown key is shown as written. */
export function builderLabel(kind: string): string {
    return BUILDER_LABELS[kind] ?? kind.replaceAll('_', ' ')
}

const STAGE_LABELS: Record<BuildStage, string> = {
    source: 'Source checkout',
    detect: 'Builder detection',
    build: 'Build',
    push: 'Registry push',
    sbom: 'SBOM',
    provenance: 'Provenance',
    finalize: 'Finalize',
}

export function stageLabel(stage: BuildStage): string {
    return STAGE_LABELS[stage]
}

export interface BuilderView {
    /** The builder that ran. */
    label: string
    /** What the service or caller asked for, when it differs. */
    requested: string | null
    detected: boolean
    /** Why detection picked this builder, when the server recorded it. */
    reason: string | null
    /** One quiet line for the row. */
    note: string | null
}

export function builderView(
    attempt: Pick<
        BuildAttempt,
        'builder' | 'builderRequested' | 'builderReason'
    >
): BuilderView {
    const label = builderLabel(attempt.builder)
    const requested =
        attempt.builderRequested === null
            ? null
            : builderLabel(attempt.builderRequested)
    const detected =
        attempt.builderRequested !== null &&
        attempt.builderRequested !== attempt.builder
    return {
        label,
        requested,
        detected,
        reason: attempt.builderReason,
        note: detected
            ? `Detected; ${requested ?? 'another builder'} was requested`
            : null,
    }
}

export interface ExecutionView {
    mode: 'local' | 'remote'
    label: string
    detail: string | null
}

export function executionView(
    attempt: Pick<BuildAttempt, 'executionMode' | 'runnerName'>
): ExecutionView {
    if (attempt.executionMode === 'remote') {
        return {
            mode: 'remote',
            label: attempt.runnerName ?? 'Remote build server',
            detail:
                attempt.runnerName === null
                    ? 'The runner was not named in this record.'
                    : null,
        }
    }
    return { mode: 'local', label: 'Local Docker daemon', detail: null }
}

// ─── Failure ────────────────────────────────────────────────────────────────

export interface BuildFailureView {
    stage: BuildStage
    stageLabel: string
    exitCode: number | null
    /** "exit code 1", or null when no process ran (a refusal). */
    exitLabel: string | null
    reason: string
    /** "Build failed" or "Builder unavailable". */
    title: string
    /** One sentence for a table cell, without the refusal/failure distinction lost. */
    text: string
    /** A refusal is not a failed build. */
    refusal: boolean
}

export function failureView(
    failure: BuildFailure,
    state: BuildAttemptState
): BuildFailureView {
    const stage = stageLabel(failure.stage)
    const exitLabel =
        failure.exitCode === null
            ? null
            : `exit code ${String(failure.exitCode)}`
    const refusal = state === 'unavailable'
    const title = refusal ? 'Builder unavailable' : 'Build failed'
    return {
        stage: failure.stage,
        stageLabel: stage,
        exitCode: failure.exitCode,
        exitLabel,
        reason: failure.reason,
        title,
        refusal,
        text: `${stage}${exitLabel === null ? '' : ` (${exitLabel})`}: ${failure.reason}`,
    }
}

export function attemptFailure(
    attempt: Pick<BuildAttempt, 'state' | 'failure'>
): BuildFailureView | null {
    if (attempt.failure === null) return null
    if (attempt.state !== 'failed' && attempt.state !== 'unavailable') {
        return null
    }
    return failureView(attempt.failure, attempt.state)
}

/** What a failure cell says; null when the attempt has no failure to report. */
export function failureText(
    attempt: Pick<BuildAttempt, 'state' | 'failure'>
): string | null {
    return attemptFailure(attempt)?.text ?? null
}

// ─── Durations ──────────────────────────────────────────────────────────────

const pad2 = (value: number): string => String(value).padStart(2, '0')

/**
 * A duration at the precision that matters at that size — the same scale as the
 * design system's `formatDuration`, repeated here because pure models import the
 * UI package only as types.
 */
export function formatBuildDuration(ms: number | null): string {
    if (ms === null || !Number.isFinite(ms) || ms < 0) return '—'
    if (ms < 1000) return `${String(Math.floor(ms))} ms`
    const totalSeconds = Math.floor(ms / 1000)
    if (totalSeconds < 10) return `${(Math.floor(ms / 100) / 10).toFixed(1)} s`
    if (totalSeconds < 60) return `${String(totalSeconds)} s`
    const totalMinutes = Math.floor(totalSeconds / 60)
    if (totalMinutes < 60) {
        return `${String(totalMinutes)}m ${pad2(totalSeconds % 60)}s`
    }
    const totalHours = Math.floor(totalMinutes / 60)
    if (totalHours < 24) {
        return `${String(totalHours)}h ${pad2(totalMinutes % 60)}m`
    }
    return `${String(Math.floor(totalHours / 24))}d ${String(totalHours % 24)}h`
}

/** A settled attempt's recorded duration, or "Running" while it still moves. */
export function attemptDuration(
    attempt: Pick<BuildAttempt, 'state' | 'durationMs'>
): string {
    if (attempt.durationMs !== null) {
        return formatBuildDuration(attempt.durationMs)
    }
    return attempt.state === 'running' ? 'Running' : '—'
}

export interface BuildLimitsView {
    timeout: string
    cpu: string | null
    memory: string | null
}

/** The resolved build limits recorded on an attempt, formatted for the detail sheet. */
export function attemptBuildLimits(
    attempt: Pick<BuildAttempt, 'buildLimits'>
): BuildLimitsView | null {
    const limits = attempt.buildLimits
    if (limits === null) return null
    return {
        timeout: formatBuildDuration(limits.timeoutMs),
        cpu:
            limits.cpuCores === null
                ? null
                : `${String(Math.round(limits.cpuCores * 100) / 100)} ${limits.cpuCores === 1 ? 'core' : 'cores'}`,
        memory:
            limits.memoryMiB === null
                ? null
                : limits.memoryMiB >= 1024
                  ? `${String(Math.round((limits.memoryMiB / 1024) * 100) / 100)} GiB`
                  : `${String(Math.round(limits.memoryMiB))} MiB`,
    }
}

// ─── Digests ────────────────────────────────────────────────────────────────

export interface DigestView {
    state: 'recorded' | 'missing' | 'pending'
    short: string | null
    full: string | null
    /** Why it is missing; null when recorded or not produced yet. */
    note: string | null
}

/** A digest short enough for a cell; the full value stays in the tooltip. */
export function shortDigest(digest: string | null, length = 19): string | null {
    if (digest === null || digest === '') return null
    const value = digest.trim()
    if (value.length <= length) return value
    return `${value.slice(0, length)}…`
}

export function artifactDigestView(
    artifact: Pick<
        BuildArtifact,
        'digest' | 'digestState' | 'digestFailureReason'
    >
): DigestView {
    if (artifact.digestState === 'missing' || artifact.digest === null) {
        return {
            state: 'missing',
            short: null,
            full: null,
            note:
                artifact.digestFailureReason ??
                'The digest was not recorded for this artifact.',
        }
    }
    return {
        state: 'recorded',
        short: shortDigest(artifact.digest),
        full: artifact.digest,
        note: null,
    }
}

export function attemptDigestView(
    attempt: Pick<BuildAttempt, 'state' | 'imageDigest'>
): DigestView {
    if (attempt.imageDigest !== null) {
        return {
            state: 'recorded',
            short: shortDigest(attempt.imageDigest),
            full: attempt.imageDigest,
            note: null,
        }
    }
    // A succeeded attempt must carry a digest; an earlier state simply has not
    // produced one yet. Neither is a guessed tag.
    if (attempt.state === 'succeeded') {
        return {
            state: 'missing',
            short: null,
            full: null,
            note: 'This successful build recorded no image digest.',
        }
    }
    return { state: 'pending', short: null, full: null, note: null }
}

// ─── Source refs ────────────────────────────────────────────────────────────

/** A commit is shortened; a branch or tag is shown as it is. */
export function shortSourceRef(ref: string | null): string | null {
    if (ref === null || ref.trim() === '') return null
    return /^[0-9a-f]{40}$/i.test(ref) ? ref.slice(0, 7) : ref
}

// ─── Logs ───────────────────────────────────────────────────────────────────

/**
 * The most lines the viewer keeps in memory. The runtime keeps a bounded capture
 * too (`truncated`), so both bounds are surfaced rather than hidden.
 */
export const MAX_BUILD_LOG_LINES = 2_000

export type BuildLogEntry = Omit<BuildLogLine, 'attemptId'>

export interface BuildLogWindow {
    /** Oldest first. */
    lines: BuildLogEntry[]
    /** Lines this merge removed from the front because the window is full. */
    dropped: number
}

/**
 * Merge history and live lines by `seq`, oldest first, keeping the newest
 * `limit`.
 *
 * The SSE feed re-delivers the line it resumes from, and a reconnect can repeat a
 * window; `seq` is the one identity that makes that exact. A cap therefore never
 * drops a fresh line in favour of an old one.
 */
export function mergeBuildLogLines(
    previous: readonly BuildLogEntry[],
    incoming: readonly BuildLogEntry[],
    limit = MAX_BUILD_LOG_LINES
): BuildLogWindow {
    const bySeq = new Map<number, BuildLogEntry>()
    for (const line of previous) bySeq.set(line.seq, line)
    for (const line of incoming) bySeq.set(line.seq, line)
    const ascending = [...bySeq.values()].sort(
        (left, right) => left.seq - right.seq
    )
    const excess = Math.max(0, ascending.length - Math.max(1, limit))
    return { lines: ascending.slice(excess), dropped: excess }
}

export function logRedactions(lines: readonly BuildLogEntry[]): number {
    return lines.reduce((total, line) => total + line.redactions, 0)
}

/** The time of day in UTC, because every timestamp on the contract is UTC. */
export function logTime(at: string): string {
    const date = new Date(at)
    if (Number.isNaN(date.getTime())) return at
    return date.toISOString().slice(11, 19)
}

function logLevel(text: string): 'error' | 'warn' | undefined {
    if (/\b(error|fatal|panic|exception)\b/i.test(text)) return 'error'
    if (/\bwarn(ing)?\b/i.test(text)) return 'warn'
    return undefined
}

export interface LogWindowNotice {
    truncated: boolean
    text: string | null
}

/**
 * What the viewer says about the part of the log it cannot show. The server's
 * capture bound and this window's own bound are separate facts and are named
 * separately.
 */
export function logWindowNotice(options: {
    serverTruncated: boolean
    totalLines: number | null
    shown: number
    dropped: number
}): LogWindowNotice {
    if (options.serverTruncated) {
        return {
            truncated: true,
            text: 'The build reached the runtime’s capture limit; earlier lines were dropped by the server.',
        }
    }
    if (options.dropped > 0) {
        return {
            truncated: true,
            text:
                options.totalLines === null
                    ? `Showing the newest ${String(options.shown)} lines; older lines are outside this window.`
                    : `Showing the newest ${String(options.shown)} of ${String(options.totalLines)} lines.`,
        }
    }
    if (options.totalLines !== null && options.totalLines > options.shown) {
        return {
            truncated: true,
            text: `Showing ${String(options.shown)} of ${String(options.totalLines)} lines; older lines are outside this window.`,
        }
    }
    return { truncated: false, text: null }
}

/** The `LogViewer` shape: the platform's stage markers are prefixed, stderr is not relabelled. */
export function logViewerLines(lines: readonly BuildLogEntry[]): {
    id: string
    at: string
    text: string
    level: 'error' | 'warn' | undefined
}[] {
    return lines.map((line) => ({
        id: String(line.seq),
        at: logTime(line.at),
        text: line.stream === 'stage' ? `[stage] ${line.text}` : line.text,
        level: logLevel(line.text),
    }))
}

// ─── Registry images ────────────────────────────────────────────────────────

export interface ImageReferenceParts {
    repository: string
    tag: string | null
    digest: string | null
}

/**
 * Split a runnable reference without inventing anything: `@` separates a digest,
 * and a `:` after the last `/` is a tag (so `registry.example:5000/app` keeps its
 * port in the repository).
 */
export function parseImageReference(reference: string): ImageReferenceParts {
    const trimmed = reference.trim()
    const at = trimmed.indexOf('@')
    const digest = at === -1 ? null : trimmed.slice(at + 1) || null
    const withoutDigest = at === -1 ? trimmed : trimmed.slice(0, at)
    const lastSlash = withoutDigest.lastIndexOf('/')
    const lastColon = withoutDigest.lastIndexOf(':')
    if (lastColon > lastSlash) {
        return {
            repository: withoutDigest.slice(0, lastColon),
            tag: withoutDigest.slice(lastColon + 1) || null,
            digest,
        }
    }
    return { repository: withoutDigest, tag: null, digest }
}

export interface RegistryImageReference {
    tag: string | null
    digest: string | null
    /** What the row calls this image: the tag, else a short digest, else "Untagged". */
    label: string
}

/**
 * The server's fields win; parsing the reference only fills a field the server
 * left null. It never turns a tag into a digest or the other way around.
 */
export function registryImageReference(
    image: Pick<BuildRegistryImage, 'reference' | 'tag' | 'digest'>
): RegistryImageReference {
    const parsed = parseImageReference(image.reference)
    const tag = image.tag ?? parsed.tag
    const digest = image.digest ?? parsed.digest
    return {
        tag,
        digest,
        label:
            tag ??
            (digest === null
                ? 'Untagged'
                : (shortDigest(digest) ?? 'Untagged')),
    }
}

// ─── Scans ──────────────────────────────────────────────────────────────────

const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'unknown'] as const

export type BuildSeverity = (typeof SEVERITY_ORDER)[number]

export interface ScanSeverity {
    key: BuildSeverity
    label: string
    count: number
}

export interface ScanSummary {
    available: boolean
    status: BuildVulnerabilitySummary['status']
    total: number
    severities: ScanSeverity[]
    /** "2 critical, 1 high", "No known vulnerabilities", or "Not scanned". */
    words: string
    scanner: string | null
    scannedAt: string | null
    reason: string | null
    manualCommand: string | null
}

function severityLabel(severity: BuildSeverity): string {
    return `${severity.charAt(0).toUpperCase()}${severity.slice(1)}`
}

/**
 * The stored verdict as words. An `unavailable` summary is "Not scanned" with
 * the manual command; it is never painted as zero findings.
 */
export function scanSummary(summary: BuildVulnerabilitySummary): ScanSummary {
    const severities = SEVERITY_ORDER.map((key) => ({
        key,
        label: severityLabel(key),
        count: summary.counts[key],
    }))
    const total = severities.reduce((sum, row) => sum + row.count, 0)
    const base = {
        status: summary.status,
        total,
        severities,
        scanner: summary.scanner,
        scannedAt: summary.scannedAt,
        reason: summary.reason,
        manualCommand: summary.manualCommand,
    }
    if (summary.status === 'unavailable') {
        return { ...base, available: false, words: 'Not scanned' }
    }
    const reported = severities.filter((row) => row.count > 0)
    return {
        ...base,
        available: true,
        words:
            reported.length === 0
                ? 'No known vulnerabilities'
                : reported
                      .map(
                          (row) =>
                              `${String(row.count)} ${row.label.toLowerCase()}`
                      )
                      .join(', '),
    }
}

// ─── Evidence ───────────────────────────────────────────────────────────────

export interface EvidenceView {
    tone: Tone
    word: string
    note: string | null
    command: string | null
}

export function sbomView(sbom: BuildSbom): EvidenceView {
    if (sbom.status === 'generated') {
        return {
            tone: 'live',
            word: 'Generated',
            note:
                sbom.format === null
                    ? null
                    : `${sbom.format}${sbom.packageCount === null ? '' : `, ${String(sbom.packageCount)} packages`}`,
            command: null,
        }
    }
    if (sbom.status === 'skipped') {
        return {
            tone: 'idle',
            word: 'Skipped',
            note: sbom.reason ?? 'No SBOM was requested for this build.',
            command: sbom.manualCommand,
        }
    }
    return {
        tone: 'idle',
        word: 'Unavailable',
        note: sbom.reason ?? 'No SBOM was stored for this image.',
        command: sbom.manualCommand,
    }
}

export function provenanceView(provenance: BuildProvenance): EvidenceView {
    if (provenance.status === 'attested') {
        return {
            tone: 'live',
            word: 'Attested',
            note: provenance.predicateType ?? provenance.builder,
            command: null,
        }
    }
    if (provenance.status === 'skipped') {
        return {
            tone: 'idle',
            word: 'Skipped',
            note:
                provenance.reason ??
                'No provenance was requested for this build.',
            command: provenance.manualCommand,
        }
    }
    return {
        tone: 'idle',
        word: 'Missing',
        note:
            provenance.reason ??
            'No provenance statement was stored for this image.',
        command: provenance.manualCommand,
    }
}

export function signatureView(
    signature: BuildArtifact['signature']
): EvidenceView {
    switch (signature.status) {
        case 'verified':
            return {
                tone: 'live',
                word: 'Verified',
                note: signature.detail,
                command: null,
            }
        case 'failed':
            return {
                tone: 'fault',
                word: 'Failed',
                note: signature.detail,
                command: null,
            }
        case 'skipped':
            return {
                tone: 'idle',
                word: 'Skipped',
                note: signature.detail ?? 'No signature check was requested.',
                command: null,
            }
        case 'unavailable':
            return {
                tone: 'idle',
                word: 'Unavailable',
                note:
                    signature.detail ??
                    'The signature could not be checked here.',
                command: null,
            }
    }
}

// ─── Capabilities ───────────────────────────────────────────────────────────

export function credentialSourceLabel(
    source: BuildCapabilities['registry']['credentialSource']
): string {
    return source === 'platform'
        ? 'Platform registry (DEPLOYER_REGISTRY)'
        : source === 'project'
          ? 'Project credential'
          : 'No credential'
}

export function provenanceModeLabel(
    mode: BuildCapabilities['provenance']['mode']
): string {
    return mode === 'buildx'
        ? 'Buildx attestation'
        : mode === 'statement'
          ? 'in-toto statement'
          : 'Unavailable'
}

export function fallbackPolicyLabel(
    policy: BuildCapabilities['buildServer']['fallbackPolicy']
): string {
    if (policy === null) return 'Not set'
    return policy === 'local'
        ? 'Build locally on the deploy node'
        : 'Fail the build'
}

export function buildServerSummary(
    server: BuildCapabilities['buildServer']
): string {
    if (!server.enabled) return 'No remote build server is enabled.'
    const name = server.label ?? server.name ?? 'Remote build server'
    return server.concurrency === null
        ? `${name}, concurrency not reported.`
        : `${name}, ${String(server.concurrency)} concurrent ${server.concurrency === 1 ? 'build' : 'builds'}.`
}

// ─── Registry credentials ───────────────────────────────────────────────────

/**
 * Was this failure a 401/403 refusal? A refusal is a scope requirement, not an
 * outage, and must not be drawn as "the list could not be read".
 */
export function isAccessDenied(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown; code?: unknown } | null
    }
    const denied = (value: unknown): boolean =>
        value === 401 ||
        value === 403 ||
        value === 'UNAUTHORIZED' ||
        value === 'FORBIDDEN'
    return (
        denied(candidate.code) ||
        denied(candidate.status) ||
        denied(candidate.data?.status) ||
        denied(candidate.data?.code)
    )
}

export interface CredentialStateView {
    tone: Tone
    word: string
    note: string | null
}

export function credentialState(
    credential: Pick<BuildRegistryCredential, 'isActive' | 'hasPassword'>
): CredentialStateView {
    if (!credential.isActive) {
        return {
            tone: 'idle',
            word: 'Disabled',
            note: 'Kept but never used.',
        }
    }
    if (!credential.hasPassword) {
        return {
            tone: 'fault',
            word: 'No secret',
            note: 'Pushes and private pulls will fail until a password is saved.',
        }
    }
    return { tone: 'live', word: 'Ready', note: null }
}

/**
 * The host as the runtime stores it: lower-case, no scheme, no path, no
 * trailing slash. `null` means the field does not name a host.
 */
export function normalizeRegistryHost(value: string): string | null {
    const withoutScheme = value
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
    const host = (withoutScheme.split('/')[0] ?? '').replace(/\/+$/, '')
    if (host === '' || /\s/.test(host)) return null
    return host
}

/** A hint when what the operator typed will be saved as a different string. */
export function registryHostHint(value: string): string | null {
    const host = normalizeRegistryHost(value)
    if (host === null) return null
    return host === value.trim() ? null : `Saved as ${host}.`
}

// ─── Garbage collection ─────────────────────────────────────────────────────

export interface GcRepositoryGroup {
    repository: string
    candidates: BuildRegistryGcResult['candidates']
}

/** Candidates grouped by repository, repositories in lexical order. */
export function groupGcCandidates(
    candidates: readonly BuildRegistryGcResult['candidates'][number][]
): GcRepositoryGroup[] {
    const groups = new Map<string, BuildRegistryGcResult['candidates']>()
    for (const candidate of candidates) {
        const current = groups.get(candidate.repository) ?? []
        current.push(candidate)
        groups.set(candidate.repository, current)
    }
    return [...groups.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([repository, rows]) => ({ repository, candidates: rows }))
}

export interface GcSummary {
    dryRun: boolean
    candidateCount: number
    deletedCount: number
    refusedCount: number
    repositoryCount: number
    /** Bytes the registry reported, or null when it cannot report them. */
    reclaimedBytes: number | null
    /** "Dry run: 3 tags would be deleted". */
    headline: string
    /** A supporting sentence; never paints a refused delete as reclaimed space. */
    detail: string
    registryError: string | null
}

export function gcSummary(result: BuildRegistryGcResult): GcSummary {
    const candidates = result.candidates.length
    const deleted = result.deleted.length
    const refused = result.refused.length
    const repositories = new Set(
        result.candidates.map((candidate) => candidate.repository)
    ).size
    const tagWord = (count: number) => (count === 1 ? 'tag' : 'tags')
    const headline = result.dryRun
        ? candidates === 0
            ? 'Dry run: nothing would be deleted'
            : `Dry run: ${String(candidates)} ${tagWord(candidates)} would be deleted`
        : deleted === 0
          ? 'No tags were deleted'
          : `Deleted ${String(deleted)} ${tagWord(deleted)}`
    const detail = result.dryRun
        ? `${String(candidates)} candidate${candidates === 1 ? '' : 's'} across ${String(repositories)} ${repositories === 1 ? 'repository' : 'repositories'}; ${String(refused)} refused.`
        : `${String(deleted)} deleted, ${String(refused)} refused, ${String(repositories)} ${repositories === 1 ? 'repository' : 'repositories'} considered.`
    return {
        dryRun: result.dryRun,
        candidateCount: candidates,
        deletedCount: deleted,
        refusedCount: refused,
        repositoryCount: repositories,
        reclaimedBytes: result.reclaimedBytes,
        headline,
        detail,
        registryError: result.registryError,
    }
}
