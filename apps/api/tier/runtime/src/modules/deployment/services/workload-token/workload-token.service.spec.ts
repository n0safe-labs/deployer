import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    WorkloadTokenIdentityError,
    WorkloadTokenMintError,
} from './workload-token'
import { hashWorkloadToken } from './workload-token'
import {
    WorkloadCredentialNotFoundError,
    WorkloadCredentialStoreError,
    WorkloadCredentialSyncError,
} from './workload-token.errors'
import {
    buildWorkloadCredentialSnapshot,
    MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS,
    nextWorkloadCredentialGeneration,
    retireActiveWorkloadCredentials,
    revokeWorkloadCredential,
    type WorkloadCredentialProjection,
    type WorkloadCredentialSyncSnapshot,
} from './workload-token.policy'
import { WorkloadTokenService } from './workload-token.service'

import type { WorkloadCredentialGateway } from './workload-token.gateway'
import type {
    IssuedWorkloadCredentialRecord,
    RevokedWorkloadCredentialRecord,
    WorkloadCredentialRepositoryShape,
} from './workload-token.repository'

const NOW = 1_700_000_000_000
const ORG_ID = 'org-1'
const ENVIRONMENT_ID = '00000000-0000-4000-8000-000000000003'

class InMemoryRepository implements WorkloadCredentialRepositoryShape {
    rows: WorkloadCredentialProjection[] = []
    issueFailure: WorkloadCredentialStoreError | null = null
    revokeFailure: WorkloadCredentialStoreError | null = null

    issue(input: Parameters<WorkloadCredentialRepositoryShape['issue']>[0]) {
        return Effect.suspend(
            (): Effect.Effect<
                IssuedWorkloadCredentialRecord,
                WorkloadCredentialStoreError
            > => {
                if (this.issueFailure !== null) {
                    return Effect.fail(this.issueFailure)
                }
                const existing = this.rows.filter(
                    (row) => row.workloadId === input.workloadId
                )
                const priorActive = existing
                    .filter((row) => row.status === 'active')
                    .sort(
                        (left, right) =>
                            right.generation - left.generation ||
                            right.issuedAt - left.issuedAt
                    )[0]
                const generation = nextWorkloadCredentialGeneration(existing)
                const minted = input.mint({
                    generation,
                    organizationId: ORG_ID,
                })
                const retired = retireActiveWorkloadCredentials(
                    existing,
                    input.nowMs,
                    input.overlapMs
                )
                const retiredById = new Map(
                    retired.map((row) => [row.credentialId, row])
                )
                this.rows = this.rows.map((row) =>
                    row.workloadId === input.workloadId
                        ? (retiredById.get(row.credentialId) ?? row)
                        : row
                )
                const credential: WorkloadCredentialProjection = {
                    credentialId: input.credentialId,
                    tokenHash: hashWorkloadToken(minted.token),
                    organizationId: ORG_ID,
                    projectId: input.projectId,
                    workloadId: input.workloadId,
                    serviceId: input.serviceId,
                    deploymentId: input.deploymentId,
                    environment: input.environment,
                    nodeId: input.nodeId,
                    scopes: [...minted.claims.scopes],
                    status: 'active',
                    generation,
                    issuedAt: minted.claims.iat * 1_000,
                    expiresAt: minted.claims.exp * 1_000,
                    rotatedFrom: priorActive?.credentialId ?? null,
                    overlapExpiresAt: null,
                    revokedAt: null,
                }
                this.rows.push(credential)
                const snapshot = buildWorkloadCredentialSnapshot(
                    this.rows,
                    input.nodeId,
                    input.nowMs
                )
                return Effect.succeed({
                    token: minted.token,
                    claims: minted.claims,
                    credential,
                    snapshot,
                })
            }
        )
    }

    revoke(input: Parameters<WorkloadCredentialRepositoryShape['revoke']>[0]) {
        return Effect.suspend(
            (): Effect.Effect<
                RevokedWorkloadCredentialRecord,
                WorkloadCredentialStoreError | WorkloadCredentialNotFoundError
            > => {
                if (this.revokeFailure !== null) {
                    return Effect.fail(this.revokeFailure)
                }
                const index = this.rows.findIndex(
                    (row) => row.credentialId === input.credentialId
                )
                if (index === -1) {
                    return Effect.fail(
                        new WorkloadCredentialNotFoundError({
                            credentialId: input.credentialId,
                        })
                    )
                }
                const current = this.rows[index]
                if (current === undefined) {
                    return Effect.fail(
                        new WorkloadCredentialNotFoundError({
                            credentialId: input.credentialId,
                        })
                    )
                }
                const credential = revokeWorkloadCredential(
                    current,
                    input.nowMs
                )
                this.rows[index] = credential
                const snapshot = buildWorkloadCredentialSnapshot(
                    this.rows,
                    credential.nodeId,
                    input.nowMs
                )
                return Effect.succeed({ credential, snapshot })
            }
        )
    }
}

function setup(options?: {
    secret?: string | null
    repository?: InMemoryRepository
    nowMs?: number
    overlapMs?: number
}) {
    const repository = options?.repository ?? new InMemoryRepository()
    let platformSecret =
        options !== undefined && 'secret' in options
            ? (options.secret ?? null)
            : 'test-platform-secret'
    let now = options?.nowMs ?? NOW
    let idCounter = 0
    const synced: WorkloadCredentialSyncSnapshot[] = []
    const gateway = {
        resolveNodeId: vi.fn(() => Promise.resolve('node-a')),
        sync: vi.fn((snapshot: WorkloadCredentialSyncSnapshot) => {
            synced.push(snapshot)
            return Promise.resolve()
        }),
    } satisfies WorkloadCredentialGateway
    const host = {
        run: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(PlatformSecret, {
                        get: () => Effect.succeed(platformSecret),
                        accepted: () =>
                            Effect.succeed(
                                platformSecret === null ? [] : [platformSecret]
                            ),
                    })
                ) as Effect.Effect<A, E>
            ),
    }
    const service = new WorkloadTokenService({
        host: host,
        repository,
        gateway,
        now: () => now,
        newCredentialId: () => `credential-${String(++idCounter)}`,
        ...(options?.overlapMs === undefined
            ? {}
            : { overlapMs: options.overlapMs }),
    })
    return {
        repository,
        gateway,
        service,
        synced,
        setSecret: (next: string | null) => {
            platformSecret = next
        },
        setNow: (next: number) => {
            now = next
        },
    }
}

const issueInput = {
    deploymentId: 'deployment-1',
    serviceId: 'service-1',
    projectId: 'project-1',
    environment: 'production',
    environmentId: ENVIRONMENT_ID,
}

describe('WorkloadTokenService', () => {
    it('issues, persists a hash-only projection and syncs the snapshot without plaintext', async () => {
        const fixture = setup()
        const issued = await fixture.service.issueForDeployment(issueInput)

        expect(issued.token.split('.')).toHaveLength(3)
        expect(issued.credential).toMatchObject({
            credentialId: 'credential-1',
            organizationId: ORG_ID,
            projectId: 'project-1',
            workloadId: 'service-1:production',
            serviceId: 'service-1',
            deploymentId: 'deployment-1',
            environment: 'production',
            nodeId: 'node-a',
            status: 'active',
            generation: 1,
            rotatedFrom: null,
            overlapExpiresAt: null,
            revokedAt: null,
        })
        expect(issued.credential.tokenHash).toBe(
            hashWorkloadToken(issued.token)
        )
        expect(issued.credential.tokenHash).not.toContain(issued.token)
        expect(JSON.stringify(issued.snapshot)).not.toContain(issued.token)
        expect(issued.snapshot).not.toHaveProperty('token')
        expect(fixture.synced).toHaveLength(1)
        expect(fixture.synced[0]).toEqual(issued.snapshot)
        expect(fixture.repository.rows).toHaveLength(1)
        expect(fixture.repository.rows[0]?.tokenHash).toBe(
            hashWorkloadToken(issued.token)
        )
        const payload = JSON.parse(
            Buffer.from(issued.token.split('.')[1] ?? '', 'base64url').toString(
                'utf8'
            )
        ) as Record<string, unknown>
        expect(payload).toMatchObject({
            aud: 'deployer-runtime',
            v: 1,
            jti: 'credential-1',
            gen: 1,
            org: ORG_ID,
            project: 'project-1',
            environment: 'production',
            environmentId: ENVIRONMENT_ID,
            service: 'service-1',
            sub: 'service-1',
            workload: 'service-1:production',
            deployment: 'deployment-1',
            node: 'node-a',
        })
    })

    it('rotates: the prior active credential becomes retiring with a bounded overlap and the new one active', async () => {
        const fixture = setup()
        const first = await fixture.service.issueForDeployment(issueInput)
        fixture.setNow(NOW + 60_000)
        const second = await fixture.service.issueForDeployment(issueInput)

        expect(second.credential.generation).toBe(2)
        expect(second.credential.rotatedFrom).toBe(
            first.credential.credentialId
        )
        expect(second.credential.status).toBe('active')
        const prior = fixture.repository.rows.find(
            (row) => row.credentialId === first.credential.credentialId
        )
        expect(prior?.status).toBe('retiring')
        expect(prior?.overlapExpiresAt).toBe(
            NOW + 60_000 + 72 * 60 * 60 * 1_000
        )
        expect(second.snapshot.credentials.map((row) => row.status)).toEqual([
            'retiring',
            'active',
        ])
        expect(JSON.stringify(second.snapshot)).not.toContain(first.token)
        expect(JSON.stringify(second.snapshot)).not.toContain(second.token)
    })

    it('caps the rotation overlap at 72 hours', async () => {
        const fixture = setup({
            overlapMs: MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS + 60 * 60 * 1_000,
        })
        const first = await fixture.service.issueForDeployment(issueInput)
        fixture.setNow(NOW + 1_000)
        await fixture.service.issueForDeployment(issueInput)

        const prior = fixture.repository.rows.find(
            (row) => row.credentialId === first.credential.credentialId
        )
        expect(prior?.overlapExpiresAt).toBe(
            NOW + 1_000 + MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS
        )
    })

    it('revokes immediately, syncs the revoked projection and rejects unknown credentials', async () => {
        const fixture = setup()
        const issued = await fixture.service.issueForDeployment(issueInput)
        fixture.setNow(NOW + 5_000)
        const revoked = await fixture.service.revokeCredential({
            credentialId: issued.credential.credentialId,
        })

        expect(revoked.credential.status).toBe('revoked')
        expect(revoked.credential.revokedAt).toBe(NOW + 5_000)
        expect(revoked.snapshot.credentials[0]?.status).toBe('revoked')
        expect(fixture.synced).toHaveLength(2)
        expect(JSON.stringify(revoked.snapshot)).not.toContain(issued.token)
        await expect(
            fixture.service.revokeCredential({ credentialId: 'missing' })
        ).rejects.toBeInstanceOf(WorkloadCredentialNotFoundError)
    })

    it('fails closed with a typed error when the platform secret is missing', async () => {
        const fixture = setup({ secret: null })
        await expect(
            fixture.service.issueForDeployment(issueInput)
        ).rejects.toBeInstanceOf(WorkloadTokenMintError)
        expect(fixture.gateway.resolveNodeId).not.toHaveBeenCalled()
        expect(fixture.gateway.sync).not.toHaveBeenCalled()
    })

    it('fails closed with a typed error when the credential store is unavailable', async () => {
        const repository = new InMemoryRepository()
        repository.issueFailure = new WorkloadCredentialStoreError({
            operation: 'issue',
            reason: 'database unavailable',
        })
        const fixture = setup({ repository })
        await expect(
            fixture.service.issueForDeployment(issueInput)
        ).rejects.toBeInstanceOf(WorkloadCredentialStoreError)
        expect(fixture.gateway.sync).not.toHaveBeenCalled()
    })

    it('fails closed with a typed error when node identity resolution or sync fails', async () => {
        const fixture = setup()
        fixture.gateway.resolveNodeId.mockRejectedValueOnce(
            new Error('admin socket absent')
        )
        await expect(
            fixture.service.issueForDeployment(issueInput)
        ).rejects.toBeInstanceOf(WorkloadCredentialSyncError)

        const syncFixture = setup()
        syncFixture.gateway.sync.mockRejectedValueOnce(
            new Error('agent refused')
        )
        await expect(
            syncFixture.service.issueForDeployment(issueInput)
        ).rejects.toBeInstanceOf(WorkloadCredentialSyncError)
    })

    it('fails closed with a typed error when the deployment has no project', async () => {
        const fixture = setup()
        await expect(
            fixture.service.issueForDeployment({
                ...issueInput,
                projectId: null,
            })
        ).rejects.toBeInstanceOf(WorkloadCredentialStoreError)
    })

    it('fails closed with a typed error when the deployment has no valid environment id', async () => {
        const fixture = setup()
        await expect(
            fixture.service.issueForDeployment({
                ...issueInput,
                environmentId: null,
            })
        ).rejects.toBeInstanceOf(WorkloadTokenIdentityError)
        await expect(
            fixture.service.issueForDeployment({
                ...issueInput,
                environmentId: 'not-a-uuid',
            })
        ).rejects.toBeInstanceOf(WorkloadTokenIdentityError)
        expect(fixture.gateway.resolveNodeId).not.toHaveBeenCalled()
        expect(fixture.gateway.sync).not.toHaveBeenCalled()
        expect(fixture.repository.rows).toHaveLength(0)
    })
})
