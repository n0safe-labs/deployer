import { describe, expect, it } from 'vitest'

import type {
    PlatformAlert,
    PlatformOperationalSummary,
} from '@deployer/bff-contracts'

import {
    ALERT_SEVERITY,
    BACKUP_OVERDUE_AFTER_MS,
    CERTIFICATE_EXPIRY_WINDOW_MS,
    DEPLOYMENT_FAILURE_STREAK_THRESHOLD,
    derivePlatformAlerts,
    escapePrometheusLabel,
    platformSloState,
    renderPlatformPrometheus,
    SLO_AT_RISK_BURN_DAY,
    SLO_CRITICAL_BURN_ONE_HOUR,
    SLO_MIN_SAMPLES,
    sloBurnRate,
    sloErrorBudget,
    toApiTokenCounts,
    toBackupSummary,
    toCertificateCounts,
    toFleetCounts,
    toPlatformSloSummary,
    scannerBlockOf,
    type RawApiKey,
    type RawBackupList,
    type RawCertificate,
    type RawEngineNode,
    type RawRecentDeployment,
    type RawRegistryServer,
    type RawSloWindows,
} from './platform-metrics.model'

const NOW = Date.parse('2026-06-01T12:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const iso = (value: number) => new Date(value).toISOString()

const EMPTY_STATUS = {
    pending: 0,
    awaiting_approval: 0,
    queued: 0,
    building: 0,
    deploying: 0,
    success: 0,
    failed: 0,
    cancelled: 0,
} as const

function summary(
    overrides: Partial<PlatformOperationalSummary> = {}
): PlatformOperationalSummary {
    return {
        deployments: { total: 0, byStatus: { ...EMPTY_STATUS } },
        queue: { ready: 0, running: 0, dead: 0 },
        inventory: { services: 0, projects: 0, groups: 0 },
        fleet: {
            registry: {
                active: 0,
                suspect: 0,
                draining: 0,
                revoked: 0,
            },
            engine: { active: 0, down: 0, managers: 0, workers: 0 },
        },
        backups: {
            destination: {
                configured: false,
                misconfigured: false,
                healthy: null,
                label: null,
                reason: null,
            },
            latest: null,
            lastCompleted: null,
            lastDrill: null,
        },
        certificates: {
            total: 0,
            valid: 0,
            expiring: 0,
            expired: 0,
            missing: 0,
            expiringSoon: 0,
        },
        apiTokens: {
            scope: 'caller',
            total: 0,
            expiringSoon: 0,
            expired: 0,
        },
        slo: null,
        alerts: [],
        notChecked: [],
        denied: [],
        generatedAt: iso(NOW),
        ...overrides,
    }
}

function deployment(
    overrides: Partial<RawRecentDeployment> = {}
): RawRecentDeployment {
    return {
        id: 'dep-1',
        serviceId: 'svc-1',
        serviceName: 'api',
        status: 'success',
        createdAt: iso(NOW - DAY),
        metadata: null,
        ...overrides,
    }
}

function engine(overrides: Partial<RawEngineNode> = {}): RawEngineNode {
    return {
        nodeId: 'node-1',
        hostname: 'alpha',
        state: 'active',
        swarmRole: 'manager',
        ...overrides,
    }
}

function certificate(overrides: Partial<RawCertificate> = {}): RawCertificate {
    return {
        host: 'app.example.com',
        status: 'valid',
        notBefore: iso(NOW - 30 * DAY),
        notAfter: iso(NOW + 30 * DAY),
        lastCheckedAt: iso(NOW),
        ...overrides,
    }
}

function key(overrides: Partial<RawApiKey> = {}): RawApiKey {
    return {
        name: 'ci',
        start: 'dk_abc',
        role: 'viewer',
        expiresAt: iso(NOW + 30 * DAY),
        createdAt: iso(NOW - DAY),
        enabled: true,
        ...overrides,
    }
}

function alert(code: PlatformAlert['code'], subject = 'x'): PlatformAlert {
    return {
        code,
        severity: ALERT_SEVERITY[code],
        subject,
        message: 'message',
        since: null,
    }
}

describe('Prometheus exposition', () => {
    it('escapes backslashes, quotes and newlines in label values', () => {
        expect(escapePrometheusLabel('a\\b"c\nd')).toBe('a\\\\b\\"c\\nd')
    })

    it('ends with a newline and never prints a family whose source was not checked', () => {
        const body = renderPlatformPrometheus(
            summary({
                deployments: null,
                notChecked: ['deployments'],
            })
        )

        expect(body.endsWith('\n')).toBe(true)
        expect(body).toContain(
            'deployer_platform_source_checked{source="deployments"} 0'
        )
        expect(body).not.toContain('deployer_platform_deployments{')
        // Missing counts are not an alert source; the alert list is still complete.
        expect(body).toContain('deployer_platform_alerts_complete 1')
    })

    it('emits zero alert series only when every alert source was checked', () => {
        const body = renderPlatformPrometheus(
            summary({ alerts: [alert('node-down', 'alpha')] })
        )

        expect(body).toContain('deployer_platform_alerts_complete 1')
        expect(body).toContain(
            'deployer_platform_active_alerts{code="node-down",severity="blocking"} 1'
        )
        expect(body).toContain(
            'deployer_platform_active_alerts{code="backup-failed",severity="blocking"} 0'
        )
        expect(body).not.toContain('alpha')
    })

    it('omits the zero series when a source is missing, and keeps the active ones', () => {
        const body = renderPlatformPrometheus(
            summary({
                alerts: [alert('node-down', 'alpha')],
                notChecked: ['engine'],
            })
        )

        expect(body).toContain('deployer_platform_alerts_complete 0')
        expect(body).toContain(
            'deployer_platform_active_alerts{code="node-down",severity="blocking"} 1'
        )
        expect(body).not.toContain(
            'deployer_platform_active_alerts{code="backup-failed",severity="blocking"} 0'
        )
    })
})

describe('summary aggregation', () => {
    it('counts fleet rows by registry status and engine state/role', () => {
        const registry: RawRegistryServer[] = [
            { nodeId: 'a', displayName: null, status: 'active' },
            { nodeId: 'b', displayName: null, status: 'active' },
            { nodeId: 'c', displayName: null, status: 'suspect' },
            { nodeId: 'd', displayName: null, status: 'draining' },
            { nodeId: 'e', displayName: null, status: 'revoked' },
        ]
        const engineRows = [
            engine(),
            engine({ nodeId: 'n2', swarmRole: 'worker' }),
            engine({ nodeId: 'n3', state: 'down', swarmRole: 'worker' }),
        ]

        expect(toFleetCounts({ registry, engine: engineRows })).toEqual({
            registry: { active: 2, suspect: 1, draining: 1, revoked: 1 },
            engine: { active: 2, down: 1, managers: 1, workers: 2 },
        })
    })

    it('keeps the newest attempted backup separate from the newest completed one', () => {
        const raw: RawBackupList = {
            destination: {
                configured: true,
                misconfigured: false,
                healthy: true,
                endpoint: null,
                bucket: 'backups',
                prefix: 'deployer/platform',
                reason: null,
            },
            backups: [
                {
                    id: 'old',
                    createdAt: iso(NOW - 10 * DAY),
                    sizeBytes: 10,
                    status: 'completed',
                    error: null,
                    lastDrill: {
                        status: 'passed',
                        finishedAt: iso(NOW - 9 * DAY),
                        message: 'ok',
                    },
                },
                {
                    id: 'new',
                    createdAt: iso(NOW - DAY),
                    sizeBytes: 20,
                    status: 'failed',
                    error: 'disk full',
                    lastDrill: null,
                },
            ],
        }

        const result = toBackupSummary(raw)
        expect(result.latest).toMatchObject({
            id: 'new',
            status: 'failed',
        })
        expect(result.lastCompleted).toMatchObject({
            id: 'old',
            status: 'completed',
        })
        expect(result.lastDrill).toMatchObject({ status: 'passed' })
        expect(result.destination.label).toBe('s3://backups/deployer/platform')
    })

    it('counts certificates in the fleet status and its own 14-day window', () => {
        const counts = toCertificateCounts(
            [
                certificate({ host: 'valid', status: 'valid' }),
                certificate({
                    host: 'soon',
                    status: 'expiring',
                    notAfter: iso(NOW + 10 * DAY),
                }),
                certificate({
                    host: 'expired',
                    status: 'expired',
                    notAfter: iso(NOW - DAY),
                }),
                certificate({
                    host: 'missing',
                    status: 'missing',
                    notAfter: null,
                }),
            ],
            NOW
        )

        expect(counts).toEqual({
            total: 4,
            valid: 1,
            expiring: 1,
            expired: 1,
            missing: 1,
            expiringSoon: 1,
        })
    })

    it('counts only enabled keys inside the token window', () => {
        const counts = toApiTokenCounts(
            [
                key({ name: 'soon', expiresAt: iso(NOW + 10 * DAY) }),
                key({ name: 'expired', expiresAt: iso(NOW - DAY) }),
                key({
                    name: 'disabled',
                    expiresAt: iso(NOW + DAY),
                    enabled: false,
                }),
                key({ name: 'never', expiresAt: null }),
            ],
            NOW
        )

        expect(counts).toEqual({
            scope: 'caller',
            total: 4,
            expiringSoon: 1,
            expired: 1,
        })
    })
})

describe('alert thresholds', () => {
    it('emits one node-down alert per engine node reported down', () => {
        const alerts = derivePlatformAlerts({
            nowMs: NOW,
            engine: [
                engine({ nodeId: 'n1', hostname: 'alpha', state: 'down' }),
                engine({ nodeId: 'n2', hostname: 'beta', state: 'active' }),
            ],
            deployments: null,
            backups: null,
            certificates: null,
            apiTokens: null,
        })

        expect(alerts).toHaveLength(1)
        expect(alerts[0]).toMatchObject({
            code: 'node-down',
            severity: 'blocking',
            subject: 'alpha',
            since: null,
        })
    })

    it('needs the threshold, and a later success ends the failure streak', () => {
        const two = [
            deployment({ id: '1', status: 'failed' }),
            deployment({ id: '2', status: 'failed' }),
        ]
        const three = [
            deployment({ id: '3', status: 'failed', createdAt: iso(NOW) }),
            ...two,
        ]
        const repaired = [
            deployment({ id: '4', status: 'success', createdAt: iso(NOW) }),
            ...two,
        ]

        const upstream = (rows: RawRecentDeployment[]) =>
            derivePlatformAlerts({
                nowMs: NOW,
                engine: null,
                deployments: rows,
                backups: null,
                certificates: null,
                apiTokens: null,
            })

        expect(upstream(two)).toHaveLength(0)
        expect(upstream(repaired)).toHaveLength(0)
        expect(upstream(three)).toEqual([
            expect.objectContaining({
                code: 'deployment-failure-streak',
                severity: 'blocking',
                subject: 'api',
                since: iso(NOW - DAY),
            }),
        ])
        expect(DEPLOYMENT_FAILURE_STREAK_THRESHOLD).toBe(3)
    })

    it('reports a failed newest backup and an overdue last success', () => {
        const backup = {
            destination: {
                configured: false,
                misconfigured: false,
                healthy: null,
                label: null,
                reason: null,
            },
            latest: {
                id: 'new',
                createdAt: iso(NOW - DAY),
                status: 'failed' as const,
                sizeBytes: 1,
                error: 'disk full',
            },
            lastCompleted: {
                id: 'old',
                createdAt: iso(NOW - 10 * DAY),
                status: 'completed' as const,
                sizeBytes: 1,
                error: null,
            },
            lastDrill: null,
        }

        const alerts = derivePlatformAlerts({
            nowMs: NOW,
            engine: null,
            deployments: null,
            backups: backup,
            certificates: null,
            apiTokens: null,
        })

        expect(alerts).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    code: 'backup-failed',
                    severity: 'blocking',
                }),
                expect.objectContaining({
                    code: 'backup-overdue',
                    severity: 'action',
                    since: iso(NOW - 10 * DAY + BACKUP_OVERDUE_AFTER_MS),
                }),
            ])
        )
    })

    it('reports no completed backup as overdue with no invented start time', () => {
        const alerts = derivePlatformAlerts({
            nowMs: NOW,
            engine: null,
            deployments: null,
            backups: {
                destination: {
                    configured: false,
                    misconfigured: false,
                    healthy: null,
                    label: null,
                    reason: null,
                },
                latest: null,
                lastCompleted: null,
                lastDrill: null,
            },
            certificates: null,
            apiTokens: null,
        })

        expect(alerts).toEqual([
            expect.objectContaining({
                code: 'backup-overdue',
                severity: 'action',
                since: null,
            }),
        ])
    })

    it('turns a certificate inside 14 days into an action and a past one into blocking', () => {
        const alerts = derivePlatformAlerts({
            nowMs: NOW,
            engine: null,
            deployments: null,
            backups: null,
            certificates: [
                certificate({
                    host: 'soon.example.com',
                    status: 'expiring',
                    notAfter: iso(NOW + 10 * DAY),
                }),
                certificate({
                    host: 'gone.example.com',
                    status: 'expired',
                    notAfter: iso(NOW - DAY),
                }),
            ],
            apiTokens: null,
        })

        expect(alerts).toEqual([
            expect.objectContaining({
                code: 'certificate-expired',
                severity: 'blocking',
                subject: 'gone.example.com',
            }),
            expect.objectContaining({
                code: 'certificate-expiring',
                severity: 'action',
                subject: 'soon.example.com',
                since: iso(NOW + 10 * DAY - CERTIFICATE_EXPIRY_WINDOW_MS),
            }),
        ])
    })

    it('alerts on an enabled API key inside 14 days and ignores a disabled one', () => {
        const alerts = derivePlatformAlerts({
            nowMs: NOW,
            engine: null,
            deployments: null,
            backups: null,
            certificates: null,
            apiTokens: [
                key({
                    name: 'soon',
                    expiresAt: iso(NOW + 10 * DAY),
                }),
                key({
                    name: 'disabled',
                    expiresAt: iso(NOW + DAY),
                    enabled: false,
                }),
                key({
                    name: 'expired',
                    expiresAt: iso(NOW - DAY),
                }),
            ],
        })

        expect(alerts).toEqual([
            expect.objectContaining({
                code: 'api-token-expired',
                severity: 'blocking',
                subject: 'expired',
            }),
            expect.objectContaining({
                code: 'api-token-expiring',
                severity: 'action',
                subject: 'soon',
            }),
        ])
    })

    it('reports a scanner block on the newest release, and reads unparseable metadata honestly', () => {
        const blocked = deployment({
            status: 'failed',
            metadata: {
                securityScan: {
                    status: 'blocked',
                    scannedAt: iso(NOW),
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
                },
            },
        })
        const parsed = derivePlatformAlerts({
            nowMs: NOW,
            engine: null,
            deployments: [blocked],
            backups: null,
            certificates: null,
            apiTokens: null,
        })
        expect(parsed).toEqual([
            expect.objectContaining({
                code: 'scanner-gate-blocked',
                severity: 'action',
                subject: 'api',
            }),
        ])
        expect(parsed[0]?.message).toContain('3 findings')

        const unreadable = derivePlatformAlerts({
            nowMs: NOW,
            engine: null,
            deployments: [
                deployment({
                    status: 'failed',
                    metadata: { securityScan: { status: 'blocked' } },
                }),
            ],
            backups: null,
            certificates: null,
            apiTokens: null,
        })
        expect(unreadable[0]?.message).toBe(
            'The newest release was blocked by the image security scan.'
        )
        expect(
            scannerBlockOf({ securityScan: { status: 'passed' } })
        ).toBeNull()
    })

    it('returns no alerts when every source is absent, instead of a clean bill of health', () => {
        expect(
            derivePlatformAlerts({
                nowMs: NOW,
                engine: null,
                deployments: null,
                backups: null,
                certificates: null,
                apiTokens: null,
            })
        ).toEqual([])
    })
})

const sloWindows = (input: {
    readonly samples: number
    readonly good: number
    readonly latencyGood?: number
    readonly p95Ms?: number
}): RawSloWindows => {
    const window = {
        samples: input.samples,
        good: input.good,
        latencyGood: input.latencyGood ?? input.good,
        p95Ms: input.p95Ms ?? 20,
    }
    return { oneHour: window, sixHours: window, day: window, month: window }
}

describe('SLO burn-rate math', () => {
    it('divides the observed bad ratio by the budget ratio', () => {
        // 2 bad samples in 1000 is 0.2%; a 99.9% objective allows 0.1% → 2×.
        expect(sloBurnRate({ samples: 1_000, good: 998 }, 0.999)).toBe(2)
        // 1 bad sample in 1000 is exactly the budget → 1×.
        expect(sloBurnRate({ samples: 1_000, good: 999 }, 0.999)).toBe(1)
    })

    it('answers null with no samples, never a healthy zero', () => {
        expect(sloBurnRate({ samples: 0, good: 0 }, 0.999)).toBeNull()
    })

    it('treats a perfect objective as no budget only when nothing is bad', () => {
        expect(sloBurnRate({ samples: 10, good: 10 }, 1)).toBe(0)
        expect(sloBurnRate({ samples: 10, good: 9 }, 1)).toBeNull()
    })

    it('computes the allowed budget as a fraction, not a rounded sample', () => {
        const budget = sloErrorBudget({ samples: 500, good: 500 }, 0.999)
        expect(budget.allowed).toBe(0.5)
        expect(budget.remaining).toBe(0.5)
        expect(budget.exhausted).toBe(false)
        expect(
            sloErrorBudget({ samples: 500, good: 499 }, 0.999).exhausted
        ).toBe(true)
    })

    it('clamps the remaining ratio at zero once the budget is gone', () => {
        const budget = sloErrorBudget({ samples: 1_000, good: 900 }, 0.999)
        expect(budget.consumed).toBe(100)
        expect(budget.remaining).toBe(0)
        expect(budget.remainingRatio).toBe(0)
    })
})

describe('the SLO state machine', () => {
    it('stays unknown below the sample floor, however good the ratio', () => {
        expect(
            platformSloState({
                samples: SLO_MIN_SAMPLES - 1,
                budgetExhausted: false,
                burn: { oneHour: 0, sixHours: 0, day: 0 },
            })
        ).toBe('unknown')
    })

    it('pages on a fast critical burn even before the budget is spent', () => {
        expect(
            platformSloState({
                samples: 1_000,
                budgetExhausted: false,
                burn: {
                    oneHour: SLO_CRITICAL_BURN_ONE_HOUR,
                    sixHours: 0,
                    day: 0,
                },
            })
        ).toBe('exhausted')
    })

    it('marks a slow burn at risk and a quiet objective meeting', () => {
        expect(
            platformSloState({
                samples: 1_000,
                budgetExhausted: false,
                burn: {
                    oneHour: 0,
                    sixHours: 0,
                    day: SLO_AT_RISK_BURN_DAY,
                },
            })
        ).toBe('at-risk')
        expect(
            platformSloState({
                samples: 1_000,
                budgetExhausted: false,
                burn: { oneHour: 0, sixHours: 0, day: 0 },
            })
        ).toBe('meeting')
    })
})

describe('the SLO summary', () => {
    it('states two objectives per service and two per project', () => {
        const summary = toPlatformSloSummary({
            services: [
                {
                    serviceId: '11111111-1111-4111-8111-111111111111',
                    projectId: '22222222-2222-4222-8222-222222222222',
                    serviceName: 'api',
                    windows: sloWindows({ samples: 1_000, good: 1_000 }),
                },
            ],
            projects: [
                {
                    projectId: '22222222-2222-4222-8222-222222222222',
                    projectName: 'platform',
                    windows: sloWindows({ samples: 100, good: 100 }),
                },
            ],
            now: new Date(NOW),
        })
        expect(summary.objectives.map((objective) => objective.kind)).toEqual([
            'availability',
            'latency',
            'deployment-success',
            'deployment-latency',
        ])
        expect(summary.exhausted).toBe(0)
        expect(summary.atRisk).toBe(0)
    })

    it('raises a blocking alert when a budget is exhausted', () => {
        const summary = toPlatformSloSummary({
            services: [
                {
                    serviceId: '11111111-1111-4111-8111-111111111111',
                    projectId: '22222222-2222-4222-8222-222222222222',
                    serviceName: 'api',
                    windows: sloWindows({ samples: 1_000, good: 950 }),
                },
            ],
            projects: [],
            now: new Date(NOW),
        })
        const alerts = derivePlatformAlerts({
            nowMs: NOW,
            engine: null,
            deployments: null,
            backups: null,
            certificates: null,
            apiTokens: null,
            slo: summary,
        })
        expect(summary.exhausted).toBeGreaterThan(0)
        expect(
            alerts.some((alert) => alert.code === 'slo-budget-exhausted')
        ).toBe(true)
    })
})
