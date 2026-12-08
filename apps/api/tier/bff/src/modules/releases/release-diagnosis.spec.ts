import { describe, expect, it } from 'vitest'

import { releaseDiagnosisSchema } from '@deployer/bff-contracts'
import type {
    ReleaseAutoRollback,
    ReleaseDiagnosisCode,
    ReleasePhase,
    ReleaseSecurityScan,
} from '@deployer/bff-contracts'

import {
    diagnoseRelease,
    sanitizeEvidenceText,
    type ReleaseDiagnosisInput,
    type ReleaseDiagnosisLogLine,
    type ReleaseDiagnosisMetadata,
} from './release-diagnosis'

const RELEASE_ID = '33333333-3333-4333-8333-333333333333'
const AT = '2026-12-01T10:00:00.000Z'

const FAILED_PHASE: ReleasePhase = {
    id: 'outcome',
    label: 'Failed',
    state: 'failed',
    startedAt: null,
    finishedAt: AT,
    durationMs: null,
    detail: null,
}

const EMPTY_METADATA: ReleaseDiagnosisMetadata = {
    healthGate: null,
    autoRollback: null,
    containerLifecycle: null,
    securityScan: null,
    verification: null,
}

const metadata = (
    overrides: Partial<ReleaseDiagnosisMetadata>
): ReleaseDiagnosisMetadata => ({ ...EMPTY_METADATA, ...overrides })

const log = (
    text: string,
    overrides: Partial<ReleaseDiagnosisLogLine> = {}
): ReleaseDiagnosisLogLine => ({
    text,
    level: 'error',
    phase: 'failed',
    step: null,
    stage: null,
    at: AT,
    detail: null,
    ...overrides,
})

function run(
    overrides: Partial<ReleaseDiagnosisInput> = {}
): ReturnType<typeof diagnoseRelease> {
    return diagnoseRelease({
        releaseId: RELEASE_ID,
        status: 'failed',
        errorMessage: null,
        phases: [FAILED_PHASE],
        metadata: EMPTY_METADATA,
        logs: [],
        ...overrides,
    })
}

const BLOCKED_SCAN: ReleaseSecurityScan = {
    status: 'blocked',
    scannedAt: AT,
    threshold: 'high',
    counts: {
        critical: 1,
        high: 2,
        medium: 0,
        low: 0,
        negligible: 0,
        unknown: 0,
    },
    totalFindings: 3,
    scanners: ['trivy'],
    failOnScannerError: true,
}

const COMPLETED_ROLLBACK: ReleaseAutoRollback = {
    status: 'completed',
    attempts: 1,
    recordedAt: AT,
    reason: null,
    targetDeploymentId: '44444444-4444-4444-8444-444444444444',
    containerImage: 'ghcr.io/acme/app:1',
    containerName: 'app-1',
}

const FAILED_ROLLBACK: ReleaseAutoRollback = {
    ...COMPLETED_ROLLBACK,
    status: 'failed',
    reason: 'previous container did not start',
}

/**
 * One positive fixture and one unrelated fixture per rule. The negative case is
 * the important half: a keyword that merely appears in a log must not become a
 * claimed root cause.
 */
const RULE_CASES: readonly {
    code: ReleaseDiagnosisCode
    positive: Partial<ReleaseDiagnosisInput>
    noise: Partial<ReleaseDiagnosisInput>
}[] = [
    {
        code: 'env_missing',
        positive: {
            errorMessage: 'Missing required environment variable: DATABASE_URL',
        },
        noise: {
            errorMessage:
                'The environment variable DATABASE_URL is set for this release.',
        },
    },
    {
        code: 'image_pull_failed',
        positive: {
            logs: [
                log('pull access denied for ghcr.io/acme/app', {
                    phase: 'deploying',
                    step: 'pull',
                }),
            ],
        },
        noise: {
            logs: [
                log('image pull policy: always', {
                    level: 'info',
                    phase: 'deploying',
                }),
            ],
        },
    },
    {
        code: 'build_failed',
        positive: {
            logs: [
                log('npm ERR! Failed at the build script', {
                    level: 'info',
                    phase: 'building',
                    step: 'build_output',
                }),
            ],
        },
        noise: {
            logs: [
                log('build cache hit', {
                    level: 'info',
                    phase: 'building',
                    step: 'build_output',
                }),
            ],
        },
    },
    {
        code: 'port_mismatch',
        positive: {
            logs: [
                log('connect: connection refused', {
                    phase: 'health_check',
                    step: 'readiness_gate',
                }),
            ],
        },
        noise: {
            logs: [
                log('connected on port 3000', {
                    level: 'info',
                    phase: 'deploying',
                }),
            ],
        },
    },
    {
        code: 'health_check_failed',
        positive: {
            metadata: metadata({
                healthGate: {
                    passed: false,
                    mode: 'http',
                    healthCheckUrl: 'http://127.0.0.1:3000/health',
                    healthCheckPath: '/health',
                    verifiedAt: AT,
                },
                verification: {
                    url: 'http://127.0.0.1:3000/health',
                    ok: false,
                    statusCode: 503,
                    checkedAt: AT,
                    error: null,
                },
            }),
        },
        noise: {
            logs: [
                log('health check passed', {
                    level: 'info',
                    phase: 'health_check',
                    step: 'readiness_gate',
                }),
            ],
        },
    },
    {
        code: 'oom_killed',
        positive: {
            logs: [
                log('container exited with code 137', {
                    phase: 'deploying',
                    step: 'start',
                }),
            ],
        },
        noise: {
            logs: [
                log('container exited with code 1', {
                    phase: 'deploying',
                    step: 'start',
                }),
            ],
        },
    },
    {
        code: 'permission_denied',
        positive: {
            logs: [
                log('open /app/config.json: permission denied', {
                    phase: 'deploying',
                    step: 'start',
                }),
            ],
        },
        noise: {
            logs: [
                log('permission check passed', {
                    level: 'info',
                    phase: 'deploying',
                    step: 'start',
                }),
            ],
        },
    },
    {
        code: 'disk_full',
        positive: {
            errorMessage: 'write /var/lib/docker: no space left on device',
        },
        noise: {
            logs: [
                log('disk usage 42%', {
                    level: 'info',
                    phase: 'deploying',
                }),
            ],
        },
    },
    {
        code: 'pre_deploy_failed',
        positive: {
            errorMessage:
                'pre-deploy command exited with code 1; refusing to continue the deployment.',
        },
        noise: {
            logs: [
                log('pre-deploy command completed', {
                    level: 'info',
                    phase: 'pre_deploy',
                    step: 'pre_deploy_command_output',
                }),
            ],
        },
    },
    {
        code: 'route_failed',
        positive: {
            logs: [
                log('traefik: 502 Bad Gateway for upstream', {
                    level: 'warn',
                    phase: 'deploying',
                    step: 'route_verification',
                }),
            ],
        },
        noise: {
            logs: [
                log('route synced successfully', {
                    level: 'info',
                    phase: 'deploying',
                    step: 'route_verification',
                }),
            ],
        },
    },
    {
        code: 'scanner_blocked',
        positive: {
            metadata: metadata({ securityScan: BLOCKED_SCAN }),
        },
        noise: {
            metadata: metadata({
                securityScan: { ...BLOCKED_SCAN, status: 'passed' },
            }),
        },
    },
    {
        code: 'auto_rollback_failed',
        positive: {
            metadata: metadata({ autoRollback: FAILED_ROLLBACK }),
        },
        noise: {
            metadata: metadata({ autoRollback: COMPLETED_ROLLBACK }),
        },
    },
    {
        code: 'auto_rollback_completed',
        positive: {
            metadata: metadata({ autoRollback: COMPLETED_ROLLBACK }),
        },
        noise: {
            metadata: metadata({
                autoRollback: { ...COMPLETED_ROLLBACK, status: 'skipped' },
            }),
        },
    },
]

describe.each(RULE_CASES)('$code', ({ code, positive, noise }) => {
    it('names the pattern and attaches matching evidence', () => {
        const result = run(positive)
        const finding = result.findings.find((item) => item.code === code)

        expect(finding).toBeDefined()
        expect(finding?.evidence.length).toBeGreaterThan(0)
        expect(finding?.evidence.length).toBeLessThanOrEqual(3)
        expect(finding?.cause.length).toBeGreaterThan(0)
        expect(finding?.nextActions.length).toBeGreaterThanOrEqual(2)
        expect(finding?.nextActions.length).toBeLessThanOrEqual(4)
        expect(result.note).toBeNull()
    })

    it('does not fire on unrelated text', () => {
        const result = run(noise)
        expect(result.findings.some((item) => item.code === code)).toBe(false)
    })
})

describe('honesty', () => {
    it('returns no findings and an honest note when nothing matches', () => {
        const result = run({
            logs: [
                log('release completed', {
                    level: 'info',
                    phase: 'active',
                }),
            ],
        })

        expect(result.findings).toEqual([])
        expect(result.note).toContain('No specific pattern matched')
        expect(result.note).toContain('No cause is claimed')
    })

    it('does not diagnose a release that did not fail', () => {
        const result = run({
            status: 'success',
            errorMessage: 'npm ERR! this must not be used as a cause',
        })

        expect(result.findings).toEqual([])
        expect(result.note).toBe(
            'This deployment did not fail, so there is no failure to diagnose.'
        )
    })

    it('says a cancelled release was cancelled, not failed', () => {
        const result = run({ status: 'cancelled' })

        expect(result.findings).toEqual([])
        expect(result.note).toContain('cancelled rather than failed')
    })

    it('names the phase it inspected when nothing matches', () => {
        const result = run({
            phases: [
                {
                    ...FAILED_PHASE,
                    id: 'deploy',
                    label: 'Deploy',
                },
            ],
        })

        expect(result.note).toContain('during the Deploy phase')
    })

    it('reads a non-2xx health answer from the log', () => {
        const result = run({
            logs: [
                log('health check returned 503', {
                    level: 'error',
                    phase: 'health_check',
                    step: 'readiness_gate',
                }),
            ],
        })
        const finding = result.findings.find(
            (item) => item.code === 'health_check_failed'
        )

        expect(finding).toBeDefined()
        expect(finding?.evidence[0]?.text).toContain('503')
    })

    it('reads the structured error a generic failure line carries', () => {
        const result = run({
            logs: [
                log('Deployment execution failed (queue exhausted)', {
                    detail: 'npm ERR! Failed at the build script',
                    stage: 'build',
                }),
            ],
        })
        const finding = result.findings.find(
            (item) => item.code === 'build_failed'
        )

        expect(finding).toBeDefined()
        expect(finding?.evidence[0]?.text).toContain(
            'Deployment execution failed'
        )
        expect(finding?.evidence[0]?.text).toContain('npm ERR!')
    })

    it('uses the recorded container lifecycle when no log line survives', () => {
        const result = run({
            metadata: metadata({
                containerLifecycle: {
                    status: 'failed',
                    error: 'connect: connection refused',
                    containerId: null,
                    containerName: 'api-1',
                    containerImage: 'ghcr.io/acme/api:1',
                    startedAt: AT,
                    failedAt: AT,
                },
            }),
        })
        const finding = result.findings.find(
            (item) => item.code === 'port_mismatch'
        )

        expect(finding?.evidence[0]?.source).toBe('metadata')
        expect(finding?.evidence[0]?.text).toContain('connection refused')
    })

    it('keeps a probable ingress failure a warning, not a proven cause', () => {
        const result = run({
            logs: [
                log('traefik: 502 Bad Gateway for upstream', {
                    level: 'warn',
                    phase: 'deploying',
                }),
            ],
        })
        const finding = result.findings.find(
            (item) => item.code === 'route_failed'
        )

        expect(finding?.severity).toBe('warning')
    })
})

describe('ordering and bounds', () => {
    it('orders blockers before warnings before context, by specificity', () => {
        const result = run({
            errorMessage:
                'pre-deploy command exited with code 1; refusing to continue the deployment.',
            logs: [
                log('container exited with code 137', {
                    at: '2026-12-01T10:00:01.000Z',
                }),
                log('traefik: 502 Bad Gateway for upstream', {
                    level: 'warn',
                    at: '2026-12-01T10:00:02.000Z',
                }),
            ],
            metadata: metadata({ autoRollback: COMPLETED_ROLLBACK }),
        })
        const codes = result.findings.map((item) => item.code)

        expect(codes.indexOf('pre_deploy_failed')).toBeLessThan(
            codes.indexOf('oom_killed')
        )
        expect(codes.indexOf('oom_killed')).toBeLessThan(
            codes.indexOf('route_failed')
        )
        expect(codes.at(-1)).toBe('auto_rollback_completed')
    })

    it('caps findings and evidence so one release cannot flood the screen', () => {
        const result = run({
            errorMessage: 'Missing required environment variable: DATABASE_URL',
            logs: [
                log('migration failed: relation already exists', {
                    phase: 'pre_deploy',
                    step: 'pre_deploy_command_output',
                }),
                log('pull access denied for ghcr.io/acme/app', {
                    phase: 'deploying',
                }),
                log('npm ERR! Failed at the build script', {
                    phase: 'building',
                    step: 'build_output',
                }),
                log('permission denied', { phase: 'deploying' }),
                log('no space left on device', {
                    phase: 'building',
                    step: 'build_output',
                }),
                log('container exited with code 137', { phase: 'deploying' }),
                log('connect: connection refused', {
                    phase: 'health_check',
                }),
                log('readiness health gate failed', {
                    phase: 'health_check',
                    step: 'readiness_gate',
                }),
                log('traefik: 502 Bad Gateway for upstream', {
                    level: 'warn',
                    phase: 'deploying',
                }),
            ],
            metadata: metadata({
                securityScan: BLOCKED_SCAN,
                autoRollback: COMPLETED_ROLLBACK,
            }),
        })

        expect(result.findings.length).toBe(6)
    })

    it('keeps only the newest log window and says the log is longer', () => {
        const logs = Array.from({ length: 250 }, (_, index) =>
            log(`line ${String(index)}`, {
                level: 'info',
                phase: 'active',
                at: new Date(Date.parse(AT) + index * 1_000).toISOString(),
            })
        )
        const result = run({ logs })

        expect(result.scannedLines).toBe(200)
        expect(result.logsTruncated).toBe(true)
        expect(result.note).toContain('most recent log lines')
    })

    it('limits each finding to three distinct evidence snippets', () => {
        const logs = Array.from({ length: 20 }, (_, index) =>
            log(`attempt ${String(index)}: connect: connection refused`, {
                phase: 'health_check',
            })
        )
        const result = run({ logs })
        const finding = result.findings.find(
            (item) => item.code === 'port_mismatch'
        )

        expect(finding?.evidence.length).toBe(3)
    })

    it('truncates one long evidence snippet', () => {
        const result = run({
            logs: [
                log(`connect: connection refused ${'x'.repeat(1_000)}`, {
                    phase: 'health_check',
                }),
            ],
        })
        const finding = result.findings.find(
            (item) => item.code === 'port_mismatch'
        )
        const text = finding?.evidence[0]?.text ?? ''

        expect(text.length).toBeLessThanOrEqual(280)
        expect(text.endsWith('…')).toBe(true)
    })
})

describe('redaction', () => {
    it('removes URL credentials', () => {
        expect(
            sanitizeEvidenceText(
                'connect https://alice:hunter2@db.internal/app refused'
            )
        ).toBe('connect https://<redacted>@db.internal/app refused')
    })

    it('removes credentials carried in a query string', () => {
        const text = sanitizeEvidenceText(
            'GET https://api.test/hook?token=abc123&signature=deadbeef'
        )

        expect(text).toContain('token=<redacted>')
        expect(text).not.toContain('abc123')
        expect(text).not.toContain('deadbeef')
    })

    it('removes environment values, tokens and bodies from evidence', () => {
        const result = run({
            errorMessage: [
                'Missing required environment variable: DATABASE_URL',
                'DATABASE_URL=postgres://alice:hunter2@db.internal:5432/app',
                'API_KEY=sk_live_1234567890abcdef',
                'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop',
                '"password": "hunter2"',
                'body={"card":"4242424242424242"}',
                'Cookie: session=abc123',
            ].join(' '),
        })
        const text = result.findings
            .flatMap((finding) => finding.evidence)
            .map((evidence) => evidence.text)
            .join('\n')

        expect(text).toContain('DATABASE_URL')
        expect(text).toContain('<redacted>')
        expect(text).not.toContain('hunter2')
        expect(text).not.toContain('alice')
        expect(text).not.toContain('sk_live_1234567890abcdef')
        expect(text).not.toContain('eyJhbGciOiJIUzI1NiJ9')
        expect(text).not.toContain('4242424242424242')
        expect(text).not.toContain('abc123')
    })

    it('redacts a build argument that carries a value', () => {
        const text = sanitizeEvidenceText(
            'docker build --build-arg NPM_TOKEN=npm_secret_value .'
        )

        expect(text).toContain('NPM_TOKEN=<redacted>')
        expect(text).not.toContain('npm_secret_value')
    })
})

describe('contract', () => {
    it('produces a payload the diagnosis contract accepts', () => {
        const draft = run({
            errorMessage: 'Missing required environment variable: DATABASE_URL',
        })
        const parsed = releaseDiagnosisSchema.parse({
            ...draft,
            generatedAt: AT,
        })

        expect(parsed.releaseId).toBe(RELEASE_ID)
        expect(parsed.findings[0]?.code).toBe('env_missing')
        expect(parsed.findings[0]?.severity).toBe('blocker')
    })

    it('rejects a severity outside the contract vocabulary', () => {
        const draft = run({
            errorMessage: 'Missing required environment variable: DATABASE_URL',
        })
        const finding = draft.findings[0]
        expect(finding).toBeDefined()
        if (finding === undefined) return

        const parsed = releaseDiagnosisSchema.safeParse({
            ...draft,
            findings: [{ ...finding, severity: 'critical' }],
            generatedAt: AT,
        })

        expect(parsed.success).toBe(false)
    })
})
