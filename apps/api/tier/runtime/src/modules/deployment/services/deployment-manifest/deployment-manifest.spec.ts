import { describe, expect, it } from 'vitest'

import {
    hashDeployableConfig,
    hashEnvironmentVariables,
} from '../deployment-request-resolution/deployment-request-resolution'

import {
    buildDeploymentManifestRecord,
    canonicalManifestJson,
    hashSealedManifest,
    readManifestScanVerdict,
    verifyDeploymentManifest,
    type DeploymentManifestDeploymentRow,
    type DeploymentManifestRow,
} from './deployment-manifest'

const NOW = new Date('2026-01-02T00:00:00.000Z')
const SECRET = 'postgres://user:super-secret-password@db.internal/app'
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
            runtimeRunnerOptions: {
                placement: { region: 'eu-west' },
                replicas: 2,
            },
        },
        effectiveConfig: {
            port: 3000,
            source: {
                sourceType: 'github',
                repositoryUrl: 'https://github.com/acme/repo',
                branch: 'main',
            },
        },
        environmentVariables: hashEnvironmentVariables({
            DATABASE_URL: SECRET,
        }),
        planHash: 'plan-hash-1',
        artifact: {
            image: IMAGE,
            digest: DIGEST,
            recordedAt: NOW.toISOString(),
        },
    }
}

function deploymentRow(
    overrides: Partial<DeploymentManifestDeploymentRow> = {}
): DeploymentManifestDeploymentRow {
    const body = sealedBody()
    return {
        id: 'deploy-1',
        serviceId: 'service-1',
        organizationId: 'org-1',
        environment: 'production',
        environmentId: 'env-1',
        sourceType: 'github',
        sourceConfig: {
            sourceType: 'github',
            repositoryUrl: 'https://github.com/acme/repo',
            branch: 'main',
        },
        containerImage: IMAGE,
        imageDigest: DIGEST,
        metadata: {
            securityScan: { status: 'passed', scannedAt: NOW.toISOString() },
        },
        releaseManifest: body,
        ...overrides,
    }
}

function manifestRow(
    deployment: DeploymentManifestDeploymentRow = deploymentRow(),
    manifest: Record<string, unknown> = sealedBody()
): DeploymentManifestRow {
    const record = buildDeploymentManifestRecord({
        deployment,
        manifest,
        sealedAt: NOW,
    })
    return {
        ...record,
        id: 'manifest-1',
        createdAt: NOW,
        updatedAt: NOW,
    }
}

describe('deployment-manifest', () => {
    it('canonicalises JSON so key order does not change the integrity hash', () => {
        const left: Record<string, unknown> = {
            b: { d: 1, c: [1, 2] },
            a: 'x',
        }
        const right: Record<string, unknown> = {
            a: 'x',
            b: { c: [1, 2], d: 1 },
        }
        expect(canonicalManifestJson(left)).toBe(canonicalManifestJson(right))
        expect(hashSealedManifest(left)).toBe(hashSealedManifest(right))
        expect(hashSealedManifest({ ...left, a: 'y' })).not.toBe(
            hashSealedManifest(left)
        )
    })

    it('builds the extracted columns from the canonical body (C02)', () => {
        const deployment = deploymentRow()
        const record = buildDeploymentManifestRecord({
            deployment,
            sealedAt: NOW,
        })

        expect(record.deploymentId).toBe('deploy-1')
        expect(record.organizationId).toBe('org-1')
        expect(record.schemaVersion).toBe(1)
        expect(record.integrityHash).toBe(hashSealedManifest(sealedBody()))
        expect(record.planHash).toBe('plan-hash-1')
        expect(record.configHash).toBe(
            hashDeployableConfig({
                effectiveConfig: sealedBody().effectiveConfig as Record<
                    string,
                    unknown
                >,
                environmentVariables: hashEnvironmentVariables({
                    DATABASE_URL: SECRET,
                }),
            })
        )
        expect(record.sourceType).toBe('github')
        expect(record.sourceRef).toBe('abc123')
        expect(record.imageRef).toBe(IMAGE)
        expect(record.imageDigest).toBe(DIGEST)
        expect(record.scanVerdict).toBe('passed')
        expect(record.actorUserId).toBe('user-1')
        expect(record.actorSystem).toBeNull()
        expect(record.runnerOptions).toEqual({
            placement: { region: 'eu-west' },
            replicas: 2,
        })
        expect(record.sealedAt).toBe(NOW)
    })

    it('never stores a secret value in the sealed body or columns', () => {
        const record = buildDeploymentManifestRecord({
            deployment: deploymentRow(),
            sealedAt: NOW,
        })
        const serialized = JSON.stringify(record)
        expect(serialized).not.toContain('super-secret-password')
        expect(serialized).toContain('env:DATABASE_URL')
    })

    it('accepts a manifest whose body and columns agree', () => {
        expect(
            verifyDeploymentManifest(manifestRow(), deploymentRow())
        ).toEqual({ ok: true })
    })

    it('detects a mutated body', () => {
        const deployment = deploymentRow()
        const row = manifestRow(deployment, {
            ...sealedBody(),
            planHash: 'plan-hash-2',
        })
        const verification = verifyDeploymentManifest(row, deployment)
        expect(verification.ok).toBe(false)
        if (!verification.ok) {
            expect(verification.code).toBe('manifest_tampered')
            expect(verification.reason).toContain('manifest_tampered:')
        }
    })

    it('detects a mutated integrity hash', () => {
        const verification = verifyDeploymentManifest(
            { ...manifestRow(), integrityHash: 'not-the-hash' },
            deploymentRow()
        )
        expect(verification.ok).toBe(false)
        if (!verification.ok) {
            expect(verification.code).toBe('manifest_tampered')
        }
    })

    it('detects a mutated denormalised column (actor)', () => {
        const verification = verifyDeploymentManifest(
            { ...manifestRow(), actorUserId: 'someone-else' },
            deploymentRow()
        )
        expect(verification.ok).toBe(false)
        if (!verification.ok) {
            expect(verification.code).toBe('manifest_tampered')
        }
    })

    it('detects a mutated runner options column', () => {
        const verification = verifyDeploymentManifest(
            {
                ...manifestRow(),
                runnerOptions: { placement: { region: 'us-east' } },
            },
            deploymentRow()
        )
        expect(verification.ok).toBe(false)
        if (!verification.ok) {
            expect(verification.code).toBe('manifest_tampered')
        }
    })

    it('detects a mutated image digest column', () => {
        const verification = verifyDeploymentManifest(
            { ...manifestRow(), imageDigest: `sha256:${'b'.repeat(64)}` },
            deploymentRow()
        )
        expect(verification.ok).toBe(false)
        if (!verification.ok) {
            expect(verification.code).toBe('manifest_tampered')
        }
    })

    it('detects a deployments row whose working manifest drifted from the seal', () => {
        const deployment = deploymentRow()
        const row = manifestRow(deployment, sealedBody())
        const drifted = {
            ...deployment,
            releaseManifest: { ...sealedBody(), environment: 'staging' },
        }

        const verification = verifyDeploymentManifest(row, drifted)
        expect(verification.ok).toBe(false)
        if (!verification.ok) {
            expect(verification.code).toBe('manifest_tampered')
        }
    })

    it('refuses a manifest that belongs to another deployment', () => {
        const other = deploymentRow({ id: 'deploy-2' })
        const otherBody = { ...sealedBody(), deploymentId: 'deploy-2' }
        const row = manifestRow(other, otherBody)

        const verification = verifyDeploymentManifest(row, deploymentRow())
        expect(verification.ok).toBe(false)
        if (!verification.ok) {
            expect(verification.code).toBe('manifest_foreign')
            expect(verification.reason).toContain('manifest_foreign:')
        }
    })

    it('refuses a manifest that belongs to another service', () => {
        const other = deploymentRow({
            id: 'deploy-2',
            serviceId: 'service-2',
        })
        const otherBody = {
            ...sealedBody(),
            deploymentId: 'deploy-2',
            serviceId: 'service-2',
        }
        const row = manifestRow(other, otherBody)

        const verification = verifyDeploymentManifest(row, deploymentRow())
        expect(verification.ok).toBe(false)
        if (!verification.ok) {
            expect(verification.code).toBe('manifest_foreign')
        }
    })

    it('reads only known scan verdicts from deployment metadata', () => {
        expect(
            readManifestScanVerdict({
                securityScan: { status: 'blocked' },
            })
        ).toBe('blocked')
        expect(
            readManifestScanVerdict({
                securityScan: { status: 'not-a-verdict' },
            })
        ).toBeNull()
        expect(readManifestScanVerdict({})).toBeNull()
        expect(readManifestScanVerdict(null)).toBeNull()
    })
})
