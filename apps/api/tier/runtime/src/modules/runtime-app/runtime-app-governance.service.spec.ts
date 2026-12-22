import { createHash } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RuntimeGovernanceAuditRetentionPolicy,
    RuntimeGovernanceQuotaPolicy,
} from '@deployer/runtime-contracts'

import {
    NodeAgentGovernancePort,
    NodeAgentGovernanceUnavailableError,
} from './runtime-app-governance.node-gateway'
import {
    RuntimeAppGovernanceRepository,
    type RuntimeAppGovernanceRepositoryShape,
    type RuntimeGovernanceCheckpointMirrorInput,
    type RuntimeGovernanceExportInsertInput,
    type RuntimeGovernanceNewQuotaPolicy,
    type RuntimeGovernanceQuotaPolicyCandidates,
    type RuntimeGovernanceRetentionPolicyValues,
} from './runtime-app-governance.repository'
import {
    RUNTIME_GOVERNANCE_QUOTA_DEFAULTS,
    RuntimeAppGovernanceService,
} from './runtime-app-governance.service'

const ORG = '00000000-0000-4000-8000-000000000001'
const OTHER_ORG = '00000000-0000-4000-8000-000000000009'
const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const POLICY_ID = '22222222-2222-4222-8222-222222222222'
const RETENTION_ID = '33333333-3333-4333-8333-333333333333'
const EXPORT_ID = '44444444-4444-4444-8444-444444444444'
const NOW_ISO = '2026-12-16T00:00:00.000Z'

const limits = {
    requestWindowMs: 30_000,
    requestMax: 10,
    mutationWindowMs: 30_000,
    mutationMax: 5,
    maxConcurrency: 2,
    maxStreams: 1,
    leaseRetryAfterMs: 500,
}

const quotaRecord = (
    overrides: Partial<RuntimeGovernanceQuotaPolicy> = {}
): RuntimeGovernanceQuotaPolicy => ({
    id: POLICY_ID,
    organizationId: ORG,
    scopeKind: 'organization',
    scopeRef: ORG,
    projectId: null,
    environmentId: null,
    serviceId: null,
    workloadId: null,
    limits,
    enabled: true,
    revision: 1,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
})

const retentionRecord = (
    overrides: Partial<RuntimeGovernanceAuditRetentionPolicy> = {}
): RuntimeGovernanceAuditRetentionPolicy => ({
    id: RETENTION_ID,
    organizationId: ORG,
    nodeId: null,
    maxAgeMs: 86_400_000,
    maxEvents: null,
    maxBytes: null,
    enabled: true,
    revision: 1,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
})

function makeRepository(
    seed: {
        readonly quotas?: readonly RuntimeGovernanceQuotaPolicy[]
        readonly retention?: readonly RuntimeGovernanceAuditRetentionPolicy[]
        readonly projects?: Readonly<Record<string, string>>
        readonly services?: Readonly<Record<string, string>>
        readonly environments?: Readonly<Record<string, string>>
        readonly failQuotaList?: boolean
    } = {}
) {
    const quotas = [...(seed.quotas ?? [])]
    const retention = [...(seed.retention ?? [])]
    const checkpoints = new Map<
        string,
        RuntimeGovernanceCheckpointMirrorInput & { id: string }
    >()
    const exports: RuntimeGovernanceExportInsertInput[] = []
    const sourceWrite = 'single'

    const repository: RuntimeAppGovernanceRepositoryShape = {
        listQuotaPolicies: vi.fn((organizationId, filter) => {
            if (seed.failQuotaList === true) {
                return Promise.reject(new Error('database down'))
            }
            return Promise.resolve(
                quotas.filter(
                    (policy) =>
                        policy.organizationId === organizationId &&
                        (filter.scopeKind === undefined ||
                            policy.scopeKind === filter.scopeKind) &&
                        (filter.enabled === undefined ||
                            policy.enabled === filter.enabled)
                )
            )
        }),
        getQuotaPolicy: vi.fn((organizationId, id) =>
            Promise.resolve(
                quotas.find(
                    (policy) =>
                        policy.organizationId === organizationId &&
                        policy.id === id
                ) ?? null
            )
        ),
        findActiveQuotaPolicyByScope: vi.fn(
            (organizationId, scopeKind, scopeRef) =>
                Promise.resolve(
                    quotas.find(
                        (policy) =>
                            policy.organizationId === organizationId &&
                            policy.scopeKind === scopeKind &&
                            policy.scopeRef === scopeRef &&
                            policy.enabled
                    ) ?? null
                )
        ),
        quotaPolicyCandidates: vi.fn(
            (input: RuntimeGovernanceQuotaPolicyCandidates) =>
                Promise.resolve(
                    quotas.filter(
                        (policy) =>
                            policy.organizationId === input.organizationId &&
                            policy.enabled &&
                            ((policy.scopeKind === 'organization' &&
                                policy.scopeRef === input.organizationId) ||
                                (policy.scopeKind === 'project' &&
                                    policy.projectId === input.projectId) ||
                                (policy.scopeKind === 'environment' &&
                                    policy.environmentId ===
                                        input.environmentId) ||
                                (policy.scopeKind === 'service' &&
                                    policy.serviceId === input.serviceId) ||
                                (policy.scopeKind === 'workload' &&
                                    policy.workloadId === input.workloadId))
                    )
                )
        ),
        insertQuotaPolicy: vi.fn(
            (input: RuntimeGovernanceNewQuotaPolicy) => {
                const created = quotaRecord({
                    id: POLICY_ID,
                    ...input,
                    revision: 1,
                })
                quotas.push(created)
                return Promise.resolve(created)
            }
        ),
        updateQuotaPolicy: vi.fn(
            (organizationId, id, patch, expectedRevision) => {
                const index = quotas.findIndex(
                    (policy) =>
                        policy.organizationId === organizationId &&
                        policy.id === id
                )
                const current = quotas[index]
                if (
                    current === undefined ||
                    current.revision !== expectedRevision
                )
                    return Promise.resolve(null)
                const updated: RuntimeGovernanceQuotaPolicy = {
                    ...current,
                    ...(patch.limits === undefined
                        ? {}
                        : { limits: patch.limits }),
                    ...(patch.enabled === undefined
                        ? {}
                        : { enabled: patch.enabled }),
                    updatedBy: patch.updatedBy,
                    revision: current.revision + 1,
                    updatedAt: NOW_ISO,
                }
                quotas[index] = updated
                return Promise.resolve(updated)
            }
        ),
        deleteQuotaPolicy: vi.fn(
            (organizationId, id, expectedRevision) => {
                const index = quotas.findIndex(
                    (policy) =>
                        policy.organizationId === organizationId &&
                        policy.id === id &&
                        policy.revision === expectedRevision
                )
                if (index === -1) return Promise.resolve(false)
                quotas.splice(index, 1)
                return Promise.resolve(true)
            }
        ),
        findProjectOrganization: vi.fn((projectId) =>
            Promise.resolve(seed.projects?.[projectId] ?? null)
        ),
        findServiceOrganization: vi.fn((serviceId) =>
            Promise.resolve(seed.services?.[serviceId] ?? null)
        ),
        findEnvironmentOrganization: vi.fn((environmentId) =>
            Promise.resolve(seed.environments?.[environmentId] ?? null)
        ),
        findWorkloadOrganization: vi.fn((workloadId) => {
            const serviceId = workloadId.split(':')[0] ?? ''
            return Promise.resolve(seed.services?.[serviceId] ?? null)
        }),
        listAuditCheckpoints: vi.fn((organizationId, nodeId) =>
            Promise.resolve(
                [...checkpoints.values()]
                    .filter(
                        (entry) =>
                            entry.organizationId === organizationId &&
                            (nodeId === undefined || entry.nodeId === nodeId)
                    )
                    .map((entry) => ({
                        checkpointId: entry.checkpointId,
                        headSeq: entry.headSeq,
                        headHash: entry.headHash,
                        digest: entry.digest,
                        createdAt: entry.createdAt.toISOString(),
                        mirroredAt: entry.mirroredAt.toISOString(),
                        actor: entry.actor ?? null,
                    }))
            )
        ),
        upsertAuditCheckpoint: vi.fn(
            (input: RuntimeGovernanceCheckpointMirrorInput) => {
                const key = `${input.organizationId}:${input.nodeId}:${String(input.checkpointId)}`
                const existing = checkpoints.get(key)
                const stored = {
                    ...input,
                    id: existing?.id ?? '66666666-6666-4666-8666-666666666666',
                    actor:
                        input.actor === undefined
                            ? existing?.actor
                            : input.actor,
                }
                checkpoints.set(key, stored)
                return Promise.resolve({
                    checkpointId: stored.checkpointId,
                    headSeq: stored.headSeq,
                    headHash: stored.headHash,
                    digest: stored.digest,
                    createdAt: stored.createdAt.toISOString(),
                    mirroredAt: stored.mirroredAt.toISOString(),
                    actor: stored.actor ?? null,
                })
            }
        ),
        insertAuditExport: vi.fn(
            (input: RuntimeGovernanceExportInsertInput) => {
                exports.push(input)
                return Promise.resolve({
                    id: EXPORT_ID,
                    createdAt: input.createdAt.toISOString(),
                })
            }
        ),
        getRetentionPolicy: vi.fn((organizationId, nodeId) =>
            Promise.resolve(
                retention.find(
                    (policy) =>
                        policy.organizationId === organizationId &&
                        policy.nodeId === nodeId
                ) ?? null
            )
        ),
        findEffectiveRetentionPolicy: vi.fn((organizationId, nodeId) => {
            const candidates = retention.filter(
                (policy) =>
                    policy.organizationId === organizationId &&
                    policy.enabled &&
                    (nodeId === undefined
                        ? policy.nodeId === null
                        : policy.nodeId === null || policy.nodeId === nodeId)
            )
            return Promise.resolve(
                candidates.find((policy) => policy.nodeId === nodeId) ??
                    candidates.find((policy) => policy.nodeId === null) ??
                    null
            )
        }),
        insertRetentionPolicy: vi.fn(
            (input: RuntimeGovernanceRetentionPolicyValues) => {
                const created = retentionRecord({
                    id: RETENTION_ID,
                    organizationId: input.organizationId,
                    nodeId: input.nodeId,
                    maxAgeMs: input.maxAgeMs,
                    maxEvents: input.maxEvents,
                    maxBytes: input.maxBytes,
                    enabled: input.enabled,
                    revision: 1,
                    createdBy: input.userId,
                    updatedBy: input.userId,
                })
                retention.push(created)
                return Promise.resolve(created)
            }
        ),
        updateRetentionPolicy: vi.fn((input) => {
            const index = retention.findIndex(
                (policy) =>
                    policy.id === input.id &&
                    policy.organizationId === input.organizationId
            )
            const current = retention[index]
            if (
                current === undefined ||
                current.revision !== input.expectedRevision
            )
                return Promise.resolve(null)
            const updated: RuntimeGovernanceAuditRetentionPolicy = {
                ...current,
                nodeId: input.nodeId,
                maxAgeMs: input.maxAgeMs,
                maxEvents: input.maxEvents,
                maxBytes: input.maxBytes,
                enabled: input.enabled,
                revision: current.revision + 1,
                updatedBy: input.userId,
                updatedAt: NOW_ISO,
            }
            retention[index] = updated
            return Promise.resolve(updated)
        }),
    }
    return { repository, quotas, retention, checkpoints, exports, sourceWrite }
}

function fakePort(
    overrides: Partial<NodeAgentGovernancePort['Service']> = {}
): NodeAgentGovernancePort['Service'] {
    const nodeId = 'node-a'
    const checkpoint = {
        id: 3,
        headSeq: 10,
        headHash: 'a'.repeat(64),
        digest: 'b'.repeat(64),
        createdAt: 1_700_000_000_000,
    }
    const jsonl = JSON.stringify({ seq: 1 })
    const contentHash = createHash('sha256').update(jsonl, 'utf8').digest('hex')
    return {
        nodes: vi.fn(() => Effect.succeed([] as readonly string[])),
        verify: vi.fn(() =>
            Effect.succeed({
                nodeId,
                ok: true,
                checked: 10,
                headSeq: 10,
                headHash: 'a'.repeat(64),
                firstBroken: null,
            })
        ),
        createCheckpoint: vi.fn(() => Effect.succeed({ nodeId, checkpoint })),
        listCheckpoints: vi.fn(() =>
            Effect.succeed({ nodeId, checkpoints: [checkpoint] })
        ),
        exportJsonl: vi.fn(() =>
            Effect.succeed({
                nodeId,
                jsonl,
                contentHash,
                eventCount: 1,
                firstSeq: 1,
                lastSeq: 1,
            })
        ),
        retentionStats: vi.fn(() =>
            Effect.succeed({
                nodeId,
                eventCount: 10,
                bytes: 1_234,
                oldestSeq: 1,
                newestSeq: 10,
                oldestOccurredAt: 1_700_000_000_000,
                newestOccurredAt: 1_700_000_001_000,
                checkpointCount: 2,
                prunedCount: 0,
            })
        ),
        applyRetention: vi.fn(() =>
            Effect.succeed({
                nodeId,
                ok: true,
                pruned: 5,
                prunedThroughSeq: 5,
                retained: 5,
                reason: null,
            })
        ),
        ...overrides,
    }
}

function runWith(
    repository: RuntimeAppGovernanceRepositoryShape,
    port: NodeAgentGovernancePort['Service'] = fakePort()
) {
    const service = new RuntimeAppGovernanceService.live()
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    RuntimeAppGovernanceRepository,
                    repository as never
                ),
                Effect.provideService(NodeAgentGovernancePort, port as never)
            ) as Effect.Effect<A, E>
        )
    return { service, run }
}

describe('RuntimeAppGovernanceService quota policies', () => {
    it('lists, gets, creates, updates and deletes with optimistic revisions', async () => {
        const { repository, quotas } = makeRepository({
            projects: { [PROJECT_ID]: ORG },
        })
        const { service, run } = runWith(repository)

        await expect(service.quotaList(ORG, {}).pipe(run)).resolves.toEqual({
            policies: [],
        })
        const created = await run(
            service.quotaCreate(ORG, 'user-1', {
                scopeKind: 'project',
                projectId: PROJECT_ID,
                environmentId: null,
                serviceId: null,
                workloadId: null,
                limits,
                enabled: true,
            })
        )
        expect(created).toMatchObject({
            scopeKind: 'project',
            scopeRef: PROJECT_ID,
            projectId: PROJECT_ID,
            revision: 1,
            createdBy: 'user-1',
        })
        expect(quotas).toHaveLength(1)
        await expect(
            run(service.quotaGet(ORG, POLICY_ID))
        ).resolves.toMatchObject({ id: POLICY_ID })

        const updated = await run(
            service.quotaUpdate(ORG, 'user-2', POLICY_ID, {
                limits: { ...limits, requestMax: 20 },
                revision: 1,
            })
        )
        expect(updated).toMatchObject({
            revision: 2,
            updatedBy: 'user-2',
            limits: { requestMax: 20 },
        })
        const stale = await run(
            service
                .quotaUpdate(ORG, 'user-2', POLICY_ID, {
                    enabled: false,
                    revision: 1,
                })
                .pipe(Effect.flip)
        )
        expect(stale).toMatchObject({
            _tag: 'RuntimeAppGovernanceConflictError',
        })
        await expect(
            run(service.quotaDelete(ORG, POLICY_ID, 2))
        ).resolves.toEqual({ deleted: true })
        await expect(
            run(service.quotaGet(ORG, POLICY_ID).pipe(Effect.flip))
        ).resolves.toMatchObject({ _tag: 'RuntimeAppGovernanceNotFoundError' })
    })

    it('refuses a project from another tenant and a duplicate active scope', async () => {
        const { repository } = makeRepository({
            projects: { [PROJECT_ID]: OTHER_ORG },
            quotas: [quotaRecord()],
        })
        const { service, run } = runWith(repository)

        const foreign = await run(
            service
                .quotaCreate(ORG, 'user-1', {
                    scopeKind: 'project',
                    projectId: PROJECT_ID,
                    environmentId: null,
                    serviceId: null,
                    workloadId: null,
                    limits,
                    enabled: true,
                })
                .pipe(Effect.flip)
        )
        expect(foreign).toMatchObject({
            _tag: 'RuntimeAppGovernanceInvalidError',
        })

        const duplicate = await run(
            service
                .quotaCreate(ORG, 'user-1', {
                    scopeKind: 'organization',
                    projectId: null,
                    environmentId: null,
                    serviceId: null,
                    workloadId: null,
                    limits,
                    enabled: true,
                })
                .pipe(Effect.flip)
        )
        expect(duplicate).toMatchObject({
            _tag: 'RuntimeAppGovernanceConflictError',
        })

        // Cross-tenant reads treat the foreign id as not found.
        const crossTenant = await run(
            service.quotaGet(OTHER_ORG, POLICY_ID).pipe(Effect.flip)
        )
        expect(crossTenant).toMatchObject({
            _tag: 'RuntimeAppGovernanceNotFoundError',
        })
    })

    it('resolves the nearest enabled scope with workload > service > environment > project > organization', async () => {
        const orgPolicy = quotaRecord({
            id: '70000000-0000-4000-8000-000000000001',
            scopeKind: 'organization',
            scopeRef: ORG,
            limits: { ...limits, requestMax: 1 },
        })
        const projectPolicy = quotaRecord({
            id: '70000000-0000-4000-8000-000000000002',
            scopeKind: 'project',
            projectId: PROJECT_ID,
            scopeRef: PROJECT_ID,
            limits: { ...limits, requestMax: 2 },
        })
        const servicePolicy = quotaRecord({
            id: '70000000-0000-4000-8000-000000000003',
            scopeKind: 'service',
            serviceId: 'svc-api',
            scopeRef: 'svc-api',
            limits: { ...limits, requestMax: 3 },
            enabled: false,
        })
        const workloadPolicy = quotaRecord({
            id: '70000000-0000-4000-8000-000000000004',
            scopeKind: 'workload',
            workloadId: 'svc-api:production',
            scopeRef: 'svc-api:production',
            limits: { ...limits, requestMax: 4 },
        })
        const { repository } = makeRepository({
            quotas: [orgPolicy, projectPolicy, servicePolicy, workloadPolicy],
        })
        const { service, run } = runWith(repository)

        await expect(
            run(
                service.quotaEffective(ORG, {
                    projectId: PROJECT_ID,
                    environmentId: 'env-1',
                    serviceId: 'svc-api',
                    workloadId: 'svc-api:production',
                })
            )
        ).resolves.toMatchObject({
            source: 'policy',
            policyId: workloadPolicy.id,
            scopeKind: 'workload',
            revision: 1,
            config: { requestMax: 4 },
        })
        // A disabled more-specific policy is skipped; next enabled scope wins.
        await expect(
            run(
                service.quotaEffective(ORG, {
                    projectId: PROJECT_ID,
                    serviceId: 'svc-api',
                })
            )
        ).resolves.toMatchObject({
            policyId: projectPolicy.id,
            config: { requestMax: 2 },
        })
        await expect(
            run(service.quotaEffective(ORG, {}))
        ).resolves.toMatchObject({
            policyId: orgPolicy.id,
            config: { requestMax: 1 },
        })
        await expect(
            run(service.quotaEffective(ORG, { projectId: 'missing-project' }))
        ).resolves.toMatchObject({
            source: 'policy',
            policyId: orgPolicy.id,
        })
        const { repository: emptyRepo } = makeRepository()
        const empty = runWith(emptyRepo)
        await expect(
            empty.run(empty.service.quotaEffective(ORG, {}))
        ).resolves.toEqual({
            config: RUNTIME_GOVERNANCE_QUOTA_DEFAULTS,
            source: 'default',
            policyId: null,
            scopeKind: null,
            scopeRef: null,
            revision: null,
        })
    })

    it('maps repository failures to a typed 503 dependency error', async () => {
        const { repository } = makeRepository({ failQuotaList: true })
        const { service, run } = runWith(repository)
        const error = await run(service.quotaList(ORG, {}).pipe(Effect.flip))
        expect(error).toMatchObject({
            code: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
            data: {
                dependency: 'platform database',
                reason: 'store_unavailable',
            },
        })
    })
})

describe('RuntimeAppGovernanceService audit + retention proxy', () => {
    it('verifies through the node port and mirrors checkpoints on create/list', async () => {
        const { repository, checkpoints } = makeRepository()
        const port = fakePort()
        const { service, run } = runWith(repository, port)

        await expect(
            run(service.auditVerify(ORG, 'node-a'))
        ).resolves.toMatchObject({
            nodeId: 'node-a',
            ok: true,
            headSeq: 10,
            firstBroken: null,
        })

        const created = await run(
            service.auditCheckpointCreate(ORG, 'user-1', 'node-a')
        )
        expect(created).toMatchObject({
            nodeId: 'node-a',
            checkpoint: {
                checkpointId: 3,
                headSeq: 10,
                headHash: 'a'.repeat(64),
                digest: 'b'.repeat(64),
                actor: 'user-1',
                createdAt: '2023-11-14T22:13:20.000Z',
            },
        })
        expect(checkpoints.size).toBe(1)

        const listed = await run(service.auditCheckpointsList(ORG, 'node-a'))
        expect(listed.checkpoints).toHaveLength(1)
        expect(repository.upsertAuditCheckpoint).toHaveBeenCalledTimes(2)
        expect(checkpoints.values().next().value).toMatchObject({
            organizationId: ORG,
            nodeId: 'node-a',
            checkpointId: 3,
        })
    })

    it('exports ordered JSONL, validates the content hash and persists metadata only', async () => {
        const { repository, exports } = makeRepository()
        const port = fakePort()
        const { service, run } = runWith(repository, port)

        const exported = await run(service.auditExport(ORG, 'user-1', 'node-a'))
        expect(exported).toMatchObject({
            exportId: EXPORT_ID,
            nodeId: 'node-a',
            eventCount: 1,
            firstSeq: 1,
            lastSeq: 1,
        })
        expect(exports).toHaveLength(1)
        expect(exports[0]).toMatchObject({
            organizationId: ORG,
            nodeId: 'node-a',
            actor: 'user-1',
            eventCount: 1,
            contentHash: exported.contentHash,
        })
        expect(exports[0]).not.toHaveProperty('jsonl')
        expect(JSON.stringify(exports[0])).not.toContain('"jsonl"')

        const tamperedPort = fakePort({
            exportJsonl: vi.fn(() =>
                Effect.succeed({
                    nodeId: 'node-a',
                    jsonl: JSON.stringify({ seq: 1 }),
                    contentHash: 'f'.repeat(64),
                    eventCount: 1,
                    firstSeq: 1,
                    lastSeq: 1,
                })
            ),
        })
        const tampered = runWith(makeRepository().repository, tamperedPort)
        const mismatch = await tampered.run(
            tampered.service
                .auditExport(ORG, 'user-1', 'node-a')
                .pipe(Effect.flip)
        )
        expect(mismatch).toMatchObject({
            code: 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
            data: { reason: 'export_hash_mismatch' },
        })
    })

    it('returns a typed 503 naming the node-agent admin socket and manual path when unavailable', async () => {
        const { repository } = makeRepository()
        const failingPort = fakePort({
            verify: vi.fn(() =>
                Effect.fail(
                    new NodeAgentGovernanceUnavailableError(
                        'admin_socket_missing'
                    )
                )
            ),
        })
        const { service, run } = runWith(repository, failingPort)
        const error = await run(service.auditVerify(ORG).pipe(Effect.flip))
        expect(error).toMatchObject({
            code: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
            data: {
                dependency: 'node-admin-transport',
                reason: expect.stringContaining('admin_socket_missing'),
            },
        })
        expect(
            (error as { readonly data: { readonly manualPath: string } }).data
                .manualPath
        ).toContain('NODE_AGENT_ADMIN_SOCKET')
    })

    it('sets and versions retention policies and maps node retention stats', async () => {
        const { repository, retention } = makeRepository()
        const port = fakePort()
        const { service, run } = runWith(repository, port)

        await expect(run(service.retentionPolicyGet(ORG))).resolves.toEqual({
            policy: null,
        })
        const created = await run(
            service.retentionPolicySet(ORG, 'user-1', {
                maxAgeMs: 86_400_000,
                enabled: true,
            })
        )
        expect(created).toMatchObject({
            organizationId: ORG,
            nodeId: null,
            maxAgeMs: 86_400_000,
            revision: 1,
        })
        const stale = await run(
            service
                .retentionPolicySet(ORG, 'user-2', {
                    maxEvents: 100,
                    enabled: true,
                    revision: 9,
                })
                .pipe(Effect.flip)
        )
        expect(stale).toMatchObject({
            _tag: 'RuntimeAppGovernanceConflictError',
        })
        const updated = await run(
            service.retentionPolicySet(ORG, 'user-2', {
                maxEvents: 100,
                enabled: true,
                revision: 1,
            })
        )
        expect(updated).toMatchObject({
            revision: 2,
            maxEvents: 100,
            maxAgeMs: null,
            updatedBy: 'user-2',
        })
        expect(retention).toHaveLength(1)
        await expect(
            run(service.retentionPolicyGet(ORG))
        ).resolves.toMatchObject({
            policy: { revision: 2, maxEvents: 100 },
        })

        await expect(
            run(service.retentionStats(ORG, 'node-a'))
        ).resolves.toMatchObject({
            nodeId: 'node-a',
            eventCount: 10,
            bytes: 1_234,
            checkpointCount: 2,
            oldestOccurredAt: '2023-11-14T22:13:20.000Z',
            newestOccurredAt: '2023-11-14T22:13:21.000Z',
        })
    })

    it('applies retention through the node port and surfaces missing policy or chain refusal as typed 412', async () => {
        const { repository } = makeRepository()
        const port = fakePort()
        const { service, run } = runWith(repository, port)

        const missing = await run(
            service
                .retentionApply(ORG, 'user-1', { dryRun: false })
                .pipe(Effect.flip)
        )
        expect(missing).toMatchObject({
            code: 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
            data: { reason: 'retention_policy_missing' },
        })

        await run(
            service.retentionPolicySet(ORG, 'user-1', {
                maxEvents: 5,
                enabled: true,
            })
        )
        await expect(
            run(service.retentionApply(ORG, 'user-1', { dryRun: false }))
        ).resolves.toMatchObject({
            nodeId: 'node-a',
            ok: true,
            pruned: 5,
            prunedThroughSeq: 5,
            retained: 5,
            dryRun: false,
            reason: null,
        })
        expect(port.applyRetention).toHaveBeenCalledWith(
            {
                maxAgeMs: null,
                maxEvents: 5,
                maxBytes: null,
                dryRun: false,
            },
            undefined
        )

        const invalidChainPort = fakePort({
            applyRetention: vi.fn(() =>
                Effect.succeed({
                    nodeId: 'node-a',
                    ok: false,
                    pruned: 0,
                    prunedThroughSeq: null,
                    retained: 4,
                    reason: 'chain_invalid',
                })
            ),
        })
        const invalid = runWith(makeRepository().repository, invalidChainPort)
        await invalid.run(
            invalid.service.retentionPolicySet(ORG, 'user-1', {
                maxEvents: 5,
                enabled: true,
            })
        )
        const refusal = await invalid.run(
            invalid.service
                .retentionApply(ORG, 'user-1', { dryRun: false })
                .pipe(Effect.flip)
        )
        expect(refusal).toMatchObject({
            code: 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
            data: {
                dependency: 'node-agent runtime audit chain',
                reason: 'chain_invalid',
            },
        })
    })
})

describe('RuntimeAppGovernanceService node targeting', () => {
    it('passes explicit nodeId through every audit and retention port call', async () => {
        const { repository } = makeRepository()
        const port = fakePort()
        const { service, run } = runWith(repository, port)

        await run(service.auditVerify(ORG, 'node-a'))
        expect(port.verify).toHaveBeenCalledWith('node-a')

        await run(service.auditExport(ORG, 'user-1', 'node-a'))
        expect(port.exportJsonl).toHaveBeenCalledWith('node-a')

        await run(service.auditCheckpointsList(ORG, 'node-a'))
        expect(port.listCheckpoints).toHaveBeenCalledWith('node-a')

        await run(service.auditCheckpointCreate(ORG, 'user-1', 'node-a'))
        expect(port.createCheckpoint).toHaveBeenCalledWith('node-a')

        await run(
            service.retentionPolicySet(ORG, 'user-1', {
                nodeId: 'node-a',
                maxEvents: 5,
                enabled: true,
            })
        )
        await run(service.retentionStats(ORG, 'node-a'))
        expect(port.retentionStats).toHaveBeenCalledWith('node-a')

        await run(
            service.retentionApply(ORG, 'user-1', {
                nodeId: 'node-a',
                dryRun: true,
            })
        )
        expect(port.applyRetention).toHaveBeenCalledWith(
            {
                maxAgeMs: null,
                maxEvents: 5,
                maxBytes: null,
                dryRun: true,
            },
            'node-a'
        )
    })

    it('applies each node retention policy against that node through the port', async () => {
        const { repository } = makeRepository({
            retention: [
                retentionRecord({
                    id: '33333333-3333-4333-8333-333333333331',
                    nodeId: 'node-a',
                    maxAgeMs: null,
                    maxEvents: 5,
                }),
                retentionRecord({
                    id: '33333333-3333-4333-8333-333333333332',
                    nodeId: 'node-b',
                    maxAgeMs: null,
                    maxEvents: 20,
                }),
            ],
        })
        const port = fakePort({
            applyRetention: vi.fn((_input, nodeId?: string) =>
                Effect.succeed({
                    nodeId: nodeId ?? 'missing',
                    ok: true,
                    pruned: nodeId === 'node-a' ? 1 : 4,
                    prunedThroughSeq: 1,
                    retained: 5,
                    reason: null,
                })
            ),
        })
        const { service, run } = runWith(repository, port)

        await expect(
            run(
                service.retentionApply(ORG, 'user-1', {
                    nodeId: 'node-a',
                    dryRun: false,
                })
            )
        ).resolves.toMatchObject({ nodeId: 'node-a', pruned: 1 })
        await expect(
            run(
                service.retentionApply(ORG, 'user-1', {
                    nodeId: 'node-b',
                    dryRun: false,
                })
            )
        ).resolves.toMatchObject({ nodeId: 'node-b', pruned: 4 })

        expect(port.applyRetention).toHaveBeenNthCalledWith(
            1,
            {
                maxAgeMs: null,
                maxEvents: 5,
                maxBytes: null,
                dryRun: false,
            },
            'node-a'
        )
        expect(port.applyRetention).toHaveBeenNthCalledWith(
            2,
            {
                maxAgeMs: null,
                maxEvents: 20,
                maxBytes: null,
                dryRun: false,
            },
            'node-b'
        )
    })

    it('refuses a node agent response that reports another node as a typed precondition', async () => {
        const { repository } = makeRepository()
        const port = fakePort({
            verify: vi.fn(() =>
                Effect.succeed({
                    nodeId: 'node-b',
                    ok: true,
                    checked: 10,
                    headSeq: 10,
                    headHash: 'a'.repeat(64),
                    firstBroken: null,
                })
            ),
        })
        const { service, run } = runWith(repository, port)
        const error = await run(
            service.auditVerify(ORG, 'node-a').pipe(Effect.flip)
        )
        expect(error).toMatchObject({
            code: 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
            data: {
                dependency: 'node-admin-transport',
                reason: 'node_id_mismatch',
            },
        })
    })
})

describe('RuntimeAppGovernanceService multi-node fan-out', () => {
    const twoNodeIds = ['node-a', 'node-b'] as readonly string[]

    const multiNodePort = (
        overrides: Partial<NodeAgentGovernancePort['Service']> = {}
    ) => {
        const checkpointFor = (nodeId: string) => ({
            id: nodeId === 'node-a' ? 1 : 2,
            headSeq: nodeId === 'node-a' ? 10 : 20,
            headHash: 'a'.repeat(64),
            digest: 'b'.repeat(64),
            createdAt: 1_700_000_000_000,
        })
        const jsonlFor = (nodeId: string) => JSON.stringify({ nodeId, seq: 1 })
        return fakePort({
            nodes: vi.fn(() => Effect.succeed(twoNodeIds)),
            verify: vi.fn((nodeId?: string) =>
                Effect.succeed({
                    nodeId: nodeId ?? 'missing',
                    ok: true,
                    checked: nodeId === 'node-a' ? 10 : 20,
                    headSeq: nodeId === 'node-a' ? 10 : 20,
                    headHash: 'a'.repeat(64),
                    firstBroken: null,
                })
            ),
            createCheckpoint: vi.fn((nodeId?: string) =>
                Effect.succeed({
                    nodeId: nodeId ?? 'missing',
                    checkpoint: checkpointFor(nodeId ?? 'missing'),
                })
            ),
            listCheckpoints: vi.fn((nodeId?: string) =>
                Effect.succeed({
                    nodeId: nodeId ?? 'missing',
                    checkpoints: [checkpointFor(nodeId ?? 'missing')],
                })
            ),
            exportJsonl: vi.fn((nodeId?: string) => {
                const jsonl = jsonlFor(nodeId ?? 'missing')
                return Effect.succeed({
                    nodeId: nodeId ?? 'missing',
                    jsonl,
                    contentHash: createHash('sha256')
                        .update(jsonl, 'utf8')
                        .digest('hex'),
                    eventCount: 1,
                    firstSeq: 1,
                    lastSeq: 1,
                })
            }),
            retentionStats: vi.fn((nodeId?: string) =>
                Effect.succeed({
                    nodeId: nodeId ?? 'missing',
                    eventCount: nodeId === 'node-a' ? 10 : 20,
                    bytes: 1_234,
                    oldestSeq: 1,
                    newestSeq: 20,
                    oldestOccurredAt: 1_700_000_000_000,
                    newestOccurredAt: 1_700_000_001_000,
                    checkpointCount: 2,
                    prunedCount: 0,
                })
            ),
            applyRetention: vi.fn((input, nodeId?: string) =>
                Effect.succeed({
                    nodeId: nodeId ?? 'missing',
                    ok: true,
                    pruned: input.maxEvents ?? 0,
                    prunedThroughSeq: 5,
                    retained: 5,
                    reason: null,
                })
            ),
            ...overrides,
        })
    }

    it('fans verify, export, checkpoints, stats and retention apply out across all nodes', async () => {
        const { repository, checkpoints, exports } = makeRepository({
            retention: [
                retentionRecord({
                    id: '33333333-3333-4333-8333-333333333331',
                    nodeId: 'node-a',
                    maxAgeMs: null,
                    maxEvents: 5,
                }),
                retentionRecord({
                    id: '33333333-3333-4333-8333-333333333332',
                    nodeId: 'node-b',
                    maxAgeMs: null,
                    maxEvents: 20,
                }),
            ],
        })
        const port = multiNodePort()
        const { service, run } = runWith(repository, port)

        const verified = await run(service.auditVerifyAll(ORG))
        expect(verified).toMatchObject({
            ok: true,
            failures: [],
            nodes: [
                { nodeId: 'node-a', checked: 10 },
                { nodeId: 'node-b', checked: 20 },
            ],
        })
        expect(port.nodes).toHaveBeenCalledTimes(1)
        expect(port.verify).toHaveBeenNthCalledWith(1, 'node-a')
        expect(port.verify).toHaveBeenNthCalledWith(2, 'node-b')

        const exported = await run(service.auditExportAll(ORG, 'user-1'))
        expect(exported).toMatchObject({
            ok: true,
            failures: [],
            exports: [
                { nodeId: 'node-a', eventCount: 1 },
                { nodeId: 'node-b', eventCount: 1 },
            ],
        })
        expect(exports).toHaveLength(2)
        expect(exports.map((row) => row.nodeId).sort()).toEqual([
            'node-a',
            'node-b',
        ])
        expect(exports.every((row) => row.organizationId === ORG)).toBe(true)

        const listed = await run(service.auditCheckpointsListAll(ORG))
        expect(listed).toMatchObject({
            ok: true,
            failures: [],
            nodes: [
                {
                    nodeId: 'node-a',
                    checkpoints: [{ checkpointId: 1 }],
                },
                {
                    nodeId: 'node-b',
                    checkpoints: [{ checkpointId: 2 }],
                },
            ],
        })
        expect(checkpoints.size).toBe(2)
        for (const entry of checkpoints.values()) {
            expect(entry.organizationId).toBe(ORG)
        }

        const created = await run(
            service.auditCheckpointCreateAll(ORG, 'user-1')
        )
        expect(created).toMatchObject({
            ok: true,
            failures: [],
            nodes: [
                { nodeId: 'node-a', checkpoint: { actor: 'user-1' } },
                { nodeId: 'node-b', checkpoint: { actor: 'user-1' } },
            ],
        })

        const stats = await run(service.retentionStatsAll(ORG))
        expect(stats).toMatchObject({
            ok: true,
            failures: [],
            nodes: [
                { nodeId: 'node-a', eventCount: 10 },
                { nodeId: 'node-b', eventCount: 20 },
            ],
        })

        const applied = await run(
            service.retentionApplyAll(ORG, 'user-1', { dryRun: true })
        )
        expect(applied).toMatchObject({
            ok: true,
            failures: [],
            nodes: [
                { nodeId: 'node-a', pruned: 5, dryRun: true },
                { nodeId: 'node-b', pruned: 20, dryRun: true },
            ],
        })
        expect(port.applyRetention).toHaveBeenNthCalledWith(
            1,
            {
                maxAgeMs: null,
                maxEvents: 5,
                maxBytes: null,
                dryRun: true,
            },
            'node-a'
        )
        expect(port.applyRetention).toHaveBeenNthCalledWith(
            2,
            {
                maxAgeMs: null,
                maxEvents: 20,
                maxBytes: null,
                dryRun: true,
            },
            'node-b'
        )
    })

    it('returns honest partial results with typed per-node failures', async () => {
        const { repository, exports } = makeRepository()
        const port = multiNodePort({
            verify: vi.fn((nodeId?: string) =>
                nodeId === 'node-b'
                    ? Effect.fail(
                          new NodeAgentGovernanceUnavailableError(
                              'admin_socket_missing: node b'
                          )
                      )
                    : Effect.succeed({
                          nodeId: nodeId ?? 'missing',
                          ok: true,
                          checked: 10,
                          headSeq: 10,
                          headHash: 'a'.repeat(64),
                          firstBroken: null,
                      })
            ),
            exportJsonl: vi.fn((nodeId?: string) => {
                const jsonl =
                    nodeId === 'node-b'
                        ? `${JSON.stringify({ seq: 1 })}\n`
                        : JSON.stringify({ seq: 1 })
                return Effect.succeed({
                    nodeId: nodeId ?? 'missing',
                    jsonl,
                    contentHash: createHash('sha256')
                        .update(
                            nodeId === 'node-b'
                                ? JSON.stringify({ seq: 1 })
                                : jsonl,
                            'utf8'
                        )
                        .digest('hex'),
                    eventCount: 1,
                    firstSeq: 1,
                    lastSeq: 1,
                })
            }),
        })
        const { service, run } = runWith(repository, port)

        const verified = await run(service.auditVerifyAll(ORG))
        expect(verified.ok).toBe(false)
        expect(verified.nodes).toHaveLength(1)
        expect(verified.nodes[0]).toMatchObject({ nodeId: 'node-a' })
        expect(verified.failures).toEqual([
            expect.objectContaining({
                nodeId: 'node-b',
                code: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
                dependency: 'node-admin-transport',
                reason: expect.stringContaining('admin_socket_missing'),
                manualPath: expect.stringContaining('NODE_AGENT_ADMIN_SOCKETS'),
                message: expect.any(String),
            }),
        ])

        const exported = await run(service.auditExportAll(ORG, 'user-1'))
        expect(exported.ok).toBe(false)
        expect(exported.exports).toHaveLength(1)
        expect(exported.exports[0]).toMatchObject({ nodeId: 'node-a' })
        expect(exported.failures).toEqual([
            expect.objectContaining({
                nodeId: 'node-b',
                code: 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
                dependency: 'node-agent runtime audit export',
                reason: 'export_trailing_newline',
            }),
        ])
        expect(exports.map((row) => row.nodeId)).toEqual(['node-a'])
        expect(exports[0]?.organizationId).toBe(ORG)
    })

    it('records a per-node retention precondition failure and continues other nodes', async () => {
        const { repository } = makeRepository({
            retention: [
                retentionRecord({
                    id: '33333333-3333-4333-8333-333333333331',
                    nodeId: 'node-a',
                    maxAgeMs: null,
                    maxEvents: 5,
                }),
            ],
        })
        const port = multiNodePort()
        const { service, run } = runWith(repository, port)

        const applied = await run(
            service.retentionApplyAll(ORG, 'user-1', { dryRun: false })
        )
        expect(applied.ok).toBe(false)
        expect(applied.nodes).toEqual([
            expect.objectContaining({ nodeId: 'node-a', pruned: 5 }),
        ])
        expect(applied.failures).toEqual([
            expect.objectContaining({
                nodeId: 'node-b',
                code: 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
                dependency: 'runtime audit retention policy',
                reason: 'retention_policy_missing',
                manualPath: expect.stringContaining('retention/policy'),
            }),
        ])
        expect(port.applyRetention).toHaveBeenCalledTimes(1)
    })

    it('wraps the single-node and legacy no-map paths in the fan-out envelope', async () => {
        const { repository } = makeRepository()
        const noMapPort = fakePort()
        const noMap = runWith(repository, noMapPort)
        await expect(
            noMap.run(noMap.service.auditVerifyAll(ORG))
        ).resolves.toEqual({
            ok: true,
            nodes: [
                expect.objectContaining({
                    nodeId: 'node-a',
                    ok: true,
                }),
            ],
            failures: [],
        })
        expect(noMapPort.nodes).toHaveBeenCalledTimes(1)
        expect(noMapPort.verify).toHaveBeenCalledWith(undefined)

        const oneNodePort = fakePort({
            nodes: vi.fn(() => Effect.succeed(['node-only'])),
            verify: vi.fn((nodeId?: string) =>
                Effect.succeed({
                    nodeId: nodeId ?? 'missing',
                    ok: true,
                    checked: 1,
                    headSeq: 1,
                    headHash: 'a'.repeat(64),
                    firstBroken: null,
                })
            ),
        })
        const oneNode = runWith(repository, oneNodePort)
        await expect(
            oneNode.run(oneNode.service.auditVerifyAll(ORG))
        ).resolves.toEqual({
            ok: true,
            nodes: [
                expect.objectContaining({
                    nodeId: 'node-only',
                    ok: true,
                }),
            ],
            failures: [],
        })
        expect(oneNodePort.verify).toHaveBeenCalledWith('node-only')
    })
})

describe('NodeAgentGovernancePort', () => {
    const makePort = (
        sockets: Record<string, string>,
        responders: Record<string, string>
    ) => {
        const calls: {
            socket: string
            path: readonly string[]
            input: unknown
        }[] = []
        const port = new NodeAgentGovernancePort.live({
            sockets: () => sockets,
            link: ((socketPath: string) => ({
                call: (path: readonly string[], input: unknown) => {
                    calls.push({ socket: socketPath, path: [...path], input })
                    const nodeId = responders[socketPath]
                    if (nodeId === undefined) {
                        throw new Error(`unexpected socket ${socketPath}`)
                    }
                    switch (path[1]) {
                        case 'verify':
                            return Promise.resolve({
                                nodeId,
                                ok: true,
                                checked: 1,
                                headSeq: 1,
                                headHash: 'a'.repeat(64),
                                firstBroken: null,
                            })
                        case 'createCheckpoint':
                            return Promise.resolve({
                                nodeId,
                                checkpoint: {
                                    id: 1,
                                    headSeq: 1,
                                    headHash: 'a'.repeat(64),
                                    digest: 'b'.repeat(64),
                                    createdAt: NOW_ISO,
                                },
                            })
                        case 'listCheckpoints':
                            return Promise.resolve({ nodeId, checkpoints: [] })
                        case 'exportJsonl':
                            return Promise.resolve({
                                nodeId,
                                jsonl: '{}',
                                contentHash: createHash('sha256')
                                    .update('{}', 'utf8')
                                    .digest('hex'),
                                eventCount: 0,
                                firstSeq: null,
                                lastSeq: null,
                            })
                        case 'retentionStats':
                            return Promise.resolve({
                                nodeId,
                                eventCount: 0,
                                bytes: 0,
                                oldestSeq: null,
                                newestSeq: null,
                                oldestOccurredAt: null,
                                newestOccurredAt: null,
                                checkpointCount: 0,
                                prunedCount: 0,
                            })
                        case 'applyRetention':
                            return Promise.resolve({
                                nodeId,
                                ok: true,
                                pruned: 0,
                                prunedThroughSeq: null,
                                retained: 0,
                                reason: null,
                            })
                        default:
                            throw new Error(`unexpected path ${path.join('.')}`)
                    }
                },
                closeAll: () => Promise.resolve(),
            })),
        })
        return { port, calls }
    }

    it('fails with a typed unavailable error when the admin socket is missing', async () => {
        const port = new NodeAgentGovernancePort.live({
            socketPath: () => '/does/not/exist/node-agent-admin.sock',
        })
        const error = await Effect.runPromise(port.verify().pipe(Effect.flip))
        expect(error).toBeInstanceOf(NodeAgentGovernanceUnavailableError)
        expect(error).toMatchObject({
            dependency: 'node-admin-transport',
            reason: expect.stringContaining('admin_socket_missing'),
        })
        expect(error.reason).toContain('/does/not/exist/node-agent-admin.sock')
        expect(error.manualPath).toContain('NODE_AGENT_ADMIN_SOCKETS')
        expect(error.manualPath).toContain('NODE_AGENT_ADMIN_SOCKET')
    })

    it('lists sorted configured node ids and returns none without a socket map', async () => {
        const { port } = makePort(
            { 'node-b': '/run/b.sock', 'node-a': '/run/a.sock' },
            { '/run/a.sock': 'node-a', '/run/b.sock': 'node-b' }
        )
        await expect(Effect.runPromise(port.nodes())).resolves.toEqual([
            'node-a',
            'node-b',
        ])

        const legacy = new NodeAgentGovernancePort.live({
            sockets: () => ({}),
            socketPath: () => '/run/legacy.sock',
        })
        await expect(Effect.runPromise(legacy.nodes())).resolves.toEqual([])

        const invalid = new NodeAgentGovernancePort.live({
            sockets: () => ({ 'node-a': '' }),
        })
        const error = await Effect.runPromise(invalid.nodes().pipe(Effect.flip))
        expect(error).toBeInstanceOf(NodeAgentGovernanceUnavailableError)
        expect(error.reason).toContain('admin_sockets_invalid')
    })

    it('routes an explicit nodeId to that node admin socket over two-node links', async () => {
        const { port, calls } = makePort(
            { 'node-a': '/run/a.sock', 'node-b': '/run/b.sock' },
            { '/run/a.sock': 'node-a', '/run/b.sock': 'node-b' }
        )

        await expect(
            Effect.runPromise(port.verify('node-b'))
        ).resolves.toMatchObject({ nodeId: 'node-b', ok: true })
        await expect(
            Effect.runPromise(port.retentionStats('node-a'))
        ).resolves.toMatchObject({ nodeId: 'node-a' })

        expect(calls.map((call) => call.socket)).toEqual([
            '/run/b.sock',
            '/run/a.sock',
        ])
        expect(calls[0]?.path).toEqual(['runtimeAudit', 'verify'])
        expect(calls[1]?.path).toEqual(['runtimeAudit', 'retentionStats'])
    })

    it('fails typed for an unmapped node, naming the node and node-admin-transport', async () => {
        const { port, calls } = makePort(
            { 'node-a': '/run/a.sock', 'node-b': '/run/b.sock' },
            { '/run/a.sock': 'node-a', '/run/b.sock': 'node-b' }
        )
        const error = await Effect.runPromise(
            port.verify('node-c').pipe(Effect.flip)
        )
        expect(error).toBeInstanceOf(NodeAgentGovernanceUnavailableError)
        expect(error.dependency).toBe('node-admin-transport')
        expect(error.reason).toContain('node-c')
        expect(error.reason).toContain('node-admin-transport')
        expect(error.manualPath).toContain('NODE_AGENT_ADMIN_SOCKETS')
        expect(calls).toEqual([])
    })

    it('requires nodeId when multiple sockets are configured', async () => {
        const { port, calls } = makePort(
            { 'node-a': '/run/a.sock', 'node-b': '/run/b.sock' },
            { '/run/a.sock': 'node-a', '/run/b.sock': 'node-b' }
        )
        const error = await Effect.runPromise(port.verify().pipe(Effect.flip))
        expect(error).toBeInstanceOf(NodeAgentGovernanceUnavailableError)
        expect(error.reason).toContain('node_id_required')
        expect(error.reason).toContain('node-a')
        expect(error.reason).toContain('node-b')
        expect(calls).toEqual([])
    })

    it('auto-selects the only configured node socket when nodeId is omitted', async () => {
        const { port, calls } = makePort(
            { 'node-only': '/run/only.sock' },
            { '/run/only.sock': 'node-only' }
        )
        await expect(Effect.runPromise(port.verify())).resolves.toMatchObject({
            nodeId: 'node-only',
        })
        expect(calls.map((call) => call.socket)).toEqual(['/run/only.sock'])
    })

    it('fails typed when the node agent answers for another node', async () => {
        const { port } = makePort(
            { 'node-a': '/run/a.sock' },
            { '/run/a.sock': 'node-b' }
        )
        const error = await Effect.runPromise(
            port.verify('node-a').pipe(Effect.flip)
        )
        expect(error).toBeInstanceOf(NodeAgentGovernanceUnavailableError)
        expect(error.reason).toContain('node_id_mismatch')
        expect(error.reason).toContain('node-a')
        expect(error.reason).toContain('node-b')
        expect(error.reason).toContain('/run/a.sock')
    })

    it('uses the legacy env fallback only when no socket map is configured', async () => {
        const port = new NodeAgentGovernancePort.live({
            sockets: () => ({}),
            socketPath: () => '/run/legacy.sock',
            link: ((socketPath: string) => ({
                call: () => {
                    if (socketPath !== '/run/legacy.sock') {
                        throw new Error('unexpected socket')
                    }
                    return Promise.resolve({
                        nodeId: 'legacy-node',
                        ok: true,
                        checked: 0,
                        headSeq: 0,
                        headHash: 'a'.repeat(64),
                        firstBroken: null,
                    })
                },
                closeAll: () => Promise.resolve(),
            })),
        })
        await expect(Effect.runPromise(port.verify())).resolves.toMatchObject({
            nodeId: 'legacy-node',
        })
    })

    it('fails typed on an invalid socket map or env JSON', async () => {
        const invalidEntry = new NodeAgentGovernancePort.live({
            sockets: () => ({ 'node-a': '' }),
        })
        const invalidError = await Effect.runPromise(
            invalidEntry.verify('node-a').pipe(Effect.flip)
        )
        expect(invalidError).toBeInstanceOf(NodeAgentGovernanceUnavailableError)
        expect(invalidError.reason).toContain('admin_sockets_invalid')

        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test overrides the admin socket map env fallback
        const previous = process.env.NODE_AGENT_ADMIN_SOCKETS
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test overrides the admin socket map env fallback
        process.env.NODE_AGENT_ADMIN_SOCKETS = '{not-json'
        try {
            const envPort = new NodeAgentGovernancePort.live()
            const envError = await Effect.runPromise(
                envPort.verify('node-a').pipe(Effect.flip)
            )
            expect(envError).toBeInstanceOf(NodeAgentGovernanceUnavailableError)
            expect(envError.reason).toContain('admin_sockets_invalid')
            expect(envError.reason).toContain('NODE_AGENT_ADMIN_SOCKETS')
        } finally {
            if (previous === undefined) {
                // eslint-disable-next-line turbo/no-undeclared-env-vars -- test restores the admin socket map env fallback
                delete process.env.NODE_AGENT_ADMIN_SOCKETS
            } else {
                // eslint-disable-next-line turbo/no-undeclared-env-vars -- test restores the admin socket map env fallback
                process.env.NODE_AGENT_ADMIN_SOCKETS = previous
            }
        }
    })
})
