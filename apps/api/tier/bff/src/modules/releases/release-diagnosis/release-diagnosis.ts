import type {
    ReleaseAutoRollback,
    ReleaseDiagnosis,
    ReleaseDiagnosisCode,
    ReleaseDiagnosisEvidence,
    ReleaseDiagnosisFinding,
    ReleaseDiagnosisSeverity,
    ReleasePhase,
    ReleaseSecurityScan,
    ReleaseVerification,
} from '@deployer/bff-contracts'

/**
 * FEAT-097: deterministic, advice-only diagnosis for a failed release.
 *
 * ── WHY THERE IS NO MODEL HERE ──────────────────────────────────────────────
 * A release failure is a short list of well-known shapes (a missing env var, a
 * refused image pull, exit 137, a 502 at the ingress). The value of this module
 * is that it only says what the recorded evidence supports: every finding is
 * attached to the exact error/log/metadata snippet that matched it. If nothing
 * matches it returns no findings and says so — it never guesses a root cause.
 *
 * ── WHY THE OUTPUT IS SANITIZED HERE, NOT IN THE SCREEN ─────────────────────
 * Logs are written by many different processes and may contain environment
 * values, tokens or credentials. The evidence text is redacted and truncated
 * before it leaves this function, so a future caller cannot accidentally render
 * a secret the BFF already knew about.
 */

/** The newest lines inspected; the rest of the log is reported as truncated, never silently ignored. */
export const DIAGNOSIS_MAX_LOG_LINES = 200

/** Enough to explain a failure, small enough to read without turning the page into a log dump. */
const MAX_FINDINGS = 6
const MAX_EVIDENCE = 3
const MAX_EVIDENCE_CHARS = 280

const REDACTED = '<redacted>'

export type ReleaseDiagnosisLogLine = {
    text: string
    level: 'debug' | 'info' | 'warn' | 'error'
    phase: string | null
    step: string | null
    stage: string | null
    at: string | null
    /**
     * The structured error a log row carries beside its message (`metadata.errorMessage`
     * and friends). The queue failure line is generic; the real error lives here.
     */
    detail: string | null
}

/** The readiness gate as the runtime recorded it (`metadata.healthGate`). */
export type ReleaseDiagnosisHealthGate = {
    passed: boolean
    mode: string
    healthCheckUrl: string | null
    healthCheckPath: string | null
    verifiedAt: string | null
}

/** The container start/failure record (`metadata.containerLifecycle`). */
export type ReleaseDiagnosisContainerLifecycle = {
    status: string | null
    error: string | null
    containerId: string | null
    containerName: string | null
    containerImage: string | null
    startedAt: string | null
    failedAt: string | null
}

export type ReleaseDiagnosisMetadata = {
    healthGate: ReleaseDiagnosisHealthGate | null
    autoRollback: ReleaseAutoRollback | null
    containerLifecycle: ReleaseDiagnosisContainerLifecycle | null
    securityScan: ReleaseSecurityScan | null
    verification: ReleaseVerification | null
}

export type ReleaseDiagnosisInput = {
    releaseId: string
    status: ReleaseDiagnosis['status']
    errorMessage: string | null
    phases: readonly ReleasePhase[]
    metadata: ReleaseDiagnosisMetadata
    logs: readonly ReleaseDiagnosisLogLine[]
    /** True when the runtime has older lines than the list above (the service knows the total). */
    logsTruncated?: boolean
}

/** Everything the contract needs except the timestamp the service adds when it answers. */
export type ReleaseDiagnosisDraft = Omit<ReleaseDiagnosis, 'generatedAt'>

type CandidateSource = 'error' | 'log' | 'metadata' | 'health'

type Candidate = {
    source: CandidateSource
    level: ReleaseDiagnosisLogLine['level'] | null
    phase: string | null
    step: string | null
    stage: string | null
    at: string | null
    /** The raw text used for matching and sanitized only when it becomes evidence. */
    raw: string
    lower: string
}

type RuleMatch = {
    cause: string
    evidence: ReleaseDiagnosisEvidence[]
    nextActions: readonly string[]
}

type Rule = {
    code: ReleaseDiagnosisCode
    title: string
    severity: ReleaseDiagnosisSeverity
    /** Lower runs first inside a severity band; a more specific cause comes before a symptom. */
    priority: number
    match: (input: PreparedInput) => RuleMatch | null
}

type PreparedInput = {
    input: ReleaseDiagnosisInput
    candidates: Candidate[]
    logCandidates: Candidate[]
    errorCandidate: Candidate | null
    failedPhase: ReleasePhase | null
    scannedLines: number
    logsTruncated: boolean
}

/**
 * Remove the things a log line must never publish: URL credentials, secret-like
 * key/value pairs, every ALL_CAPS environment assignment, bearer tokens, common
 * token shapes, Docker auth blobs, cookies and request bodies. Then bound the
 * result so one pathological line cannot flood the panel.
 */
export function sanitizeEvidenceText(input: string): string {
    let text = input.replace(/\s+/g, ' ').trim()

    // Authorization schemes first: `Bearer <token>` and `Basic <blob>`.
    text = text.replace(/\b(Bearer|Basic)\s+[^\s,;]+/gi, `$1 ${REDACTED}`)
    // An Authorization header can carry an arbitrary scheme; consume the value
    // up to the next separator, not just the first word.
    text = text.replace(
        /\bauthorization\s*[:=]\s*[^,;}]+/gi,
        `authorization: ${REDACTED}`
    )

    // Credentials embedded in a URL: scheme://user:password@host -> scheme://<redacted>@host
    text = text.replace(
        /\b([a-z][a-z0-9+.-]*:\/\/)([^/\s@]+)@/gi,
        `$1${REDACTED}@`
    )

    // JSON-ish secret fields: "password": "hunter2", 'token': abc.
    text = text.replace(
        /("?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth|credential)"?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi,
        `$1${REDACTED}`
    )

    // Secret-ish assignments keep their KEY (it names what is missing) and lose
    // their value: token=..., apiKey=..., password=...
    text = text.replace(
        /\b([A-Za-z_][A-Za-z0-9_.-]*(?:key|token|secret|password|passwd|pass|pwd|auth|credential|signature)[A-Za-z0-9_.-]*)\s*=\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi,
        `$1=${REDACTED}`
    )

    // Every ALL_CAPS environment assignment loses its value, even when the name
    // looks harmless: the module cannot know which environment values are secret.
    text = text.replace(
        /\b([A-Z][A-Z0-9_]{1,})\s*=\s*("[^"]*"|'[^']*'|[^\s,;]+)/g,
        `$1=${REDACTED}`
    )

    // Credentials carried in a query string (?token=..., &signature=...).
    text = text.replace(
        /([?&](?:token|key|signature|password|secret|auth|credential)=)[^&\s]+/gi,
        `$1${REDACTED}`
    )

    // Cookies and request bodies are not needed to name a failure.
    text = text.replace(
        /\b(set-cookie|cookie)\s*:\s*[^,;}]+/gi,
        `$1: ${REDACTED}`
    )
    text = text.replace(
        /("?(?:body|requestBody|payload)"?\s*[:=]\s*)("[^"]*"|[^\s,;}]+)/gi,
        `$1${REDACTED}`
    )

    // Common token shapes that do not carry an assignment.
    text = text.replace(
        /\b(?:ghp|gho|ghu|ghs|ghr|glpat|sk|pk)_[A-Za-z0-9_-]{8,}\b/g,
        REDACTED
    )
    text = text.replace(
        /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
        REDACTED
    )

    // Docker registry auth (a base64 user:password blob).
    text = text.replace(
        /\bauth\s*[:=]\s*[A-Za-z0-9+/=]{16,}/gi,
        `auth=${REDACTED}`
    )

    return text.length <= MAX_EVIDENCE_CHARS
        ? text
        : `${text.slice(0, MAX_EVIDENCE_CHARS - 1)}…`
}

function candidate(
    source: CandidateSource,
    raw: string | null | undefined,
    extra: {
        level?: ReleaseDiagnosisLogLine['level'] | null
        phase?: string | null
        step?: string | null
        stage?: string | null
        at?: string | null
    } = {}
): Candidate | null {
    const text = raw?.trim() ?? ''
    if (text === '') return null
    return {
        source,
        level: extra.level ?? null,
        phase: extra.phase ?? null,
        step: extra.step ?? null,
        stage: extra.stage ?? null,
        at: extra.at ?? null,
        raw: text,
        lower: text.toLowerCase(),
    }
}

function matchesAny(item: Candidate, patterns: readonly RegExp[]): boolean {
    return patterns.some((pattern) => pattern.test(item.lower))
}

function collect(
    candidates: readonly Candidate[],
    predicate: (item: Candidate) => boolean
): ReleaseDiagnosisEvidence[] {
    const seen = new Set<string>()
    const evidence: ReleaseDiagnosisEvidence[] = []
    for (const item of candidates) {
        if (!predicate(item)) continue
        const key = item.raw
        if (seen.has(key)) continue
        seen.add(key)
        evidence.push({
            source: item.source,
            level: item.level,
            phase: item.phase,
            step: item.step,
            stage: item.stage,
            text: sanitizeEvidenceText(item.raw),
            at: item.at,
        })
        if (evidence.length >= MAX_EVIDENCE) break
    }
    return evidence
}

function metadataEvidence(
    text: string,
    source: CandidateSource,
    step: string | null,
    at: string | null
): ReleaseDiagnosisEvidence {
    return {
        source,
        level: null,
        phase: null,
        step,
        stage: null,
        text: sanitizeEvidenceText(text),
        at,
    }
}

const PRE_DEPLOY_PATTERNS: readonly RegExp[] = [
    /pre[ _-]?deploy command (exited|timed out|failed)/,
    /\bpre[ _-]?deploy\b.*\b(failed|error|exited|timed out|non-zero)\b/,
    /\bmigrations?\b.*\b(failed|error|timed out|non-zero)\b/,
    /\b(failed|error)\b.*\bmigrations?\b/,
    /\bmigrate\b.*\b(failed|error|timed out)\b/,
    /(prisma|flyway|alembic|liquibase).*\b(failed|error)\b/,
]

const ENV_PATTERNS: readonly RegExp[] = [
    /\bmissing required (environment variable|env var|environment value|secret|variable)\b/,
    /\b(environment variable|env var|environment value)\b.*\b(missing|not set|undefined|required|empty)\b/,
    /\b(secret|config)\b.*\b(not found|missing|does not exist|unable to (find|resolve)|not mounted)\b/,
    /\b(required variable|variable)\b.*\b(missing a value|is required|not set)\b/,
    /\binvalid (secret|config) reference\b/,
    /\binvalid (value|format) for (environment variable|env var|secret)\b/,
    /\b(environment variable|env var|secret)\b.*\binvalid\b/,
    /\bfailed to (resolve|read) (secret|environment variable)\b/,
    /\b(secret|env)\b.*\bkey\b.*\b(not found|missing)\b/,
]

const IMAGE_PULL_PATTERNS: readonly RegExp[] = [
    /pull access denied/,
    /\bmanifest unknown\b/,
    /\bmanifest for .* not found\b/,
    /\bno matching manifest\b/,
    /\bunauthorized: authentication required\b/,
    /\b(unauthorized|forbidden)\b.*\b(image|registry|pull)\b/,
    /\bdenied: requested access to the resource is denied\b/,
    /\bfailed to (pull|resolve) image\b/,
    /\bimage pull (failed|error)\b/,
    /\berror response from daemon\b.*\b(pull|manifest|unauthorized|denied)\b/,
    /\bdocker login\b/,
    /\btoomanyrequests\b/,
]

const BUILD_PATTERNS: readonly RegExp[] = [
    /failed to solve/,
    /dockerfile parse error/,
    /failed to compute cache key/,
    /returned a non-zero code/,
    /executor failed running/,
    /\bnpm err!/,
    /\berr_pnpm_/,
    /\byarn\b.*\berror\b/,
    /\berror ts\d+\b/,
    /\bmodule not found\b/,
    /error during build/,
    /\bbuild (command )?(failed|exited with)\b/,
    /\b(compilation|compile) failed\b/,
    /\bbuild failed\b/,
]

const PERMISSION_PATTERNS: readonly RegExp[] = [
    /permission denied/,
    /\beacces\b/,
    /\boperation not permitted\b/,
    /\beperm\b/,
]

const DISK_PATTERNS: readonly RegExp[] = [
    /no space left on device/,
    /\benospc\b/,
    /\bdisk (is )?full\b/,
    /\bdisk quota exceeded\b/,
    /\bnot enough space\b/,
]

const OOM_PATTERNS: readonly RegExp[] = [
    /\boomkilled\b/,
    /\bout of memory\b/,
    /\boutofmemoryerror\b/,
    /\bexit (code|status)\s*[:=]?\s*137\b/,
    /\bexited with (code|status) 137\b/,
    /\b137\b.*\b(oom|killed)\b/,
    /\bkilled\b.*\bmemory\b/,
]

const PORT_PATTERNS: readonly RegExp[] = [
    /connection refused/,
    /\beconnrefused\b/,
    /address already in use/,
    /\beaddrinuse\b/,
    /\bport\b.*\balready allocated\b/,
    /\bbind: address already in use\b/,
]

const HEALTH_PATTERNS: readonly RegExp[] = [
    /readiness health gate (failed|did not pass)/,
    /health ?check.*\b(timed out|timeout|failed)\b/,
    /healthcheck.*\b(timed out|failed)\b/,
    /\bprobe\b.*\b(timed out|failed|did not answer)\b/,
    /\bunexpected status code\b/,
    /\bhealth ?check\b.*\bnon-2xx\b/,
    /\bhealth ?check\b.*\b(returned|answered)\b.*\b(4\d\d|5\d\d)\b/,
    /\bhealth\b.*\bstatus code (4\d\d|5\d\d)\b/,
]

const ROUTE_PATTERNS: readonly RegExp[] = [
    /\bbad gateway\b/,
    /\bno available server\b/,
    /\bgateway timeout\b/,
    /\btraefik\b.*\b(error|failed|unavailable|no such host)\b/,
    /\broute\b.*\b(502|504|failed|unavailable)\b/,
    /\b(502|504)\b.*\b(traefik|route|upstream|proxy|gateway)\b/,
]

function isBuildCandidate(item: Candidate): boolean {
    return (
        item.source === 'error' ||
        (item.phase?.toLowerCase().includes('build') ?? false) ||
        (item.step?.toLowerCase().includes('build') ?? false) ||
        item.stage?.toLowerCase() === 'build'
    )
}

function isHealthCandidate(item: Candidate): boolean {
    return (
        item.source === 'health' ||
        (item.phase?.toLowerCase().includes('health') ?? false) ||
        (item.step?.toLowerCase().includes('health') ?? false) ||
        (item.step?.toLowerCase().includes('readiness') ?? false) ||
        item.stage?.toLowerCase() === 'health' ||
        matchesAny(item, HEALTH_PATTERNS)
    )
}

const RULES: readonly Rule[] = [
    {
        code: 'scanner_blocked',
        title: 'The image scan blocked the deployment',
        severity: 'blocker',
        priority: 5,
        match: ({ input, logCandidates }) => {
            const scan = input.metadata.securityScan
            if (scan?.status === 'blocked') {
                const scanners =
                    scan.scanners.length === 0
                        ? ''
                        : ` (scanners: ${scan.scanners.join(', ')})`
                return {
                    cause: 'The sealed image-scan policy blocked the image before the rollout because findings reached the configured severity threshold.',
                    evidence: [
                        metadataEvidence(
                            `Image security scan blocked: ${String(scan.totalFindings)} finding(s) at or above ${scan.threshold}${scanners}.`,
                            'metadata',
                            'security_scan',
                            scan.scannedAt
                        ),
                    ],
                    nextActions: [
                        'Open the image security scan from this deployment and update or remove the packages above the threshold.',
                        'If the threshold is wrong for this service, change the scan policy and deploy again.',
                        'No container was started for the blocked image, so there is no running version from this attempt to stop.',
                    ],
                }
            }
            const evidence = collect(logCandidates, (item) =>
                matchesAny(item, [
                    /\b(security scan|image scan|scanner gate)\b.*\b(blocked|refused|failed)\b/,
                ])
            )
            if (evidence.length === 0) return null
            return {
                cause: 'The image-scan gate blocked the image before the rollout, according to the build log.',
                evidence,
                nextActions: [
                    'Open the image security scan and update or remove the packages above the threshold.',
                    'Re-run the scan policy decision before deploying this image again.',
                    'Confirm the deployment stopped before any new container was started.',
                ],
            }
        },
    },
    {
        code: 'pre_deploy_failed',
        title: 'The pre-deploy or migration step failed',
        severity: 'blocker',
        priority: 10,
        match: ({ candidates }) => {
            const evidence = collect(candidates, (item) => {
                if (matchesAny(item, PRE_DEPLOY_PATTERNS)) return true
                if (item.level !== 'error') return false
                const phase = item.phase?.toLowerCase() ?? ''
                const step = item.step?.toLowerCase() ?? ''
                return (
                    phase.includes('pre_deploy') ||
                    step.includes('pre_deploy_command')
                )
            })
            if (evidence.length === 0) return null
            const text = evidence
                .map((item) => item.text.toLowerCase())
                .join(' ')
            const cause =
                text.includes('timed out') || text.includes('timeout')
                    ? 'The pre-deploy command timed out before the rollout, so the deployment stopped with the previous version still serving.'
                    : text.includes('exit code') ||
                        text.includes('exited with') ||
                        text.includes('non-zero')
                      ? 'The pre-deploy command exited non-zero, so the deployment stopped before the new container was started.'
                      : 'A migration or pre-deploy step failed before the rollout could start.'
            return {
                cause,
                evidence,
                nextActions: [
                    'Open the pre-deploy output in this deployment log and fix the failing migration or command.',
                    'Run the same command against a copy of the target database and confirm it exits 0.',
                    'Deploy again after the command succeeds; the previous version kept serving during this attempt.',
                ],
            }
        },
    },
    {
        code: 'auto_rollback_failed',
        title: 'The automatic rollback also failed',
        severity: 'blocker',
        priority: 12,
        match: ({ input }) => {
            const rollback = input.metadata.autoRollback
            if (rollback?.status !== 'failed') return null
            const target =
                rollback.targetDeploymentId === null
                    ? ''
                    : ` to deployment ${rollback.targetDeploymentId.slice(0, 8)}`
            const reason = rollback.reason ?? 'no reason was recorded'
            return {
                cause: 'The deployment failed and the automatic restore of the previous version also failed, so the last healthy version may not be serving.',
                evidence: [
                    metadataEvidence(
                        `Automatic rollback${target} failed: ${reason}`,
                        'metadata',
                        'auto_rollback',
                        rollback.recordedAt
                    ),
                ],
                nextActions: [
                    'Check whether the previous deployment is still answering; restore it manually if it is not.',
                    'Read the rollback error in this deployment log before trying another deployment.',
                    'Fix the restore failure before deploying again, or the same failed state will repeat.',
                ],
            }
        },
    },
    {
        code: 'env_missing',
        title: 'A required environment variable or secret is missing',
        severity: 'blocker',
        priority: 20,
        match: ({ candidates }) => {
            const evidence = collect(candidates, (item) =>
                matchesAny(item, ENV_PATTERNS)
            )
            if (evidence.length === 0) return null
            return {
                cause: 'The deployment needed an environment variable or secret reference that was unavailable, so the process could not start or build.',
                evidence,
                nextActions: [
                    'Open the service environment settings and confirm the key is defined for this environment.',
                    'Check that the secret exists in the target environment and is referenced by name, not by value.',
                    'Deploy again after the configuration is fixed; this screen never reads or shows the value.',
                ],
            }
        },
    },
    {
        code: 'image_pull_failed',
        title: 'The image could not be pulled',
        severity: 'blocker',
        priority: 25,
        match: ({ candidates }) => {
            const evidence = collect(candidates, (item) =>
                matchesAny(item, IMAGE_PULL_PATTERNS)
            )
            if (evidence.length === 0) return null
            return {
                cause: 'The runtime could not pull the deployment image; the registry refused access or the tag/digest does not exist.',
                evidence,
                nextActions: [
                    "Check the registry credential for the image's host and that it can read this repository.",
                    'Confirm the image tag or digest exists and the service still points at it.',
                    'Retry only after fixing the credential or tag; the same pull will fail again otherwise.',
                ],
            }
        },
    },
    {
        code: 'build_failed',
        title: 'The image build failed',
        severity: 'blocker',
        priority: 30,
        match: ({ candidates }) => {
            const evidence = collect(
                candidates.filter(isBuildCandidate),
                (item) => matchesAny(item, BUILD_PATTERNS)
            )
            if (evidence.length === 0) return null
            return {
                cause: 'The image build failed before any new container was started; the builder output names the failing instruction or command.',
                evidence,
                nextActions: [
                    'Open the build step in the log and fix the first failing command or Dockerfile instruction.',
                    'Reproduce the build locally with the same Dockerfile and build arguments.',
                    'Deploy again after the build succeeds; no container from this attempt was started.',
                ],
            }
        },
    },
    {
        code: 'permission_denied',
        title: 'A file or command was denied permission',
        severity: 'blocker',
        priority: 35,
        match: ({ candidates }) => {
            const evidence = collect(candidates, (item) =>
                matchesAny(item, PERMISSION_PATTERNS)
            )
            if (evidence.length === 0) return null
            return {
                cause: 'A file or command was refused permission; the failing step names the path or command it could not use.',
                evidence,
                nextActions: [
                    'Check the owner and mode of the file or mount named in the evidence.',
                    'Run the failing command as the user the container actually uses.',
                    'Deploy again after the permission is fixed; this attempt did not become live.',
                ],
            }
        },
    },
    {
        code: 'disk_full',
        title: 'The node or build ran out of disk space',
        severity: 'blocker',
        priority: 40,
        match: ({ candidates }) => {
            const evidence = collect(candidates, (item) =>
                matchesAny(item, DISK_PATTERNS)
            )
            if (evidence.length === 0) return null
            return {
                cause: 'The node or build ran out of disk space, so a write failed before the deployment could finish.',
                evidence,
                nextActions: [
                    'Free space on the Docker host or prune unused images and build cache.',
                    'Check which mount is full: the build workspace, /var/lib/docker or a service volume.',
                    'Deploy again once the written volume has room.',
                ],
            }
        },
    },
    {
        code: 'oom_killed',
        title: 'The container was killed for using too much memory',
        severity: 'blocker',
        priority: 45,
        match: ({ candidates }) => {
            const evidence = collect(candidates, (item) =>
                matchesAny(item, OOM_PATTERNS)
            )
            if (evidence.length === 0) return null
            return {
                cause: 'The container was killed after exceeding the memory available to it (exit 137 or an OOM kill).',
                evidence,
                nextActions: [
                    "Raise the service's memory limit if the workload legitimately needs more.",
                    'Check the container log around the kill for a leak or a one-off spike.',
                    'Reduce concurrency or batch size before releasing again.',
                ],
            }
        },
    },
    {
        code: 'port_mismatch',
        title: 'The service did not answer on the expected port',
        severity: 'warning',
        priority: 50,
        match: ({ candidates }) => {
            const evidence = collect(candidates, (item) =>
                matchesAny(item, PORT_PATTERNS)
            )
            if (evidence.length === 0) return null
            const text = evidence
                .map((item) => item.text.toLowerCase())
                .join(' ')
            const inUse =
                text.includes('address already in use') ||
                text.includes('eaddrinuse') ||
                text.includes('already allocated')
            return {
                cause: inUse
                    ? 'The container tried to bind a port that was already in use, so it could not start.'
                    : 'A connection to the service port was refused; the app may listen on a different port than the one the deployment probes, or it may not have started.',
                evidence,
                nextActions: [
                    'Confirm the port the app listens on matches the port saved on the service.',
                    'Check that the health path and port point at the process, and that the app binds 0.0.0.0 rather than only localhost.',
                    'Read the readiness step in the log to see which address was actually probed.',
                ],
            }
        },
    },
    {
        code: 'health_check_failed',
        title: 'The health check did not pass',
        severity: 'blocker',
        priority: 55,
        match: ({ input, logCandidates }) => {
            const gate = input.metadata.healthGate
            const verification = input.metadata.verification
            const healthLogs = collect(
                logCandidates,
                (item) =>
                    isHealthCandidate(item) && matchesAny(item, HEALTH_PATTERNS)
            )
            const evidence: ReleaseDiagnosisEvidence[] = []
            if (gate !== null && !gate.passed) {
                const path =
                    gate.healthCheckPath === null
                        ? ''
                        : ` on ${gate.healthCheckPath}`
                evidence.push(
                    metadataEvidence(
                        `Readiness health gate did not pass (mode=${gate.mode}${path}).`,
                        'health',
                        'readiness_gate',
                        gate.verifiedAt
                    )
                )
            }
            if (verification !== null && !verification.ok) {
                const status =
                    verification.statusCode === null
                        ? ''
                        : ` (status ${String(verification.statusCode)})`
                const error =
                    verification.error === null ? '' : `: ${verification.error}`
                evidence.push(
                    metadataEvidence(
                        `Health probe did not answer${status}${error}.`,
                        'health',
                        'health_probe',
                        verification.checkedAt
                    )
                )
            }
            for (const item of healthLogs) {
                if (evidence.length >= MAX_EVIDENCE) break
                evidence.push(item)
            }
            if (evidence.length === 0) return null

            const text = evidence
                .map((item) => item.text.toLowerCase())
                .join(' ')
            const statusCode = verification?.statusCode ?? null
            const gateRejected = gate !== null && !gate.passed
            const cause =
                statusCode !== null && statusCode >= 400
                    ? gateRejected
                        ? `The health endpoint answered HTTP ${String(statusCode)} instead of a 2xx, so the readiness gate rejected the container.`
                        : `The recorded health probe answered HTTP ${String(statusCode)} instead of a 2xx, so the deployment was not considered healthy.`
                    : text.includes('timed out') || text.includes('timeout')
                      ? gateRejected
                          ? 'The health endpoint did not answer before the probe timeout, so the readiness gate rejected the container.'
                          : 'The recorded health probe timed out, so the deployment was not considered healthy.'
                      : gateRejected
                        ? 'The readiness gate did not see the workload become healthy, so the deployment was stopped before it became live.'
                        : 'The recorded health evidence does not show a healthy answer, so the deployment was not considered live.'
            return {
                cause,
                evidence: evidence.slice(0, MAX_EVIDENCE),
                nextActions: [
                    "Open the service's health check settings and confirm the path, port and start period.",
                    'Probe the same health URL from inside the running container to see the actual answer.',
                    'Fix the endpoint before releasing again; raising the timeout only helps if the app eventually answers.',
                ],
            }
        },
    },
    {
        code: 'route_failed',
        title: 'The ingress could not reach the deployment',
        severity: 'warning',
        priority: 60,
        match: ({ candidates }) => {
            const evidence = collect(candidates, (item) =>
                matchesAny(item, ROUTE_PATTERNS)
            )
            if (evidence.length === 0) return null
            return {
                cause: 'The ingress could not reach a healthy backend, so the route answered with a gateway error (502/504) or reported no available server.',
                evidence,
                nextActions: [
                    'Confirm the deployment container is healthy and the route target points at its actual port.',
                    'Open the routing log for the upstream address Traefik tried.',
                    'Retrying alone will produce the same gateway error until the backend answer changes.',
                ],
            }
        },
    },
    {
        code: 'auto_rollback_completed',
        title: 'The previous deployment was restored automatically',
        severity: 'info',
        priority: 70,
        match: ({ input }) => {
            const rollback = input.metadata.autoRollback
            if (rollback?.status !== 'completed') return null
            const target =
                rollback.targetDeploymentId === null
                    ? 'the previous healthy deployment'
                    : `deployment ${rollback.targetDeploymentId.slice(0, 8)}`
            return {
                cause: 'This deployment failed, and the platform automatically restored the previous healthy deployment; this attempt is kept for inspection.',
                evidence: [
                    metadataEvidence(
                        `Automatic rollback completed: ${target} is serving again.`,
                        'metadata',
                        'auto_rollback',
                        rollback.recordedAt
                    ),
                ],
                nextActions: [
                    'Verify the restored deployment answers on its expected URL.',
                    'Fix the cause of this failed attempt before releasing again.',
                    'No manual rollback is needed for this attempt; the previous version was already restored.',
                ],
            }
        },
    },
]

const SEVERITY_RANK: Record<ReleaseDiagnosisSeverity, number> = {
    blocker: 0,
    warning: 1,
    info: 2,
}

/** The line a person needs: the message, plus the structured error when it adds anything. */
function logText(line: ReleaseDiagnosisLogLine): string {
    const text = line.text.trim()
    const detail = line.detail?.trim() ?? ''
    if (detail === '' || text.includes(detail)) return text
    return `${text}: ${detail}`
}

function prepare(input: ReleaseDiagnosisInput): PreparedInput {
    // The caller may hand over a bounded tail; this module bounds it again so a
    // different caller cannot turn diagnosis into an unbounded log scan.
    const window = input.logs.slice(-DIAGNOSIS_MAX_LOG_LINES)
    const logsTruncated =
        input.logs.length > DIAGNOSIS_MAX_LOG_LINES ||
        input.logsTruncated === true
    const errorCandidate = candidate('error', input.errorMessage, {
        level: 'error',
    })
    const lifecycle = input.metadata.containerLifecycle
    const lifecycleCandidate = candidate('metadata', lifecycle?.error ?? null, {
        step: 'container_lifecycle',
    })
    const gate = input.metadata.healthGate
    const gateCandidate =
        gate !== null && !gate.passed
            ? candidate(
                  'health',
                  `Readiness health gate did not pass (mode=${gate.mode}).`,
                  { step: 'readiness_gate' }
              )
            : null
    const verification = input.metadata.verification
    const verificationCandidate =
        verification !== null && !verification.ok
            ? candidate(
                  'health',
                  `Health probe did not answer${verification.statusCode === null ? '' : ` (status ${String(verification.statusCode)})`}${verification.error === null ? '' : `: ${verification.error}`}.`,
                  { step: 'health_probe' }
              )
            : null

    // Newest log lines first, so the evidence shows what was happening at the end.
    const logCandidates = [...window]
        .reverse()
        .map((line) =>
            candidate('log', logText(line), {
                level: line.level,
                phase: line.phase,
                step: line.step,
                stage: line.stage,
                at: line.at,
            })
        )
        .filter((item): item is Candidate => item !== null)

    const metadataCandidates = [
        lifecycleCandidate,
        gateCandidate,
        verificationCandidate,
    ].filter((item): item is Candidate => item !== null)

    return {
        input,
        candidates: [
            ...(errorCandidate === null ? [] : [errorCandidate]),
            ...logCandidates,
            ...metadataCandidates,
        ],
        logCandidates,
        errorCandidate,
        failedPhase:
            input.phases.find((phase) => phase.state === 'failed') ?? null,
        scannedLines: window.length,
        logsTruncated,
    }
}

/**
 * Diagnose a failed release. Pure: the same input always produces the same
 * findings, and no clock or I/O is read here.
 */
export function diagnoseRelease(
    input: ReleaseDiagnosisInput
): ReleaseDiagnosisDraft {
    const prepared = prepare(input)
    const base = {
        releaseId: input.releaseId,
        status: input.status,
        scannedLines: prepared.scannedLines,
        logsTruncated: prepared.logsTruncated,
    }

    if (input.status !== 'failed') {
        return {
            ...base,
            findings: [],
            note:
                input.status === 'cancelled'
                    ? 'The deployment was cancelled rather than failed; there is no failure to diagnose.'
                    : 'This deployment did not fail, so there is no failure to diagnose.',
        }
    }

    const findings: ReleaseDiagnosisFinding[] = []
    for (const rule of RULES) {
        const matched = rule.match(prepared)
        if (matched === null) continue
        findings.push({
            code: rule.code,
            title: rule.title,
            severity: rule.severity,
            cause: matched.cause,
            evidence: matched.evidence.slice(0, MAX_EVIDENCE),
            nextActions: [...matched.nextActions],
        })
    }
    findings.sort(
        (left, right) =>
            SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity] ||
            priorityOf(left.code) - priorityOf(right.code)
    )
    const bounded = findings.slice(0, MAX_FINDINGS)

    return {
        ...base,
        findings: bounded,
        note: bounded.length > 0 ? null : noMatchNote(prepared),
    }
}

function priorityOf(code: ReleaseDiagnosisCode): number {
    return RULES.find((rule) => rule.code === code)?.priority ?? 100
}

function noMatchNote(prepared: PreparedInput): string {
    const phase =
        prepared.failedPhase === null
            ? ''
            : ` during the ${prepared.failedPhase.label} phase`
    if (prepared.logsTruncated) {
        return `No specific pattern matched the ${String(prepared.scannedLines)} most recent log lines (the log is longer)${phase}. No cause is claimed.`
    }
    if (prepared.scannedLines === 0 && prepared.errorCandidate === null) {
        return `No error message or log lines were recorded${phase}, so no specific pattern can be matched. No cause is claimed.`
    }
    const window =
        prepared.scannedLines === 0
            ? 'the recorded error and metadata'
            : `the ${String(prepared.scannedLines)} recorded log lines`
    return `No specific pattern matched ${window}${phase}. No cause is claimed.`
}
