import { describe, expect, it } from 'vitest'

import {
    buildDeploymentManifestRecord,
    buildDeploymentPassport,
    hashSealedManifest,
    type DeploymentManifestDeploymentRow,
    type DeploymentManifestRow,
    type DeploymentPassportDeployment,
} from './deployment-manifest/deployment-manifest'
import { hashEnvironmentVariables } from './deployment-request-resolution/deployment-request-resolution'

const NOW = new Date('2026-01-02T00:00:00.000Z')
const IMAGE = 'ghcr.io/acme/app:v1'
const DIGEST = `sha256:${'a'.repeat(64)}`

function sealedBody(): Record<string, unknown> {
    return {
        schema: 1,
        deploymentId: 'deploy-1',
        serviceId: 'service-1',
        environment: 'production',
        environmentId: 'env-1',
        createdAt: NOW.toISOString(),
        actor: { userId: 'user-1', systemActor: null },
        parentDeploymentId: null,
        source: {
            sourceType: 'github',
            repositoryUrl: 'https://github.com/acme/repo',
            branch: 'main',
            commitSha: 'abc123',
        },
        plan: {
            builder: 'dockerfile',
            runner: 'docker',
            runtimeRunnerOptions: { placement: { region: 'eu-west' } },
        },
        effectiveConfig: { port: 3000 },
        environmentVariables: hashEnvironmentVariables({
            DATABASE_URL: 'postgres://db/app',
        }),
        planHash: 'plan-hash-1',
        artifact: {
            image: IMAGE,
            digest: DIGEST,
            recordedAt: NOW.toISOString(),
        },
    }
}

function rowFields(
    overrides: Partial<DeploymentManifestDeploymentRow> = {}
): DeploymentManifestDeploymentRow {
    return {
        id: 'deploy-1',
        serviceId: 'service-1',
        organizationId: 'org-1',
        environment: 'production',
        environmentId: 'env-1',
        sourceType: 'github',
        sourceConfig: sealedBody().source as Record<string, unknown>,
        containerImage: IMAGE,
        imageDigest: DIGEST,
        metadata: {
            securityScan: {
                status: 'passed',
                scannedAt: NOW.toISOString(),
                totalFindings: 0,
            },
        },
        releaseManifest: sealedBody(),
        ...overrides,
    }
}

function passportDeployment(
    overrides: Partial<DeploymentPassportDeployment> = {}
): DeploymentPassportDeployment {
    return {
        id: 'deploy-1',
        serviceId: 'service-1',
        organizationId: 'org-1',
        environment: 'production',
        environmentId: 'env-1',
        sourceType: 'github',
        sourceConfig: sealedBody().source as Record<string, unknown>,
        status: 'success',
        triggeredBy: 'user-1',
        metadata: {
            securityScan: {
                status: 'passed',
                scannedAt: NOW.toISOString(),
                totalFindings: 0,
            },
            replayOf: '00000000-0000-4000-8000-0000000000aa',
        },
        releaseManifest: sealedBody(),
        containerImage: IMAGE,
        imageDigest: DIGEST,
        buildStartedAt: '2026-01-02T00:01:00.000Z',
        buildCompletedAt: '2026-01-02T00:05:00.000Z',
        deployStartedAt: '2026-01-02T00:05:00.000Z',
        deployCompletedAt: '2026-01-02T00:08:00.000Z',
        errorMessage: null,
        createdAt: NOW.toISOString(),
        updatedAt: '2026-01-02T00:08:00.000Z',
        ...overrides,
    }
}

function sealedRow(
    deployment = rowFields(),
    manifest = sealedBody()
): DeploymentManifestRow {
    return {
        ...buildDeploymentManifestRecord({
            deployment,
            manifest,
            sealedAt: NOW,
        }),
        id: 'manifest-1',
        createdAt: NOW,
        updatedAt: NOW,
    }
}

const jobs = [
    {
        id: 'job-1',
        status: 'succeeded',
        attempts: 1,
        workerId: 'worker-1',
        startedAt: '2026-01-02T00:01:00.000Z',
        completedAt: '2026-01-02T00:08:00.000Z',
        lastHeartbeatAt: '2026-01-02T00:04:00.000Z',
        lastError: null,
        createdAt: '2026-01-02T00:00:30.000Z',
    },
]

const approval = {
    status: 'approved' as const,
    requiredRole: 'maintainer',
    requiredApprovals: 1,
    requestedBy: 'user-1',
    requestedBySystem: null,
    decidedBy: 'user-2',
    decidedAt: '2026-01-02T00:00:45.000Z',
    expiresAt: '2026-01-03T00:00:00.000Z',
    createdAt: '2026-01-02T00:00:20.000Z',
}

const votes = [
    {
        userId: 'user-2',
        decision: 'approved' as const,
        comment: 'ship it',
        decidedAt: '2026-01-02T00:00:45.000Z',
    },
]

const logs = [
    {
        level: 'info',
        message: 'Build started',
        phase: 'build',
        step: 'docker-build',
        timestamp: '2026-01-02T00:01:00.000Z',
    },
]

describe('deployment passport', () => {
    it('assembles a verified manifest view, attempts, approvals and a timeline', () => {
        const passport = buildDeploymentPassport({
            deployment: passportDeployment(),
            manifest: sealedRow(),
            jobs,
            approval,
            votes,
            logs,
            generatedAt: NOW,
        })

        expect(passport).toMatchObject({
            deploymentId: 'deploy-1',
            serviceId: 'service-1',
            environment: 'production',
            status: 'success',
            manifest: {
                id: 'manifest-1',
                verified: true,
                integrityHash: hashSealedManifest(sealedBody()),
                imageRef: IMAGE,
                imageDigest: DIGEST,
                sourceRef: 'abc123',
                scanVerdict: 'passed',
                actor: { userId: 'user-1', systemActor: null },
            },
            manifestRefusal: null,
            approvals: {
                status: 'approved',
                requiredRole: 'maintainer',
                requiredApprovals: 1,
                votes: [expect.objectContaining({ userId: 'user-2' })],
            },
            attempts: [
                {
                    attempt: 1,
                    status: 'succeeded',
                    workerId: 'worker-1',
                    error: null,
                },
            ],
            replayOfDeploymentId: '00000000-0000-4000-8000-0000000000aa',
            generatedAt: NOW.toISOString(),
        })

        const kinds = passport.steps.map((step) => step.kind)
        expect(kinds).toContain('created')
        expect(kinds).toContain('queued')
        expect(kinds).toContain('claimed')
        expect(kinds).toContain('approval')
        expect(kinds).toContain('build')
        expect(kinds).toContain('scan')
        expect(kinds).toContain('deploy')
        expect(kinds).toContain('outcome')
        expect(kinds).toContain('manifest')

        // Ascending, deterministic.
        const times = passport.steps.map((step) => step.at)
        expect([...times].sort()).toEqual(times)
    })

    it('reports manifest_missing instead of throwing', () => {
        const passport = buildDeploymentPassport({
            deployment: passportDeployment(),
            manifest: null,
            generatedAt: NOW,
        })

        expect(passport.manifest).toBeNull()
        expect(passport.manifestRefusal).toMatchObject({
            code: 'manifest_missing',
        })
        expect(passport.manifestRefusal?.reason).toContain('manifest_missing:')
        expect(
            passport.steps.find((step) => step.kind === 'manifest')?.status
        ).toBe('warning')
    })

    it('reports manifest_tampered instead of throwing', () => {
        const deployment = passportDeployment()
        const tampered = {
            ...sealedRow(),
            integrityHash: 'tampered-hash',
        }

        const passport = buildDeploymentPassport({
            deployment,
            manifest: tampered,
            generatedAt: NOW,
        })

        expect(passport.manifest).toBeNull()
        expect(passport.manifestRefusal).toMatchObject({
            code: 'manifest_tampered',
        })
        expect(
            passport.steps.find((step) => step.kind === 'manifest')?.status
        ).toBe('error')
    })

    it('is deterministic for the same rows and generatedAt', () => {
        const input = {
            deployment: passportDeployment(),
            manifest: sealedRow(),
            jobs,
            approval,
            votes,
            logs,
            generatedAt: NOW,
        }
        expect(buildDeploymentPassport(input)).toEqual(
            buildDeploymentPassport(input)
        )
    })
})
