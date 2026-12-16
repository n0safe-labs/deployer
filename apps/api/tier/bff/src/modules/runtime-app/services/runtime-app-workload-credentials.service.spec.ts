import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RuntimeAppWorkloadCredentialListQuery,
    RuntimeAppWorkloadCredentialRotateInput,
} from '@deployer/bff-contracts/modules/runtime-app/workload-credentials'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeAppWorkloadCredentialsRepository,
    type RotateBffWorkloadCredentialInput,
    type RuntimeAppWorkloadCredentialEventInput,
    type RuntimeAppWorkloadCredentialEventRecord,
    type RuntimeAppWorkloadCredentialNodeSyncInput,
    type RuntimeAppWorkloadCredentialNodeSyncRecord,
    type RuntimeAppWorkloadCredentialRecord,
    type RuntimeAppWorkloadCredentialsRepositoryShape,
    type RevokeBffWorkloadCredentialInput,
} from '../repositories/runtime-app-workload-credentials.repository'
import { RuntimeAppWorkloadCredentialSyncError } from '../runtime-app-workload-credentials.errors'

import {
    buildBffWorkloadToken,
    hashBffWorkloadToken,
} from './runtime-app-workload-credential-token'
import {
    RuntimeAppWorkloadCredentialNodeGateway,
    type RuntimeAppWorkloadCredentialNodeGatewayShape,
    type RuntimeAppWorkloadCredentialSnapshot,
} from './runtime-app-workload-credentials.gateway'
import { RuntimeAppWorkloadCredentialsService } from './runtime-app-workload-credentials.service'

const ORG = currentOrganizationId()
const OTHER_ORG = 'other-org'
const CREDENTIAL_ID = 'credential-1'
const ENVIRONMENT_ID = '00000000-0000-4000-8000-000000000003'
const NOW = 1_700_000_000_000

const record = (
    overrides: Partial<RuntimeAppWorkloadCredentialRecord> = {}
): RuntimeAppWorkloadCredentialRecord => ({
    credentialId: CREDENTIAL_ID,
    tokenHash: 'a'.repeat(64),
    organizationId: ORG,
    projectId: 'project-1',
    workloadId: 'service-1:production',
    serviceId: 'service-1',
    deploymentId: 'deployment-1',
    environment: 'production',
    environmentId: ENVIRONMENT_ID,
    nodeId: 'node-a',
    targetNodeIds: ['node-a', 'node-b'],
    scopes: ['identity', 'discovery'],
    status: 'active',
    generation: 1,
    issuedAt: NOW,
    expiresAt: NOW + 7 * 24 * 60 * 60 * 1_000,
    rotatedFrom: null,
    overlapExpiresAt: null,
    revokedAt: null,
    renewedAt: null,
    rotationReason: null,
    revokedBy: null,
    revokeReason: null,
    auditRequestId: null,
    ...overrides,
})

function makeWorld(options?: {
    rows?: readonly RuntimeAppWorkloadCredentialRecord[]
    syncError?: (nodeId: string) => RuntimeAppWorkloadCredentialSyncError | null
}) {
    const rows = new Map<string, RuntimeAppWorkloadCredentialRecord>()
    for (const row of options?.rows ?? [record()]) {
        rows.set(row.credentialId, row)
    }
    const events: RuntimeAppWorkloadCredentialEventRecord[] = []
    const syncs = new Map<string, RuntimeAppWorkloadCredentialNodeSyncRecord>()
    let eventSeq = 0
    let syncSeq = 0
    const recordEvent = vi.fn(
        (
            input: RuntimeAppWorkloadCredentialEventInput
        ): Effect.Effect<RuntimeAppWorkloadCredentialEventRecord> => {
            const event: RuntimeAppWorkloadCredentialEventRecord = {
                id: `event-${String(++eventSeq)}`,
                credentialId: input.credentialId,
                organizationId: input.organizationId,
                projectId: input.projectId ?? null,
                deploymentId: input.deploymentId ?? null,
                serviceId: input.serviceId ?? null,
                nodeId: input.nodeId ?? null,
                eventType: input.eventType,
                actor: input.actor ?? null,
                reason: input.reason ?? null,
                generation: input.generation,
                metadata: input.metadata ?? null,
                auditRequestId: input.auditRequestId ?? null,
                occurredAt: input.occurredAt,
            }
            events.push(event)
            return Effect.succeed(event)
        }
    )
    const repo: RuntimeAppWorkloadCredentialsRepositoryShape = {
        list: vi.fn(
            (
                organizationId: string,
                filter: RuntimeAppWorkloadCredentialListQuery
            ) =>
                Effect.succeed(
                    [...rows.values()]
                        .filter((row) => row.organizationId === organizationId)
                        .filter(
                            (row) =>
                                (filter.projectId === undefined ||
                                    row.projectId === filter.projectId) &&
                                (filter.deploymentId === undefined ||
                                    row.deploymentId === filter.deploymentId) &&
                                (filter.serviceId === undefined ||
                                    row.serviceId === filter.serviceId) &&
                                (filter.workloadId === undefined ||
                                    row.workloadId === filter.workloadId) &&
                                (filter.status === undefined ||
                                    row.status === filter.status)
                        )
                        .slice(0, filter.limit)
                )
        ),
        findForOrganization: vi.fn(
            (organizationId: string, credentialId: string) =>
                Effect.succeed(
                    rows.get(credentialId)?.organizationId === organizationId
                        ? (rows.get(credentialId) ?? null)
                        : null
                )
        ),
        listForWorkload: vi.fn((organizationId, workloadId) =>
            Effect.succeed(
                [...rows.values()].filter(
                    (row) =>
                        row.organizationId === organizationId &&
                        row.workloadId === workloadId
                )
            )
        ),
        listEvents: vi.fn((organizationId, credentialId) =>
            Effect.succeed(
                events.filter(
                    (event) =>
                        event.organizationId === organizationId &&
                        event.credentialId === credentialId
                )
            )
        ),
        listNodeSyncs: vi.fn((organizationId, credentialId) =>
            Effect.succeed(
                [...syncs.values()].filter(
                    (sync) =>
                        sync.organizationId === organizationId &&
                        sync.credentialId === credentialId
                )
            )
        ),
        rotate: vi.fn((input: RotateBffWorkloadCredentialInput) => {
            const source = rows.get(input.credentialId)
            if (source?.organizationId !== input.organizationId) {
                return Effect.succeed(null)
            }
            const workloadRows = [...rows.values()].filter(
                (row) =>
                    row.organizationId === input.organizationId &&
                    row.workloadId === source.workloadId
            )
            const overlapMs = Math.min(input.overlapMs, 72 * 60 * 60 * 1_000)
            for (const row of workloadRows) {
                if (row.status !== 'active') continue
                rows.set(row.credentialId, {
                    ...row,
                    status: 'retiring',
                    overlapExpiresAt: Math.min(
                        input.nowMs + overlapMs,
                        row.expiresAt
                    ),
                })
            }
            const newRow = record({
                ...source,
                credentialId: input.newCredentialId,
                tokenHash: input.tokenHash,
                organizationId: input.organizationId,
                nodeId: input.targetNodeIds[0] ?? source.nodeId,
                targetNodeIds: [...input.targetNodeIds],
                status: 'active',
                generation: input.generation,
                issuedAt: input.nowMs,
                expiresAt: input.nowMs + 7 * 24 * 60 * 60 * 1_000,
                rotatedFrom: source.credentialId,
                overlapExpiresAt: null,
                revokedAt: null,
                renewedAt: input.nowMs,
                rotationReason: input.reason,
                auditRequestId: input.requestId,
            })
            rows.set(newRow.credentialId, newRow)
            const event: RuntimeAppWorkloadCredentialEventRecord = {
                id: `event-${String(++eventSeq)}`,
                credentialId: newRow.credentialId,
                organizationId: input.organizationId,
                projectId: newRow.projectId,
                deploymentId: newRow.deploymentId,
                serviceId: newRow.serviceId,
                nodeId: null,
                eventType: 'rotated',
                actor: input.actorUserId,
                reason: input.reason,
                generation: input.generation,
                metadata: {
                    priorCredentialId: source.credentialId,
                    targetNodeIds: newRow.targetNodeIds,
                },
                auditRequestId: input.requestId,
                occurredAt: input.nowMs,
            }
            events.push(event)
            return Effect.succeed({
                credential: newRow,
                credentials: [...rows.values()].filter(
                    (row) =>
                        row.organizationId === input.organizationId &&
                        row.workloadId === source.workloadId
                ),
                priorCredentialId: source.credentialId,
            })
        }),
        revoke: vi.fn((input: RevokeBffWorkloadCredentialInput) => {
            const source = rows.get(input.credentialId)
            if (source?.organizationId !== input.organizationId) {
                return Effect.succeed(null)
            }
            let updated = source
            if (source.status !== 'revoked') {
                updated = {
                    ...source,
                    status: 'revoked',
                    revokedAt: input.nowMs,
                    revokedBy: input.actorUserId,
                    revokeReason: input.reason,
                    auditRequestId: input.requestId,
                }
                rows.set(updated.credentialId, updated)
                events.push({
                    id: `event-${String(++eventSeq)}`,
                    credentialId: updated.credentialId,
                    organizationId: updated.organizationId,
                    projectId: updated.projectId,
                    deploymentId: updated.deploymentId,
                    serviceId: updated.serviceId,
                    nodeId: null,
                    eventType: 'revoked',
                    actor: input.actorUserId,
                    reason: input.reason,
                    generation: updated.generation,
                    metadata: { targetNodeIds: updated.targetNodeIds },
                    auditRequestId: input.requestId,
                    occurredAt: input.nowMs,
                })
            }
            return Effect.succeed({
                credential: updated,
                credentials: [...rows.values()].filter(
                    (row) =>
                        row.organizationId === input.organizationId &&
                        row.workloadId === source.workloadId
                ),
            })
        }),
        recordNodeSync: vi.fn(
            (
                input: RuntimeAppWorkloadCredentialNodeSyncInput
            ): Effect.Effect<RuntimeAppWorkloadCredentialNodeSyncRecord> => {
                const key = `${input.credentialId}:${input.nodeId}`
                const existing = syncs.get(key)
                const record: RuntimeAppWorkloadCredentialNodeSyncRecord = {
                    id: existing?.id ?? `sync-${String(++syncSeq)}`,
                    credentialId: input.credentialId,
                    organizationId: input.organizationId,
                    nodeId: input.nodeId,
                    targetNodeId: input.targetNodeId,
                    status: input.status,
                    generation: input.generation,
                    syncedAt: input.syncedAt,
                    error: input.error,
                    attempt: (existing?.attempt ?? 0) + 1,
                    createdAt: existing?.createdAt ?? input.nowMs,
                    updatedAt: input.nowMs,
                }
                syncs.set(key, record)
                return Effect.succeed(record)
            }
        ),
        recordEvent,
    }
    const pushed: {
        nodeId: string
        snapshot: RuntimeAppWorkloadCredentialSnapshot
    }[] = []
    const gateway: RuntimeAppWorkloadCredentialNodeGatewayShape = {
        syncNode: vi.fn(
            (
                nodeId: string,
                snapshot: RuntimeAppWorkloadCredentialSnapshot
            ) => {
                pushed.push({ nodeId, snapshot })
                const error = options?.syncError?.(nodeId) ?? null
                return error === null ? Effect.void : Effect.fail(error)
            }
        ),
    }
    const audit = vi.fn()
    const service = new RuntimeAppWorkloadCredentialsService.live({
        now: () => NOW,
        newCredentialId: () => 'credential-2',
        recordPlatformAudit: audit,
    })
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | RuntimeAppWorkloadCredentialsRepository
            | RuntimeAppWorkloadCredentialNodeGateway
            | DatabasePort
            | PlatformSecret
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    RuntimeAppWorkloadCredentialsRepository,
                    repo as never
                ),
                Effect.provideService(
                    RuntimeAppWorkloadCredentialNodeGateway,
                    gateway as never
                ),
                Effect.provideService(DatabasePort, { db: {} } as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('test-platform-secret'),
                    accepted: () => Effect.succeed(['test-platform-secret']),
                })
            )
        )
    return { repo, rows, events, syncs, gateway, pushed, audit, service, run }
}

describe('RuntimeAppWorkloadCredentialsService list/inspect', () => {
    it('lists tenant-scoped redacted credentials with no token or full hash', async () => {
        const foreign = record({
            credentialId: 'credential-other',
            organizationId: OTHER_ORG,
            tokenHash: 'b'.repeat(64),
        })
        const { service, run, repo } = makeWorld({
            rows: [record(), foreign],
        })
        const listed = await run(
            service.list({
                status: 'active',
                projectId: 'project-1',
                limit: 100,
            })
        )
        expect(listed.credentials).toHaveLength(1)
        expect(listed.credentials[0]).toMatchObject({
            credentialId: CREDENTIAL_ID,
            tokenHashPrefix: 'a'.repeat(12),
            targetNodeIds: ['node-a', 'node-b'],
        })
        expect(listed.credentials[0]).not.toHaveProperty('tokenHash')
        expect(JSON.stringify(listed)).not.toContain('b'.repeat(64))
        expect(repo.list).toHaveBeenCalledWith(ORG, {
            status: 'active',
            projectId: 'project-1',
            limit: 100,
        })
    })

    it('inspects a credential with its events and node syncs, and denies cross-tenant ids', async () => {
        const foreign = record({
            credentialId: 'credential-other',
            organizationId: OTHER_ORG,
        })
        const { service, run } = makeWorld({ rows: [record(), foreign] })
        await expect(
            run(service.inspect('credential-other'))
        ).rejects.toMatchObject({
            _tag: 'RuntimeAppWorkloadCredentialNotFoundError',
            kind: 'not_found',
        })
        const inspected = await run(service.inspect(CREDENTIAL_ID))
        expect(inspected.credential.credentialId).toBe(CREDENTIAL_ID)
        expect(inspected.events).toEqual([])
        expect(inspected.nodeSyncs).toEqual([])
    })
})

describe('RuntimeAppWorkloadCredentialsService rotate', () => {
    const rotateInput: RuntimeAppWorkloadCredentialRotateInput = {
        reason: 'operator rotation',
        overlapSeconds: 3600,
        requestId: 'req-rotate-1',
    }

    it('rotates with generation+1, overlap, audit event, and per-node snapshot sync', async () => {
        const { service, run, rows, events, syncs, pushed, audit } = makeWorld()
        const result = await run(
            service.rotate('admin-1', CREDENTIAL_ID, rotateInput)
        )
        expect(result.credential).toMatchObject({
            credentialId: 'credential-2',
            generation: 2,
            status: 'active',
            rotatedFrom: CREDENTIAL_ID,
            rotationReason: 'operator rotation',
            auditRequestId: 'req-rotate-1',
            renewedAt: new Date(NOW).toISOString(),
            overlapExpiresAt: null,
        })
        expect(result.credential.tokenHashPrefix).toMatch(/^[0-9a-f]{12}$/)
        expect(result.credential.tokenHashPrefix).not.toBe('a'.repeat(12))
        expect(JSON.stringify(result)).not.toHaveProperty('token')
        expect(result.nodeSyncs).toHaveLength(2)
        expect(result.nodeSyncs.map((sync) => sync.status)).toEqual([
            'synced',
            'synced',
        ])
        const prior = rows.get(CREDENTIAL_ID)
        expect(prior?.status).toBe('retiring')
        expect(prior?.overlapExpiresAt).toBe(NOW + 3_600_000)
        expect(pushed.map((entry) => entry.nodeId)).toEqual([
            'node-a',
            'node-b',
        ])
        expect(
            pushed.map((entry) =>
                entry.snapshot.credentials.map(
                    (credential) => credential.nodeId
                )
            )
        ).toEqual([
            ['node-a', 'node-a'],
            ['node-b', 'node-b'],
        ])
        expect(
            events.find((event) => event.eventType === 'rotated')
        ).toMatchObject({
            credentialId: 'credential-2',
            actor: 'admin-1',
            reason: 'operator rotation',
            auditRequestId: 'req-rotate-1',
            generation: 2,
        })
        expect(
            events.filter((event) => event.eventType === 'synced')
        ).toHaveLength(2)
        expect(syncs.size).toBe(2)
        expect(audit).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'runtimeAppWorkloadCredential.rotate',
                credentialId: 'credential-2',
                actorUserId: 'admin-1',
                requestId: 'req-rotate-1',
                nodeIds: ['node-a', 'node-b'],
            })
        )
    })

    it('denies cross-tenant rotate and revoked/incomplete credentials typed', async () => {
        const foreign = record({
            credentialId: 'credential-other',
            organizationId: OTHER_ORG,
        })
        const revoked = record({
            credentialId: 'credential-revoked',
            status: 'revoked',
            revokedAt: NOW - 1,
        })
        const incomplete = record({
            credentialId: 'credential-incomplete',
            environmentId: null,
        })
        const world = makeWorld({
            rows: [record(), foreign, revoked, incomplete],
        })
        await expect(
            world.run(
                world.service.rotate('admin-1', 'credential-other', rotateInput)
            )
        ).rejects.toMatchObject({
            _tag: 'RuntimeAppWorkloadCredentialNotFoundError',
            kind: 'not_found',
        })
        await expect(
            world.run(
                world.service.rotate(
                    'admin-1',
                    'credential-revoked',
                    rotateInput
                )
            )
        ).rejects.toMatchObject({
            _tag: 'RuntimeAppWorkloadCredentialInvalidError',
            kind: 'validation',
        })
        await expect(
            world.run(
                world.service.rotate(
                    'admin-1',
                    'credential-incomplete',
                    rotateInput
                )
            )
        ).rejects.toMatchObject({
            _tag: 'RuntimeAppWorkloadCredentialUnavailableError',
            kind: 'dependency_missing',
        })
        expect(world.repo.rotate).not.toHaveBeenCalled()
        expect(world.pushed).toHaveLength(0)
    })

    it('persists sync_failed row/event and fails typed naming node and socket', async () => {
        const failure = new RuntimeAppWorkloadCredentialSyncError({
            nodeId: 'node-b',
            adminSocket: '/run/b.sock',
            reason: 'connection refused',
        })
        const world = makeWorld({
            syncError: (nodeId) => (nodeId === 'node-b' ? failure : null),
        })
        await expect(
            world.run(
                world.service.rotate('admin-1', CREDENTIAL_ID, rotateInput)
            )
        ).rejects.toMatchObject({
            _tag: 'RuntimeAppWorkloadCredentialSyncError',
            nodeId: 'node-b',
            adminSocket: '/run/b.sock',
        })
        expect(world.rows.get('credential-2')?.status).toBe('active')
        const syncViews = [...world.syncs.values()].map((sync) => ({
            nodeId: sync.nodeId,
            status: sync.status,
            error: sync.error,
        }))
        expect(syncViews[0]).toEqual({
            nodeId: 'node-a',
            status: 'synced',
            error: null,
        })
        expect(syncViews[1]).toMatchObject({
            nodeId: 'node-b',
            status: 'failed',
        })
        expect(syncViews[1]?.error).toContain('/run/b.sock')
        expect(
            world.events.some(
                (event) =>
                    event.eventType === 'sync_failed' &&
                    event.nodeId === 'node-b' &&
                    event.actor === 'admin-1' &&
                    event.auditRequestId === 'req-rotate-1'
            )
        ).toBe(true)
    })
})

describe('RuntimeAppWorkloadCredentialsService revoke', () => {
    const revokeInput = {
        reason: 'operator revoked leaked token',
        requestId: 'req-revoke-1',
    }

    it('revokes with audit fields, event, snapshot push to every node and optional audit hook', async () => {
        const { service, run, rows, events, pushed, audit } = makeWorld()
        const result = await run(
            service.revoke('admin-1', CREDENTIAL_ID, revokeInput)
        )
        expect(result.credential).toMatchObject({
            credentialId: CREDENTIAL_ID,
            status: 'revoked',
            revokedBy: 'admin-1',
            revokeReason: revokeInput.reason,
            auditRequestId: 'req-revoke-1',
            revokedAt: new Date(NOW).toISOString(),
        })
        expect(rows.get(CREDENTIAL_ID)?.status).toBe('revoked')
        expect(pushed.map((entry) => entry.nodeId)).toEqual([
            'node-a',
            'node-b',
        ])
        expect(
            pushed.every((entry) =>
                entry.snapshot.credentials.every(
                    (credential) => credential.status === 'revoked'
                )
            )
        ).toBe(true)
        expect(
            events.find((event) => event.eventType === 'revoked')
        ).toMatchObject({
            credentialId: CREDENTIAL_ID,
            actor: 'admin-1',
            reason: revokeInput.reason,
            auditRequestId: 'req-revoke-1',
        })
        expect(audit).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'runtimeAppWorkloadCredential.revoke',
                credentialId: CREDENTIAL_ID,
                actorUserId: 'admin-1',
                requestId: 'req-revoke-1',
            })
        )
        expect(result.nodeSyncs.every((sync) => sync.status === 'synced')).toBe(
            true
        )
    })

    it('denies cross-tenant revoke, records sync_failed on sync failure and throws typed', async () => {
        const foreign = record({
            credentialId: 'credential-other',
            organizationId: OTHER_ORG,
        })
        const denied = makeWorld({ rows: [record(), foreign] })
        await expect(
            denied.run(
                denied.service.revoke(
                    'admin-1',
                    'credential-other',
                    revokeInput
                )
            )
        ).rejects.toMatchObject({
            _tag: 'RuntimeAppWorkloadCredentialNotFoundError',
            kind: 'not_found',
        })
        expect(denied.repo.revoke).not.toHaveBeenCalled()
        expect(denied.pushed).toHaveLength(0)

        const failing = makeWorld({
            syncError: (nodeId) =>
                nodeId === 'node-a'
                    ? new RuntimeAppWorkloadCredentialSyncError({
                          nodeId: 'node-a',
                          adminSocket: '/run/a.sock',
                          reason: 'timeout',
                      })
                    : null,
        })
        await expect(
            failing.run(
                failing.service.revoke('admin-1', CREDENTIAL_ID, revokeInput)
            )
        ).rejects.toMatchObject({
            _tag: 'RuntimeAppWorkloadCredentialSyncError',
            nodeId: 'node-a',
            adminSocket: '/run/a.sock',
        })
        expect(failing.rows.get(CREDENTIAL_ID)?.status).toBe('revoked')
        expect(
            failing.events.some(
                (event) =>
                    event.eventType === 'sync_failed' &&
                    event.nodeId === 'node-a'
            )
        ).toBe(true)
        expect(
            [...failing.syncs.values()].find((sync) => sync.nodeId === 'node-a')
                ?.status
        ).toBe('failed')
    })
})

describe('BFF workload token minting', () => {
    it('mints the frozen claims shape with sorted multi-node nodes and environmentId', () => {
        const minted = buildBffWorkloadToken(
            'test-platform-secret',
            {
                credentialId: 'credential-2',
                generation: 2,
                organizationId: ORG,
                projectId: 'project-1',
                environment: 'production',
                environmentId: ENVIRONMENT_ID,
                serviceId: 'service-1',
                workloadId: 'service-1:production',
                deploymentId: 'deployment-1',
                targetNodeIds: ['node-b', 'node-a'],
                scopes: ['identity'],
            },
            1_700_000_000
        )
        const payload = JSON.parse(
            Buffer.from(minted.token.split('.')[1] ?? '', 'base64url').toString(
                'utf8'
            )
        ) as Record<string, unknown>
        expect(payload).toMatchObject({
            aud: 'deployer-runtime',
            v: 1,
            jti: 'credential-2',
            gen: 2,
            org: ORG,
            project: 'project-1',
            environment: 'production',
            environmentId: ENVIRONMENT_ID,
            service: 'service-1',
            sub: 'service-1',
            workload: 'service-1:production',
            deployment: 'deployment-1',
            node: 'node-a',
            nodes: ['node-a', 'node-b'],
            scopes: ['identity'],
            iat: 1_700_000_000,
            exp: 1_700_604_800,
        })
        expect(hashBffWorkloadToken(minted.token)).toMatch(/^[0-9a-f]{64}$/)
        expect(() =>
            buildBffWorkloadToken('secret', {
                credentialId: 'credential-2',
                generation: 2,
                organizationId: ORG,
                projectId: 'project-1',
                environment: 'production',
                environmentId: 'not-a-uuid',
                serviceId: 'service-1',
                workloadId: 'service-1:production',
                deploymentId: 'deployment-1',
                targetNodeIds: ['node-a'],
                scopes: ['identity'],
            })
        ).toThrow(/UUID/u)
    })
})
