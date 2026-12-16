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
    let sourceWrite = 'single'

    const repository: RuntimeAppGovernanceRepositoryShape = {
        listQuotaPolicies: vi.fn(async (organizationId, filter) => {
            if (seed.failQuotaList === true) throw new Error('database down')
            return quotas.filter(
                (policy) =>
                    policy.organizationId === organizationId &&
                    (filter.scopeKind === undefined ||
                        policy.scopeKind === filter.scopeKind) &&
                    (filter.enabled === undefined ||
                        policy.enabled === filter.enabled)
            )
        }),
        getQuotaPolicy: vi.fn(
            async (organizationId, id) =>
                quotas.find(
                    (policy) =>
                        policy.organizationId === organizationId &&
                        policy.id === id
                ) ?? null
        ),
        findActiveQuotaPolicyByScope: vi.fn(
            async (organizationId, scopeKind, scopeRef) =>
                quotas.find(
                    (policy) =>
                        policy.organizationId === organizationId &&
                        policy.scopeKind === scopeKind &&
                        policy.scopeRef === scopeRef &&
                        policy.enabled
                ) ?? null
        ),
        quotaPolicyCandidates: vi.fn(
            async (input: RuntimeGovernanceQuotaPolicyCandidates) =>
                quotas.filter(
                    (policy) =>
                        policy.organizationId === input.organizationId &&
                        policy.enabled &&
                        ((policy.scopeKind === 'organization' &&
                            policy.scopeRef === input.organizationId) ||
                            (policy.scopeKind === 'project' &&
                                policy.projectId === input.projectId) ||
                            (policy.scopeKind === 'environment' &&
                                policy.environmentId === input.environmentId) ||
                            (policy.scopeKind === 'service' &&
                                policy.serviceId === input.serviceId) ||
                            (policy.scopeKind === 'workload' &&
                                policy.workloadId === input.workloadId))
                )
        ),
        insertQuotaPolicy: vi.fn(
            async (input: RuntimeGovernanceNewQuotaPolicy) => {
                const created = quotaRecord({
                    id: POLICY_ID,
                    ...input,
                    revision: 1,
                })
                quotas.push(created)
                return created
            }
        ),
        updateQuotaPolicy: vi.fn(
            async (organizationId, id, patch, expectedRevision) => {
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
                    return null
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
                return updated
            }
        ),
        deleteQuotaPolicy: vi.fn(
            async (organizationId, id, expectedRevision) => {
                const index = quotas.findIndex(
                    (policy) =>
                        policy.organizationId === organizationId &&
                        policy.id === id &&
                        policy.revision === expectedRevision
                )
                if (index === -1) return false
                quotas.splice(index, 1)
                return true
            }
        ),
        findProjectOrganization: vi.fn(
            async (projectId) => seed.projects?.[projectId] ?? null
        ),
        findServiceOrganization: vi.fn(
            async (serviceId) => seed.services?.[serviceId] ?? null
        ),
        findEnvironmentOrganization: vi.fn(
            async (environmentId) => seed.environments?.[environmentId] ?? null
        ),
        findWorkloadOrganization: vi.fn(async (workloadId) => {
            const serviceId = workloadId.split(':')[0] ?? ''
            return seed.services?.[serviceId] ?? null
        }),
        listAuditCheckpoints: vi.fn(async (organizationId, nodeId) =>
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
        ),
        upsertAuditCheckpoint: vi.fn(
            async (input: RuntimeGovernanceCheckpointMirrorInput) => {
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
                return {
                    checkpointId: stored.checkpointId,
                    headSeq: stored.headSeq,
                    headHash: stored.headHash,
                    digest: stored.digest,
                    createdAt: stored.createdAt.toISOString(),
                    mirroredAt: stored.mirroredAt.toISOString(),
                    actor: stored.actor ?? null,
                }
            }
        ),
        insertAuditExport: vi.fn(
            async (input: RuntimeGovernanceExportInsertInput) => {
                exports.push(input)
                return {
                    id: EXPORT_ID,
                    createdAt: input.createdAt.toISOString(),
                }
            }
        ),
        getRetentionPolicy: vi.fn(
            async (organizationId, nodeId) =>
                retention.find(
                    (policy) =>
                        policy.organizationId === organizationId &&
                        policy.nodeId === nodeId
                ) ?? null
        ),
        findEffectiveRetentionPolicy: vi.fn(async (organizationId, nodeId) => {
            const candidates = retention.filter(
                (policy) =>
                    policy.organizationId === organizationId &&
                    policy.enabled &&
                    (nodeId === undefined
                        ? policy.nodeId === null
                        : policy.nodeId === null || policy.nodeId === nodeId)
            )
            return (
                candidates.find((policy) => policy.nodeId === nodeId) ??
                candidates.find((policy) => policy.nodeId === null) ??
                null
            )
        }),
        insertRetentionPolicy: vi.fn(
            async (input: RuntimeGovernanceRetentionPolicyValues) => {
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
                return created
            }
        ),
        updateRetentionPolicy: vi.fn(async (input) => {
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
                return null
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
            return updated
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
            ) as Effect.Effect<A, E, never>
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
                dependency: 'node-agent admin socket',
                reason: 'admin_socket_missing',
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
        expect(port.applyRetention).toHaveBeenCalledWith({
            maxAgeMs: null,
            maxEvents: 5,
            maxBytes: null,
            dryRun: false,
        })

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

describe('NodeAgentGovernancePort', () => {
    it('fails with a typed unavailable error when the admin socket is missing', async () => {
        const port = new NodeAgentGovernancePort.live({
            socketPath: () => '/does/not/exist/node-agent-admin.sock',
        })
        const error = await Effect.runPromise(port.verify().pipe(Effect.flip))
        expect(error).toBeInstanceOf(NodeAgentGovernanceUnavailableError)
        expect(error).toMatchObject({
            dependency: 'node-agent admin socket',
            reason: 'admin_socket_missing',
        })
    })
})
