import { describe, expect, it } from 'vitest'

import type {
    Deployment,
    DeploymentQueueJob,
} from '@deployer/contracts-entities'

import {
    buildPhases,
    canCancel,
    canRetry,
    failedSources,
    readContainerLifecycle,
    readHealthGate,
    readSecurityScan,
    readVerification,
    spanMs,
    summarizeBuckets,
    toQueueJob,
    toQueueProjects,
    toReleaseRow,
    topFailureReasons,
} from './release-mappers'

const run = (overrides: Partial<Deployment>): Deployment => ({
    id: '3f1c0000-0000-4000-8000-000000000001',
    serviceId: '3f1c0000-0000-4000-8000-000000000002',
    triggeredBy: null,
    status: 'success',
    environment: 'production',
    sourceType: 'github',
    sourceConfig: { branch: 'main', commitSha: 'abcdef1234567890' },
    containerName: null,
    containerImage: null,
    imageDigest: null,
    domainUrl: null,
    healthCheckUrl: null,
    errorMessage: null,
    observability: null,
    progress: null,
    connectivityStatus: null,
    buildStartedAt: '2026-11-17T10:00:10.000Z',
    buildCompletedAt: '2026-11-17T10:01:10.000Z',
    deployStartedAt: '2026-11-17T10:01:10.000Z',
    deployCompletedAt: '2026-11-17T10:02:00.000Z',
    metadata: null,
    createdAt: '2026-11-17T10:00:00.000Z',
    updatedAt: '2026-11-17T10:02:00.000Z',
    ...overrides,
})

const names = { serviceName: 'api', projectId: 'p1', projectName: 'Shop' }

describe('toReleaseRow', () => {
    it('names an unnamed run by its id prefix and times a settled one', () => {
        const row = toReleaseRow(run({}), names)
        expect(row.name).toBe('run 3f1c0000')
        expect(row.durationMs).toBe(120_000)
        expect(row.inFlight).toBe(false)
        expect(row.commit).toBe('abcdef1234567890')
    })

    it('gives an in-flight run no duration and no finish time', () => {
        const row = toReleaseRow(
            run({ status: 'building', deployCompletedAt: null }),
            names
        )
        expect(row.durationMs).toBeNull()
        expect(row.finishedAt).toBeNull()
        expect(row.canCancel).toBe(true)
    })

    it('keeps names null when a source could not be read', () => {
        const row = toReleaseRow(run({}), {
            serviceName: null,
            projectId: null,
            projectName: null,
        })
        expect(row.serviceName).toBeNull()
    })
})

describe('actions by state', () => {
    it('cancels what is moving and retries what ended badly', () => {
        expect(canCancel('queued')).toBe(true)
        expect(canCancel('success')).toBe(false)
        expect(canRetry('failed')).toBe(true)
        expect(canRetry('cancelled')).toBe(true)
        expect(canRetry('building')).toBe(false)
    })
})

describe('spanMs', () => {
    it('is null for a missing or reversed pair', () => {
        expect(spanMs(null, '2026-11-17T10:00:00.000Z')).toBeNull()
        expect(
            spanMs('2026-11-17T10:00:10.000Z', '2026-11-17T10:00:00.000Z')
        ).toBeNull()
    })
})

describe('buildPhases', () => {
    it('only lists phases the run recorded and ends with the outcome', () => {
        const phases = buildPhases(
            run({
                status: 'failed',
                buildStartedAt: null,
                buildCompletedAt: null,
                deployStartedAt: null,
                deployCompletedAt: null,
                errorMessage: 'boom',
            })
        )
        expect(phases.map((p) => p.id)).toEqual(['queued', 'outcome'])
        expect(phases[1]?.state).toBe('failed')
        expect(phases[1]?.detail).toBe('boom')
    })

    it('marks a started phase that never ended as failed once the run ended', () => {
        const phases = buildPhases(
            run({
                status: 'failed',
                buildCompletedAt: null,
                deployStartedAt: null,
                deployCompletedAt: null,
            })
        )
        expect(phases.find((p) => p.id === 'build')?.state).toBe('failed')
    })

    it('says a parked release is waiting for approval', () => {
        const phases = buildPhases(
            run({
                status: 'awaiting_approval',
                buildStartedAt: null,
                buildCompletedAt: null,
                deployStartedAt: null,
                deployCompletedAt: null,
            })
        )
        expect(phases[0]?.label).toBe('Waiting for approval')
        expect(phases[0]?.state).toBe('waiting')
    })
})

describe('readVerification', () => {
    it('reads a stored probe and refuses anything it cannot state as fact', () => {
        expect(readVerification(null)).toBeNull()
        expect(readVerification({ healthProbe: { ok: 'yes' } })).toBeNull()
        expect(
            readVerification({
                healthProbe: {
                    ok: true,
                    checkedAt: '2026-11-17T10:03:00.000Z',
                    statusCode: 200,
                    url: 'https://x',
                },
            })
        ).toEqual({
            url: 'https://x',
            ok: true,
            statusCode: 200,
            checkedAt: '2026-11-17T10:03:00.000Z',
            error: null,
        })
    })
})

describe('readSecurityScan', () => {
    const counts = {
        critical: 1,
        high: 2,
        medium: 0,
        low: 3,
        negligible: 0,
        unknown: 0,
    }

    it('reads a stored verdict with counts and scanner names', () => {
        expect(
            readSecurityScan({
                securityScan: {
                    status: 'blocked',
                    scannedAt: '2026-11-17T10:01:00.000Z',
                    threshold: 'high',
                    counts,
                    totalFindings: 6,
                    scanners: ['trivy', 'grype'],
                    failOnScannerError: true,
                },
            })
        ).toEqual({
            status: 'blocked',
            scannedAt: '2026-11-17T10:01:00.000Z',
            threshold: 'high',
            counts,
            totalFindings: 6,
            scanners: ['trivy', 'grype'],
            failOnScannerError: true,
        })
    })

    it('returns null for a missing block or a verdict it cannot state as fact', () => {
        expect(readSecurityScan(null)).toBeNull()
        expect(readSecurityScan({})).toBeNull()
        expect(
            readSecurityScan({ securityScan: { status: 'maybe' } })
        ).toBeNull()
        expect(
            readSecurityScan({
                securityScan: {
                    status: 'passed',
                    scannedAt: null,
                    threshold: 'severe',
                    counts,
                    totalFindings: 0,
                    scanners: [],
                    failOnScannerError: true,
                },
            })
        ).toBeNull()
    })

    it('never reads a description or a package name', () => {
        const parsed = readSecurityScan({
            securityScan: {
                status: 'passed',
                scannedAt: null,
                threshold: 'high',
                counts,
                totalFindings: 6,
                scanners: ['trivy'],
                failOnScannerError: true,
                vulnerabilities: [
                    {
                        id: 'CVE-2026-0001',
                        description: 'must not be exposed',
                    },
                ],
            },
        })

        expect(parsed).not.toHaveProperty('vulnerabilities')
    })
})

describe('insights', () => {
    const bucket = (
        count: number,
        rate: number,
        avg: number,
        rollbacks = 0
    ) => ({
        timestamp: '2026-11-17T10:00:00.000Z',
        deploymentsCount: count,
        successRate: rate,
        averageDeployTime: avg,
        failureReasons: [],
        rollbackCount: rollbacks,
    })

    it('weights the rate by releases and leaves it null when nothing ran', () => {
        const totals = summarizeBuckets([
            bucket(3, 100, 1000),
            bucket(1, 0, 0, 1),
        ])
        expect(totals.releases).toBe(4)
        expect(totals.rollbacks).toBe(1)
        expect(totals.successRate).toBe(75)
        expect(totals.averageDurationMs).toBe(1000)
        expect(summarizeBuckets([bucket(0, 0, 0)]).successRate).toBeNull()
        expect(summarizeBuckets([]).averageDurationMs).toBeNull()
    })

    it('sums failure reasons across buckets, commonest first', () => {
        const reasons = topFailureReasons([
            {
                ...bucket(1, 0, 0),
                failureReasons: [{ reason: 'build', count: 1 }],
            },
            {
                ...bucket(1, 0, 0),
                failureReasons: [
                    { reason: 'build', count: 2 },
                    { reason: 'health', count: 1 },
                ],
            },
        ])
        expect(reasons).toEqual([
            { reason: 'build', count: 3 },
            { reason: 'health', count: 1 },
        ])
    })
})

describe('failedSources', () => {
    it('names only the sources that failed', () => {
        expect(
            failedSources(
                [
                    { name: 'services', ok: false },
                    { name: 'projects', ok: true },
                ],
                ['services', 'projects'] as const
            )
        ).toEqual(['services'])
    })
})

const job = (overrides: Partial<DeploymentQueueJob>): DeploymentQueueJob => ({
    id: '9a000000-0000-4000-8000-000000000001',
    type: 'deploy',
    status: 'queued',
    idempotencyKey: 'deploy:1',
    workerId: null,
    lockToken: null,
    payload: {
        serviceId: 's1',
        projectId: 'p1',
        environment: 'production',
        context: {},
    },
    attempts: 0,
    maxAttempts: 5,
    availableAt: '2026-11-17T09:59:00.000Z',
    lastHeartbeatAt: null,
    leaseExpiresAt: null,
    connectivityStatus: null,
    startedAt: null,
    completedAt: null,
    lastError: null,
    metadata: null,
    createdAt: '2026-11-17T09:58:00.000Z',
    updatedAt: '2026-11-17T09:59:00.000Z',
    ...overrides,
})

describe('toQueueJob', () => {
    it('carries the payload ids and names, and never invents a timestamp', () => {
        const row = toQueueJob(job({}), names)
        expect(row.releaseId).toBeNull()
        expect(row.serviceName).toBe('api')
        expect(row.projectName).toBe('Shop')
        expect(row.availableAt).toBe('2026-11-17T09:59:00.000Z')
        expect(row.lastHeartbeatAt).toBeNull()
        expect(row.createdAt).toBe('2026-11-17T09:58:00.000Z')
    })
})

describe('toQueueProjects', () => {
    it('partitions queued jobs into waiting and blocked by availableAt', () => {
        const now = Date.parse('2026-11-17T10:00:00.000Z')
        const projects = toQueueProjects(
            [
                job({}),
                job({
                    id: '9a000000-0000-4000-8000-000000000002',
                    availableAt: '2026-11-17T10:05:00.000Z',
                }),
                job({
                    id: '9a000000-0000-4000-8000-000000000003',
                    status: 'claimed',
                    workerId: 'builder-1',
                    startedAt: '2026-11-17T09:59:30.000Z',
                }),
            ],
            () => 'p1',
            () => 'Shop',
            now
        )
        expect(projects).toEqual([
            {
                projectId: 'p1',
                name: 'Shop',
                running: 1,
                waiting: 1,
                blocked: 1,
            },
        ])
    })

    it('carries the per-project limit when one is reported', () => {
        const jobs = [
            {
                id: 'j1',
                type: 'deploy',
                status: 'queued',
                payload: { projectId: 'p1', context: {} },
                availableAt: '2026-12-13T09:00:00.000Z',
            },
        ] as never
        const projects = toQueueProjects(
            jobs,
            () => 'p1',
            () => 'Shop',
            Date.parse('2026-12-13T10:00:00.000Z'),
            () => 4
        )
        expect(projects[0]).toMatchObject({ projectId: 'p1', limit: 4 })
    })
})

describe('readHealthGate', () => {
    it('reads the recorded readiness gate', () => {
        const gate = readHealthGate({
            healthGate: {
                passed: false,
                mode: 'http',
                healthCheckUrl: 'http://127.0.0.1:3000/health',
                healthCheckPath: '/health',
                verifiedAt: '2026-11-17T10:02:00.000Z',
            },
        })
        expect(gate).toEqual({
            passed: false,
            mode: 'http',
            healthCheckUrl: 'http://127.0.0.1:3000/health',
            healthCheckPath: '/health',
            verifiedAt: '2026-11-17T10:02:00.000Z',
        })
    })

    it('returns null for a missing or malformed gate', () => {
        expect(readHealthGate(null)).toBeNull()
        expect(readHealthGate({ healthGate: { passed: 'yes' } })).toBeNull()
    })
})

describe('readContainerLifecycle', () => {
    it('reads the recorded container state and its failure', () => {
        const lifecycle = readContainerLifecycle({
            containerLifecycle: {
                status: 'failed',
                error: 'connect: connection refused',
                containerId: null,
                containerName: 'api-1',
                containerImage: 'ghcr.io/acme/api:1',
                startedAt: '2026-11-17T10:01:10.000Z',
                failedAt: '2026-11-17T10:02:00.000Z',
            },
        })
        expect(lifecycle).toEqual({
            status: 'failed',
            error: 'connect: connection refused',
            containerId: null,
            containerName: 'api-1',
            containerImage: 'ghcr.io/acme/api:1',
            startedAt: '2026-11-17T10:01:10.000Z',
            failedAt: '2026-11-17T10:02:00.000Z',
        })
    })

    it('returns null when no lifecycle was recorded', () => {
        expect(readContainerLifecycle(null)).toBeNull()
        expect(
            readContainerLifecycle({ containerLifecycle: 'started' })
        ).toBeNull()
    })
})
