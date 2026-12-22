import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    WorkloadCredentialLifecycleConflictError,
    WorkloadCredentialLifecycleNotFoundError,
    WorkloadCredentialTargetError,
} from './workload-credential-lifecycle.errors'
import {
    normalizeTargetNodeIds,
    retireActiveCredentials,
    type WorkloadCredentialEventDraft,
    type WorkloadCredentialLifecycleProjection,
    type WorkloadCredentialNodeSyncDraft,
} from './workload-credential-lifecycle.policy'
import { WorkloadCredentialLifecycleService } from './workload-credential-lifecycle.service'
import {
    hashWorkloadToken,
    WorkloadTokenMintError,
    type WorkloadTokenScope,
} from './workload-token'
import {
    WorkloadCredentialStoreError,
    WorkloadCredentialSyncError,
} from './workload-token.errors'
import { MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS } from './workload-token.policy'

import type { MultiNodeWorkloadCredentialGatewayShape } from './workload-credential-lifecycle.gateway'
import type {
    IssueLifecycleCredentialInput,
    ListDueForRenewalInput,
    RotateLifecycleCredentialInput,
    RevokeLifecycleCredentialInput,
    WorkloadCredentialLifecycleRepositoryShape,
} from './workload-credential-lifecycle.repository'

const NOW = 1_700_000_000_000
const ENVIRONMENT_ID = '00000000-0000-4000-8000-000000000003'
const ORG = 'org-1'

class InMemoryLifecycleRepository implements WorkloadCredentialLifecycleRepositoryShape {
    rows: WorkloadCredentialLifecycleProjection[] = []
    events: WorkloadCredentialEventDraft[] = []
    syncs: WorkloadCredentialNodeSyncDraft[] = []
    issueFailure: WorkloadCredentialStoreError | null = null
    syncWriteFailure = false
    issueScopes: readonly WorkloadTokenScope[] | undefined = undefined
    rotateScopes: readonly WorkloadTokenScope[] | undefined = undefined
    rotateConflict: WorkloadCredentialLifecycleConflictError | null = null

    issue(
        input: IssueLifecycleCredentialInput
    ): ReturnType<WorkloadCredentialLifecycleRepositoryShape['issue']> {
        return Effect.suspend(() => {
            if (this.issueFailure !== null)
                return Effect.fail(this.issueFailure)
            const existing = this.rows.filter(
                (row) => row.workloadId === input.workloadId
            )
            const active = existing
                .filter((row) => row.status === 'active')
                .sort(
                    (left, right) =>
                        right.generation - left.generation ||
                        right.issuedAt - left.issuedAt
                )
            const prior = active[0] ?? null
            const generation =
                existing.reduce(
                    (max, row) => Math.max(max, row.generation),
                    0
                ) + 1
            const minted = input.mint({
                generation,
                organizationId: ORG,
                ...(this.issueScopes === undefined
                    ? {}
                    : { scopes: this.issueScopes }),
            })
            const retired = retireActiveCredentials(
                existing,
                input.nowMs,
                input.overlapMs ?? MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS
            )
            const retiredById = new Map(
                retired.map((row) => [row.credentialId, row])
            )
            this.rows = this.rows.map((row) =>
                row.workloadId === input.workloadId
                    ? (retiredById.get(row.credentialId) ?? row)
                    : row
            )
            const targetNodeIds = normalizeTargetNodeIds(input.targetNodeIds)
            const credential: WorkloadCredentialLifecycleProjection = {
                credentialId: input.credentialId,
                tokenHash: hashWorkloadToken(minted.token),
                organizationId: ORG,
                projectId: input.projectId,
                workloadId: input.workloadId,
                serviceId: input.serviceId,
                deploymentId: input.deploymentId,
                environment: input.environment,
                environmentId: input.environmentId,
                nodeId: targetNodeIds[0] ?? '',
                targetNodeIds,
                scopes: [...minted.claims.scopes],
                status: 'active',
                generation,
                issuedAt: minted.claims.iat * 1_000,
                expiresAt: minted.claims.exp * 1_000,
                rotatedFrom: prior?.credentialId ?? null,
                overlapExpiresAt: null,
                revokedAt: null,
                renewedAt: null,
                rotationReason: input.rotationReason ?? null,
                revokedBy: null,
                revokeReason: null,
                auditRequestId: input.auditRequestId ?? null,
            }
            this.rows.push(credential)
            return Effect.succeed({
                token: minted.token,
                claims: minted.claims,
                credential,
                credentials: [...this.rows],
                priorCredential: prior,
            })
        })
    }

    rotate(
        input: RotateLifecycleCredentialInput
    ): ReturnType<WorkloadCredentialLifecycleRepositoryShape['rotate']> {
        return Effect.suspend(
            (): ReturnType<
                WorkloadCredentialLifecycleRepositoryShape['rotate']
            > => {
                if (this.rotateConflict !== null) {
                    return Effect.fail(this.rotateConflict)
                }
                const source = this.rows.find(
                    (row) => row.credentialId === input.sourceCredentialId
                )
                if (source === undefined) {
                    return Effect.fail(
                        new WorkloadCredentialLifecycleNotFoundError({
                            credentialId: input.sourceCredentialId,
                        })
                    )
                }
                const existing = this.rows.filter(
                    (row) => row.workloadId === source.workloadId
                )
                const generation =
                    existing.reduce(
                        (max, row) => Math.max(max, row.generation),
                        0
                    ) + 1
                const targetNodeIds = normalizeTargetNodeIds(
                    input.targetNodeIds ?? source.targetNodeIds
                )
                const minted = input.mint({
                    generation,
                    organizationId: source.organizationId,
                    credential: source,
                    ...(this.rotateScopes === undefined
                        ? {}
                        : { scopes: this.rotateScopes }),
                })
                const retired = retireActiveCredentials(
                    existing,
                    input.nowMs,
                    input.overlapMs ?? MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS
                )
                const retiredById = new Map(
                    retired.map((row) => [row.credentialId, row])
                )
                this.rows = this.rows.map((row) =>
                    row.workloadId === source.workloadId
                        ? (retiredById.get(row.credentialId) ?? row)
                        : row
                )
                const priorActive = existing.find(
                    (row) => row.status === 'active'
                )
                const credential: WorkloadCredentialLifecycleProjection = {
                    ...source,
                    credentialId: input.newCredentialId,
                    tokenHash: hashWorkloadToken(minted.token),
                    nodeId: targetNodeIds[0] ?? source.nodeId,
                    targetNodeIds,
                    scopes: [...minted.claims.scopes],
                    status: 'active',
                    generation,
                    issuedAt: minted.claims.iat * 1_000,
                    expiresAt: minted.claims.exp * 1_000,
                    rotatedFrom:
                        priorActive?.credentialId ?? source.credentialId,
                    overlapExpiresAt: null,
                    revokedAt: null,
                    renewedAt: input.nowMs,
                    rotationReason: input.reason ?? null,
                    revokedBy: null,
                    revokeReason: null,
                    auditRequestId: input.auditRequestId ?? null,
                }
                this.rows.push(credential)
                return Effect.succeed({
                    token: minted.token,
                    claims: minted.claims,
                    credential,
                    credentials: [...this.rows],
                    priorCredential: source,
                })
            }
        )
    }

    revoke(
        input: RevokeLifecycleCredentialInput
    ): ReturnType<WorkloadCredentialLifecycleRepositoryShape['revoke']> {
        return Effect.suspend(() => {
            const index = this.rows.findIndex(
                (row) => row.credentialId === input.credentialId
            )
            if (index === -1) {
                return Effect.fail(
                    new WorkloadCredentialLifecycleNotFoundError({
                        credentialId: input.credentialId,
                    })
                )
            }
            const current = this.rows[index]!
            const updated: WorkloadCredentialLifecycleProjection =
                current.status === 'revoked'
                    ? current
                    : {
                          ...current,
                          status: 'revoked',
                          revokedAt: input.nowMs,
                          revokedBy: input.actor ?? null,
                          revokeReason: input.reason ?? null,
                          auditRequestId: input.auditRequestId ?? null,
                      }
            this.rows[index] = updated
            return Effect.succeed({
                credential: updated,
                credentials: [...this.rows],
            })
        })
    }

    findById(
        credentialId: string
    ): ReturnType<WorkloadCredentialLifecycleRepositoryShape['findById']> {
        return Effect.succeed(
            this.rows.find((row) => row.credentialId === credentialId) ?? null
        )
    }

    listByWorkload(
        workloadId: string
    ): ReturnType<
        WorkloadCredentialLifecycleRepositoryShape['listByWorkload']
    > {
        return Effect.succeed(
            this.rows.filter((row) => row.workloadId === workloadId)
        )
    }

    listDueForRenewal(
        input: ListDueForRenewalInput
    ): ReturnType<
        WorkloadCredentialLifecycleRepositoryShape['listDueForRenewal']
    > {
        return Effect.succeed(
            this.rows
                .filter(
                    (row) =>
                        row.status === 'active' &&
                        row.revokedAt === null &&
                        row.expiresAt <= input.nowMs + input.leadMs
                )
                .sort((left, right) => left.expiresAt - right.expiresAt)
                .slice(0, input.limit ?? 50)
        )
    }

    recordNodeSync(
        input: WorkloadCredentialNodeSyncDraft
    ): ReturnType<
        WorkloadCredentialLifecycleRepositoryShape['recordNodeSync']
    > {
        if (this.syncWriteFailure) {
            return Effect.fail(
                new WorkloadCredentialStoreError({
                    operation: 'recordNodeSync',
                    reason: 'ledger down',
                })
            )
        }
        const index = this.syncs.findIndex(
            (sync) =>
                sync.credentialId === input.credentialId &&
                sync.nodeId === input.nodeId
        )
        if (index === -1) this.syncs.push(input)
        else this.syncs[index] = input
        return Effect.void
    }

    recordEvent(
        input: WorkloadCredentialEventDraft
    ): ReturnType<WorkloadCredentialLifecycleRepositoryShape['recordEvent']> {
        this.events.push(input)
        return Effect.void
    }
}

type SyncBehaviour = (
    nodeId: string,
    snapshot: Parameters<MultiNodeWorkloadCredentialGatewayShape['syncNode']>[1]
) => Promise<void>

function makeFixture(options?: {
    now?: number
    overlapMs?: number
    repository?: InMemoryLifecycleRepository
    sync?: SyncBehaviour
    resolveTargets?: MultiNodeWorkloadCredentialGatewayShape['resolveTargetNodeIds']
}) {
    const repository = options?.repository ?? new InMemoryLifecycleRepository()
    let platformSecret: string | null = 'test-platform-secret'
    let now = options?.now ?? NOW
    let ids = 0
    const synced: {
        nodeId: string
        snapshot: Parameters<
            MultiNodeWorkloadCredentialGatewayShape['syncNode']
        >[1]
    }[] = []
    const gateway: MultiNodeWorkloadCredentialGatewayShape = {
        resolveTargetNodeIds:
            options?.resolveTargets ??
            vi.fn((input) => {
                if (input.explicitTargetNodeIds !== undefined) {
                    const normalized = normalizeTargetNodeIds(
                        input.explicitTargetNodeIds
                    )
                    if (normalized.length === 0) {
                        return Promise.reject(
                            new WorkloadCredentialTargetError({
                                reason: 'empty targets',
                            })
                        )
                    }
                    return Promise.resolve(normalized)
                }
                if (input.placementNodeIds !== undefined) {
                    return Promise.resolve(
                        normalizeTargetNodeIds(input.placementNodeIds)
                    )
                }
                return Promise.resolve(['node-local'])
            }),
        syncNode: vi.fn(async (nodeId, snapshot) => {
            if (options?.sync !== undefined) {
                await options.sync(nodeId, snapshot)
                synced.push({ nodeId, snapshot })
                return
            }
            synced.push({ nodeId, snapshot })
        }),
    }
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
    const service = new WorkloadCredentialLifecycleService({
        host: host,
        repository,
        gateway,
        now: () => now,
        newCredentialId: () => `credential-${String(++ids)}`,
        ...(options?.overlapMs === undefined
            ? {}
            : { overlapMs: options.overlapMs }),
    })
    return {
        repository,
        gateway,
        service,
        synced,
        setSecret: (value: string | null) => {
            platformSecret = value
        },
        setNow: (value: number) => {
            now = value
        },
    }
}

const issueInput = {
    deploymentId: 'deployment-1',
    serviceId: 'service-1',
    projectId: 'project-1',
    environment: 'production',
    environmentId: ENVIRONMENT_ID,
    targetNodeIds: ['node-b', 'node-a'],
}

describe('WorkloadCredentialLifecycleService multi-node issue', () => {
    it('mints a multi-node claim set and syncs one node-local snapshot per target', async () => {
        const fixture = makeFixture()
        const issued = await fixture.service.issueForDeployment(issueInput)

        expect(issued.credential.targetNodeIds).toEqual(['node-a', 'node-b'])
        expect(issued.credential.nodeId).toBe('node-a')
        expect(issued.token.split('.')).toHaveLength(3)
        const payload = JSON.parse(
            Buffer.from(issued.token.split('.')[1] ?? '', 'base64url').toString(
                'utf8'
            )
        ) as Record<string, unknown>
        expect(payload).toMatchObject({
            jti: 'credential-1',
            gen: 1,
            node: 'node-a',
            nodes: ['node-a', 'node-b'],
            environmentId: ENVIRONMENT_ID,
        })
        expect(fixture.synced.map((entry) => entry.nodeId)).toEqual([
            'node-a',
            'node-b',
        ])
        expect(
            fixture.synced.map((entry) =>
                entry.snapshot.credentials.map(
                    (credential) => credential.nodeId
                )
            )
        ).toEqual([['node-a'], ['node-b']])
        expect(JSON.stringify(fixture.synced)).not.toContain(issued.token)
        expect(
            fixture.repository.events.map((event) => event.eventType)
        ).toEqual(['issued', 'synced', 'synced'])
        expect(
            fixture.repository.syncs.map((sync) => ({
                nodeId: sync.nodeId,
                status: sync.status,
            }))
        ).toEqual([
            { nodeId: 'node-a', status: 'synced' },
            { nodeId: 'node-b', status: 'synced' },
        ])
    })

    it('resolves placement node ids when explicit targets are absent', async () => {
        const fixture = makeFixture()
        const issued = await fixture.service.issueForDeployment({
            ...issueInput,
            targetNodeIds: undefined,
            placementNodeIds: ['node-p2', 'node-p1'],
        })
        expect(issued.credential.targetNodeIds).toEqual(['node-p1', 'node-p2'])
        expect(fixture.synced.map((entry) => entry.nodeId)).toEqual([
            'node-p1',
            'node-p2',
        ])
    })

    it('refuses an empty explicit target set with a typed error and syncs nothing', async () => {
        const fixture = makeFixture()
        await expect(
            fixture.service.issueForDeployment({
                ...issueInput,
                targetNodeIds: [],
            })
        ).rejects.toBeInstanceOf(WorkloadCredentialTargetError)
        expect(fixture.synced).toHaveLength(0)
        expect(fixture.repository.rows).toHaveLength(0)
    })

    it('persists sync failure rows/events and throws typed error naming node and admin socket', async () => {
        const fixture = makeFixture({
            sync: (nodeId) => {
                if (nodeId === 'node-b') {
                    return Promise.reject(
                        new WorkloadCredentialSyncError({
                            reason: 'node node-b (admin socket /run/b/admin.sock): connection refused',
                        })
                    )
                }
                return Promise.resolve()
            },
        })
        await expect(
            fixture.service.issueForDeployment(issueInput)
        ).rejects.toMatchObject({
            _tag: 'WorkloadCredentialSyncError',
            reason: expect.stringContaining('node node-b'),
        })
        await expect(
            fixture.service.issueForDeployment({
                ...issueInput,
                targetNodeIds: ['node-b'],
            })
        ).rejects.toMatchObject({
            reason: expect.stringContaining('/run/b/admin.sock'),
        })
        // First attempt synced node-a then failed node-b; second was node-b only.
        expect(fixture.repository.syncs).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    nodeId: 'node-a',
                    status: 'synced',
                }),
                expect.objectContaining({
                    nodeId: 'node-b',
                    status: 'failed',
                    error: expect.stringContaining('/run/b/admin.sock'),
                }),
            ])
        )
        expect(
            fixture.repository.events.filter(
                (event) => event.eventType === 'sync_failed'
            )
        ).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    nodeId: 'node-b',
                    eventType: 'sync_failed',
                    reason: expect.stringContaining('node node-b'),
                }),
            ])
        )
    })

    it('fails closed when the platform secret is missing', async () => {
        const fixture = makeFixture()
        fixture.setSecret(null)
        await expect(
            fixture.service.issueForDeployment(issueInput)
        ).rejects.toBeInstanceOf(WorkloadTokenMintError)
        expect(fixture.synced).toHaveLength(0)
        expect(fixture.repository.rows).toHaveLength(0)
    })

    it('fails typed when repository persistence fails', async () => {
        const repository = new InMemoryLifecycleRepository()
        repository.issueFailure = new WorkloadCredentialStoreError({
            operation: 'issue',
            reason: 'database unavailable',
        })
        const fixture = makeFixture({ repository })
        await expect(
            fixture.service.issueForDeployment(issueInput)
        ).rejects.toBeInstanceOf(WorkloadCredentialStoreError)
        expect(fixture.synced).toHaveLength(0)
    })
})

function tokenClaims(token: string): Record<string, unknown> {
    return JSON.parse(
        Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')
    ) as Record<string, unknown>
}

describe('WorkloadCredentialLifecycleService policy scopes', () => {
    it('mints scopes supplied by repository policy resolution', async () => {
        const repository = new InMemoryLifecycleRepository()
        repository.issueScopes = ['identity', 'logs.write', 'secrets.write']
        const fixture = makeFixture({ repository })
        const issued = await fixture.service.issueForDeployment(issueInput)

        expect(issued.credential.scopes).toEqual([
            'identity',
            'logs.write',
            'secrets.write',
        ])
        expect(tokenClaims(issued.token).scopes).toEqual([
            'identity',
            'logs.write',
            'secrets.write',
        ])
    })

    it('keeps shipped default scopes when a fake repository omits scopes', async () => {
        const fixture = makeFixture()
        const issued = await fixture.service.issueForDeployment(issueInput)

        expect(tokenClaims(issued.token).scopes).toEqual([
            'identity',
            'discovery',
            'config.read',
            'flags.read',
            'logs.read',
            'logs.write',
            'metrics.read',
            'metrics.write',
            'usage.read',
            'health.read',
            'health.report',
            'storage.read',
            'storage.write',
            'database.read',
            'database.write',
            'secrets.metadata',
            'secrets.read',
            'secrets.rotate',
            'processes.read',
            'processes.write',
            'processes.exec',
            'jobs.read',
            'jobs.write',
            'schedules.read',
            'schedules.manage',
            'events.read',
            'events.publish',
            'auth.peer',
            'auth.verify',
            'access_log.read',
            'gateway.exchange',
            'gateway.read',
            'gateway.revoke',
            'network.read',
            'network.manage',
            'webhooks.read',
            'webhooks.manage',
            'cdn.read',
            'cdn.write',
            'sidecars.read',
            'sidecars.manage',
        ])
    })

    it('renews with fresh policy-derived scopes instead of preserving old scopes', async () => {
        const repository = new InMemoryLifecycleRepository()
        repository.issueScopes = ['identity']
        const fixture = makeFixture({ repository })
        const issued = await fixture.service.issueForDeployment(issueInput)
        repository.rotateScopes = ['identity', 'config.read']
        fixture.setNow(NOW + 60_000)

        const renewed = await fixture.service.renewCredential({
            credentialId: issued.credential.credentialId,
            actor: 'system:workload-credential-renewal',
            reason: 'scheduled_renewal',
        })

        expect(renewed.priorCredential.scopes).toEqual(['identity'])
        expect(renewed.credential.scopes).toEqual(['identity', 'config.read'])
        expect(tokenClaims(renewed.token).scopes).toEqual([
            'identity',
            'config.read',
        ])
        expect(renewed.credential.generation).toBe(2)
        const prior = fixture.repository.rows.find(
            (row) => row.credentialId === issued.credential.credentialId
        )
        expect(prior?.status).toBe('retiring')
        expect(prior?.overlapExpiresAt).toBe(
            NOW + 60_000 + MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS
        )
    })

    it('keeps an empty policy scope set empty on renewal', async () => {
        const repository = new InMemoryLifecycleRepository()
        repository.issueScopes = ['identity', 'logs.read']
        const fixture = makeFixture({ repository })
        const issued = await fixture.service.issueForDeployment(issueInput)
        repository.rotateScopes = []

        const renewed = await fixture.service.renewCredential({
            credentialId: issued.credential.credentialId,
        })

        expect(renewed.credential.scopes).toEqual([])
        expect(tokenClaims(renewed.token).scopes).toEqual([])
        expect(renewed.priorCredential.scopes).toEqual([
            'identity',
            'logs.read',
        ])
    })
})

describe('WorkloadCredentialLifecycleService renewal/rotation', () => {
    it('renews with generation+1, retires prior with <=72h overlap and syncs every target', async () => {
        const fixture = makeFixture({
            overlapMs: MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS + 60_000,
        })
        const first = await fixture.service.issueForDeployment(issueInput)
        fixture.setNow(NOW + 60_000)
        const renewed = await fixture.service.renewCredential({
            credentialId: first.credential.credentialId,
            actor: 'user-1',
            reason: 'scheduled renewal',
            auditRequestId: 'req-1',
            overlapMs: MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS + 3_600_000,
        })

        expect(renewed.credential.generation).toBe(2)
        expect(renewed.credential.status).toBe('active')
        expect(renewed.credential.renewedAt).toBe(NOW + 60_000)
        expect(renewed.credential.rotationReason).toBe('scheduled renewal')
        expect(renewed.credential.rotatedFrom).toBe(
            first.credential.credentialId
        )
        const prior = fixture.repository.rows.find(
            (row) => row.credentialId === first.credential.credentialId
        )
        expect(prior?.status).toBe('retiring')
        expect(prior?.overlapExpiresAt).toBe(
            NOW + 60_000 + MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS
        )
        expect(
            fixture.repository.rows.filter((row) => row.status === 'active')
        ).toHaveLength(1)
        expect(renewed.snapshots.map((snapshot) => snapshot.nodeId)).toEqual([
            'node-a',
            'node-b',
        ])
        for (const snapshot of renewed.snapshots) {
            expect(snapshot.credentials.map((entry) => entry.status)).toEqual([
                'retiring',
                'active',
            ])
        }
        const payload = JSON.parse(
            Buffer.from(
                renewed.token.split('.')[1] ?? '',
                'base64url'
            ).toString('utf8')
        ) as Record<string, unknown>
        expect(payload).toMatchObject({
            jti: renewed.credential.credentialId,
            gen: 2,
            nodes: ['node-a', 'node-b'],
        })
        expect(
            fixture.repository.events.find(
                (event) => event.eventType === 'renewed'
            )
        ).toMatchObject({
            credentialId: renewed.credential.credentialId,
            actor: 'user-1',
            reason: 'scheduled renewal',
            auditRequestId: 'req-1',
            generation: 2,
        })
        expect(JSON.stringify(renewed.snapshots)).not.toContain(first.token)
        expect(JSON.stringify(renewed.snapshots)).not.toContain(renewed.token)
    })

    it('refuses renewing a revoked or unknown credential typed', async () => {
        const fixture = makeFixture()
        const issued = await fixture.service.issueForDeployment(issueInput)
        await fixture.service.revokeCredential({
            credentialId: issued.credential.credentialId,
            actor: 'user-1',
            reason: 'leaked',
        })
        await expect(
            fixture.service.renewCredential({
                credentialId: issued.credential.credentialId,
            })
        ).rejects.toBeInstanceOf(WorkloadCredentialLifecycleConflictError)
        await expect(
            fixture.service.renewCredential({ credentialId: 'missing' })
        ).rejects.toBeInstanceOf(WorkloadCredentialLifecycleNotFoundError)
    })

    it('passes through a typed conflict raised by the repository rotate guard', async () => {
        const repository = new InMemoryLifecycleRepository()
        const fixture = makeFixture({ repository })
        const issued = await fixture.service.issueForDeployment(issueInput)
        repository.rotateConflict =
            new WorkloadCredentialLifecycleConflictError({
                credentialId: issued.credential.credentialId,
                reason: 'the credential is revoked',
            })
        await expect(
            fixture.service.renewCredential({
                credentialId: issued.credential.credentialId,
            })
        ).rejects.toBeInstanceOf(WorkloadCredentialLifecycleConflictError)
    })
})

describe('WorkloadCredentialLifecycleService revocation', () => {
    it('revokes with audit fields, records event and pushes revoked snapshots to all targets', async () => {
        const fixture = makeFixture()
        const issued = await fixture.service.issueForDeployment(issueInput)
        fixture.setNow(NOW + 5_000)
        const revoked = await fixture.service.revokeCredential({
            credentialId: issued.credential.credentialId,
            actor: 'user-1',
            reason: 'operator revoke',
            auditRequestId: 'req-2',
        })
        expect(revoked.credential.status).toBe('revoked')
        expect(revoked.credential.revokedAt).toBe(NOW + 5_000)
        expect(revoked.credential.revokedBy).toBe('user-1')
        expect(revoked.credential.revokeReason).toBe('operator revoke')
        expect(revoked.credential.auditRequestId).toBe('req-2')
        expect(
            revoked.snapshots.every((snapshot) =>
                snapshot.credentials.every(
                    (entry) => entry.status === 'revoked'
                )
            )
        ).toBe(true)
        expect(
            fixture.repository.events.find(
                (event) => event.eventType === 'revoked'
            )
        ).toMatchObject({
            actor: 'user-1',
            reason: 'operator revoke',
            auditRequestId: 'req-2',
        })
        expect(fixture.synced.slice(-2).map((entry) => entry.nodeId)).toEqual([
            'node-a',
            'node-b',
        ])
    })

    it('fails typed when revoking an unknown credential', async () => {
        const fixture = makeFixture()
        await expect(
            fixture.service.revokeCredential({ credentialId: 'missing' })
        ).rejects.toBeInstanceOf(WorkloadCredentialLifecycleNotFoundError)
    })

    it('still throws typed sync error after persistence when revoke sync fails', async () => {
        const fixture = makeFixture({
            sync: (nodeId) => {
                if (nodeId === 'node-a') {
                    return Promise.reject(
                        new Error(
                            'node node-a (admin socket /run/a.sock): timeout'
                        )
                    )
                }
                return Promise.resolve()
            },
        })
        const repository = fixture.repository
        const repository2 = new InMemoryLifecycleRepository()
        // Issue first with healthy sync by constructing a separate fixture isn't
        // possible; issue will fail on node-a. Seed a credential directly.
        const seeded = makeFixture({ repository: repository2 })
        const issued = await seeded.service.issueForDeployment({
            ...issueInput,
            targetNodeIds: ['node-a'],
        })
        const failing = makeFixture({
            repository: repository2,
            sync: () =>
                Promise.reject(
                    new WorkloadCredentialSyncError({
                        reason: 'node node-a (admin socket /run/a.sock): timeout',
                    })
                ),
        })
        await expect(
            failing.service.revokeCredential({
                credentialId: issued.credential.credentialId,
                actor: 'user-1',
                reason: 'compromised',
            })
        ).rejects.toBeInstanceOf(WorkloadCredentialSyncError)
        expect(
            repository2.rows.find(
                (row) => row.credentialId === issued.credential.credentialId
            )?.status
        ).toBe('revoked')
        expect(
            repository2.syncs.some(
                (sync) =>
                    sync.credentialId === issued.credential.credentialId &&
                    sync.status === 'failed'
            )
        ).toBe(true)
        expect(
            repository2.events.some(
                (event) =>
                    event.credentialId === issued.credential.credentialId &&
                    event.eventType === 'sync_failed'
            )
        ).toBe(true)
        expect(repository.rows).toHaveLength(0)
    })
})
