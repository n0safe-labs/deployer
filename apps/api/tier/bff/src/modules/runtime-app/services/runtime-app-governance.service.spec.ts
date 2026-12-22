import { ORPCError } from '@orpc/client'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RuntimeGovernanceAuditRetentionApplyResult,
    RuntimeGovernanceAuditVerification,
    RuntimeGovernanceAuditVerifyAll,
    RuntimeGovernanceQuotaPolicy,
    RuntimeGovernanceQuotaPolicyList,
} from '@deployer/bff-contracts'
import {
    currentOrganizationId,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import { RuntimeAppGovernanceClientsPort } from '../runtime-app-governance.clients.port'

import { RuntimeAppGovernanceService } from './runtime-app-governance.service'

const ORG_A = '00000000-0000-4000-8000-000000000001'
const ORG_B = '00000000-0000-4000-8000-000000000009'
const POLICY_ID = '11111111-1111-4111-8111-111111111111'
const NOW_ISO = '2026-12-16T00:00:00.000Z'

const limits = {
    requestWindowMs: 60_000,
    requestMax: 10,
    mutationWindowMs: 60_000,
    mutationMax: 5,
    maxConcurrency: 2,
    maxStreams: 1,
    leaseRetryAfterMs: 1_000,
}

const policy = (organizationId: string) => ({
    id: POLICY_ID,
    organizationId,
    scopeKind: 'organization' as const,
    scopeRef: organizationId,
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
})

function makeWorld() {
    const quota = {
        list: vi.fn(
            (
                input: unknown
            ): Effect.Effect<RuntimeGovernanceQuotaPolicyList, unknown> =>
                Effect.succeed({
                    policies: [
                        policy(
                            (
                                input as {
                                    query: { organizationId: string }
                                }
                            ).query.organizationId
                        ),
                    ],
                })
        ),
        get: vi.fn(
            (input: {
                params: { id: string }
                query: { organizationId: string }
            }): Effect.Effect<RuntimeGovernanceQuotaPolicy, unknown> =>
                input.query.organizationId === ORG_A
                    ? Effect.succeed(policy(ORG_A))
                    : Effect.fail(
                          new ORPCError('NOT_FOUND', {
                              message: 'Runtime governance resource not found',
                              data: {
                                  statusCode: 404,
                                  code: 'NOT_FOUND',
                                  message: 'not found',
                                  orpcCode: 'NOT_FOUND',
                              },
                          })
                      )
        ),
        create: vi.fn((input: { organizationId: string; actorId: string }) =>
            Effect.succeed({
                ...policy(input.organizationId),
                createdBy: input.actorId,
            })
        ),
        update: vi.fn(
            (): Effect.Effect<RuntimeGovernanceQuotaPolicy, unknown> =>
                Effect.succeed({ ...policy(ORG_A), revision: 2 })
        ),
        delete: vi.fn(() => Effect.succeed({ deleted: true as const })),
        effective: vi.fn(() =>
            Effect.succeed({
                config: limits,
                source: 'default' as const,
                policyId: null,
                scopeKind: null,
                scopeRef: null,
                revision: null,
            })
        ),
    }
    const audit = {
        verify: vi.fn(
            (): Effect.Effect<RuntimeGovernanceAuditVerification, unknown> =>
                Effect.succeed({
                    nodeId: 'node-a',
                    ok: true,
                    checked: 1,
                    headSeq: 1,
                    headHash: 'a'.repeat(64),
                    firstBroken: null,
                })
        ),
        verifyAll: vi.fn(
            (): Effect.Effect<RuntimeGovernanceAuditVerifyAll, unknown> =>
                Effect.succeed({
                    ok: true,
                    nodes: [
                        {
                            nodeId: 'node-a',
                            ok: true,
                            checked: 1,
                            headSeq: 1,
                            headHash: 'a'.repeat(64),
                            firstBroken: null,
                        },
                    ],
                    failures: [],
                })
        ),
        exportAll: vi.fn(() =>
            Effect.succeed({
                ok: true,
                exports: [
                    {
                        exportId: '22222222-2222-4222-8222-222222222222',
                        nodeId: 'node-a',
                        jsonl: JSON.stringify({ seq: 1 }),
                        contentHash: 'b'.repeat(64),
                        eventCount: 1,
                        firstSeq: 1,
                        lastSeq: 1,
                        createdAt: NOW_ISO,
                    },
                ],
                failures: [],
            })
        ),
        export: vi.fn(() =>
            Effect.succeed({
                exportId: '22222222-2222-4222-8222-222222222222',
                nodeId: 'node-a',
                jsonl: JSON.stringify({ seq: 1 }),
                contentHash: 'b'.repeat(64),
                eventCount: 1,
                firstSeq: 1,
                lastSeq: 1,
                createdAt: NOW_ISO,
            })
        ),
        checkpoints: {
            list: vi.fn(() =>
                Effect.succeed({ nodeId: 'node-a', checkpoints: [] })
            ),
            create: vi.fn(() =>
                Effect.succeed({
                    nodeId: 'node-a',
                    checkpoint: {
                        checkpointId: 1,
                        headSeq: 1,
                        headHash: 'a'.repeat(64),
                        digest: 'b'.repeat(64),
                        createdAt: NOW_ISO,
                        mirroredAt: NOW_ISO,
                        actor: 'user-1',
                    },
                })
            ),
        },
        checkpointsAll: {
            list: vi.fn(() =>
                Effect.succeed({
                    ok: true,
                    nodes: [{ nodeId: 'node-a', checkpoints: [] }],
                    failures: [],
                })
            ),
            create: vi.fn(() =>
                Effect.succeed({
                    ok: true,
                    nodes: [
                        {
                            nodeId: 'node-a',
                            checkpoint: {
                                checkpointId: 1,
                                headSeq: 1,
                                headHash: 'a'.repeat(64),
                                digest: 'b'.repeat(64),
                                createdAt: NOW_ISO,
                                mirroredAt: NOW_ISO,
                                actor: 'user-1',
                            },
                        },
                    ],
                    failures: [],
                })
            ),
        },
        retentionStatsAll: vi.fn(() =>
            Effect.succeed({
                ok: true,
                nodes: [
                    {
                        nodeId: 'node-a',
                        eventCount: 0,
                        bytes: 0,
                        oldestSeq: null,
                        newestSeq: null,
                        oldestOccurredAt: null,
                        newestOccurredAt: null,
                        checkpointCount: 0,
                        prunedCount: 0,
                    },
                ],
                failures: [],
            })
        ),
        retentionApplyAll: vi.fn(() =>
            Effect.succeed({
                ok: true,
                nodes: [
                    {
                        nodeId: 'node-a',
                        ok: true,
                        pruned: 0,
                        prunedThroughSeq: null,
                        retained: 0,
                        dryRun: false,
                        reason: null,
                    },
                ],
                failures: [],
            })
        ),
        retention: {
            policyGet: vi.fn(() => Effect.succeed({ policy: null })),
            policySet: vi.fn(
                (input: {
                    body: {
                        maxAgeMs?: number | null
                        maxEvents?: number | null
                        maxBytes?: number | null
                        enabled: boolean
                    }
                }) =>
                    Effect.succeed({
                        id: '33333333-3333-4333-8333-333333333333',
                        organizationId: ORG_A,
                        nodeId: null,
                        maxAgeMs: input.body.maxAgeMs ?? null,
                        maxEvents: input.body.maxEvents ?? null,
                        maxBytes: input.body.maxBytes ?? null,
                        enabled: input.body.enabled,
                        revision: 1,
                        createdBy: 'user-1',
                        updatedBy: 'user-1',
                        createdAt: NOW_ISO,
                        updatedAt: NOW_ISO,
                    })
            ),
            stats: vi.fn(() =>
                Effect.succeed({
                    nodeId: 'node-a',
                    eventCount: 0,
                    bytes: 0,
                    oldestSeq: null,
                    newestSeq: null,
                    oldestOccurredAt: null,
                    newestOccurredAt: null,
                    checkpointCount: 0,
                    prunedCount: 0,
                })
            ),
            apply: vi.fn(
                (): Effect.Effect<
                    RuntimeGovernanceAuditRetentionApplyResult,
                    unknown
                > =>
                    Effect.succeed({
                        nodeId: 'node-a',
                        ok: true,
                        pruned: 0,
                        prunedThroughSeq: null,
                        retained: 0,
                        dryRun: false,
                        reason: null,
                    })
            ),
        },
    }
    const runtimeClient = { quota, audit }
    const port = {
        effectFor: vi.fn(() => runtimeClient),
    }
    const service = new RuntimeAppGovernanceService.live()
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    RuntimeAppGovernanceClientsPort,
                    port as never
                )
            ) as Effect.Effect<A, E>
        )
    return { service, port, runtimeClient, quota, audit, run }
}

describe('RuntimeAppGovernanceService proxy', () => {
    it('stamps the request tenant and actor into runtime calls', async () => {
        const { service, port, quota, audit, run } = makeWorld()
        const tenant = currentOrganizationId()

        const listed = await run(service.listQuotaPolicies({ enabled: true }))
        expect(listed.policies[0]?.organizationId).toBe(tenant)
        expect(quota.list).toHaveBeenCalledWith({
            query: { enabled: true, organizationId: tenant },
        })
        expect(port.effectFor).toHaveBeenCalledWith(
            'runtime',
            expect.anything()
        )

        await run(
            service.createQuotaPolicy('user-1', {
                scopeKind: 'organization',
                projectId: null,
                environmentId: null,
                serviceId: null,
                workloadId: null,
                limits,
                enabled: true,
            })
        )
        expect(quota.create).toHaveBeenCalledWith(
            expect.objectContaining({
                organizationId: tenant,
                actorId: 'user-1',
            })
        )

        await run(service.exportAudit('user-1', 'node-a'))
        expect(audit.export).toHaveBeenCalledWith({
            body: {
                organizationId: tenant,
                actorId: 'user-1',
                nodeId: 'node-a',
            },
        })
        await run(
            service.applyRetention('user-1', { nodeId: 'node-a', dryRun: true })
        )
        expect(audit.retention.apply).toHaveBeenCalledWith({
            body: {
                organizationId: tenant,
                actorId: 'user-1',
                nodeId: 'node-a',
                dryRun: true,
            },
        })
    })

    it('scopes another tenant independently and treats a foreign policy as not found', async () => {
        const { service, quota, run } = makeWorld()

        await expect(
            runWithTenant(ORG_B, () => run(service.getQuotaPolicy(POLICY_ID)))
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
        expect(quota.get).toHaveBeenCalledWith({
            params: { id: POLICY_ID },
            query: { organizationId: ORG_B },
        })
        await expect(
            runWithTenant(ORG_A, () => run(service.getQuotaPolicy(POLICY_ID)))
        ).resolves.toMatchObject({ organizationId: ORG_A })
    })

    it('passes a typed optimistic revision conflict through unchanged', async () => {
        const { service, quota, run } = makeWorld()
        quota.update.mockReturnValueOnce(
            Effect.fail(
                new ORPCError('CONFLICT', {
                    message: 'stale revision',
                    data: {
                        statusCode: 409,
                        code: 'CONFLICT',
                        message: 'stale revision',
                        orpcCode: 'CONFLICT',
                    },
                })
            )
        )
        await expect(
            run(
                service.updateQuotaPolicy('user-1', POLICY_ID, {
                    enabled: false,
                    revision: 1,
                })
            )
        ).rejects.toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, code: 'CONFLICT' },
        })
    })

    it('maps an unreachable runtime proxy to a typed 503 naming dependency and manual path', async () => {
        const { service, quota, run } = makeWorld()
        quota.list.mockReturnValueOnce(Effect.fail(new Error('ECONNREFUSED')))

        const error = await run(service.listQuotaPolicies({}).pipe(Effect.flip))
        expect(error).toMatchObject({
            code: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
            data: {
                dependency: 'runtime governance API',
                reason: 'runtime_unreachable',
            },
        })
        expect(
            (error as { data: { manualPath: string } }).data.manualPath
        ).toContain('runtime service')
    })

    it('preserves typed node-agent dependency 503 and retention precondition 412 from runtime', async () => {
        const { service, audit, run } = makeWorld()
        const nodeError = new ORPCError(
            'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
            {
                message: 'node admin socket missing',
                data: {
                    statusCode: 503,
                    code: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
                    message: 'node admin socket missing',
                    orpcCode: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
                    dependency: 'node-agent admin socket',
                    manualPath: 'Mount NODE_AGENT_ADMIN_SOCKET and retry.',
                    reason: 'admin_socket_missing',
                },
            }
        )
        audit.verify.mockReturnValueOnce(Effect.fail(nodeError))
        const dependency = await run(service.verifyAudit().pipe(Effect.flip))
        expect(dependency).toMatchObject({
            code: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
            data: {
                dependency: 'node-agent admin socket',
                manualPath: 'Mount NODE_AGENT_ADMIN_SOCKET and retry.',
                reason: 'admin_socket_missing',
            },
        })

        const preconditionError = new ORPCError(
            'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
            {
                message: 'chain invalid',
                data: {
                    statusCode: 412,
                    code: 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
                    message: 'chain invalid',
                    orpcCode: 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
                    dependency: 'node-agent runtime audit chain',
                    manualPath: 'Inspect the chain.',
                    reason: 'chain_invalid',
                },
            }
        )
        audit.retention.apply.mockReturnValueOnce(
            Effect.fail(preconditionError)
        )
        const precondition = await run(
            service
                .applyRetention('user-1', { dryRun: false })
                .pipe(Effect.flip)
        )
        expect(precondition).toMatchObject({
            code: 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
            data: {
                dependency: 'node-agent runtime audit chain',
                reason: 'chain_invalid',
            },
        })
    })

    it('proxies checkpoint, verify, stats and retention policy calls', async () => {
        const { service, audit, run } = makeWorld()
        await expect(run(service.verifyAudit('node-a'))).resolves.toMatchObject(
            { ok: true }
        )
        await expect(
            run(service.createAuditCheckpoint('user-1', 'node-a'))
        ).resolves.toMatchObject({ nodeId: 'node-a' })
        await expect(
            run(service.listAuditCheckpoints('node-a'))
        ).resolves.toEqual({ nodeId: 'node-a', checkpoints: [] })
        await expect(run(service.getRetentionPolicy())).resolves.toEqual({
            policy: null,
        })
        await expect(
            run(
                service.setRetentionPolicy('user-1', {
                    maxEvents: 100,
                    enabled: true,
                })
            )
        ).resolves.toMatchObject({ maxEvents: 100 })
        await expect(
            run(service.retentionStats('node-a'))
        ).resolves.toMatchObject({ nodeId: 'node-a' })
        expect(audit.retention.policySet).toHaveBeenCalledWith({
            body: {
                maxEvents: 100,
                enabled: true,
                organizationId: currentOrganizationId(),
                actorId: 'user-1',
            },
        })
    })

    it('forwards all fan-out audit calls with request tenant and actor', async () => {
        const { service, audit, run } = makeWorld()
        const tenant = currentOrganizationId()

        await expect(run(service.verifyAuditAll())).resolves.toMatchObject({
            ok: true,
        })
        expect(audit.verifyAll).toHaveBeenCalledWith({
            body: { organizationId: tenant },
        })

        await expect(
            run(service.exportAuditAll('user-1'))
        ).resolves.toMatchObject({ ok: true })
        expect(audit.exportAll).toHaveBeenCalledWith({
            body: { organizationId: tenant, actorId: 'user-1' },
        })

        await expect(
            run(service.listAuditCheckpointsAll())
        ).resolves.toMatchObject({ ok: true })
        expect(audit.checkpointsAll.list).toHaveBeenCalledWith({
            query: { organizationId: tenant },
        })

        await expect(
            run(service.createAuditCheckpointAll('user-1'))
        ).resolves.toMatchObject({ ok: true })
        expect(audit.checkpointsAll.create).toHaveBeenCalledWith({
            body: { organizationId: tenant, actorId: 'user-1' },
        })

        await expect(run(service.retentionStatsAll())).resolves.toMatchObject({
            ok: true,
        })
        expect(audit.retentionStatsAll).toHaveBeenCalledWith({
            query: { organizationId: tenant },
        })

        await expect(
            run(service.retentionApplyAll('user-1', { dryRun: true }))
        ).resolves.toMatchObject({ ok: true })
        expect(audit.retentionApplyAll).toHaveBeenCalledWith({
            body: {
                organizationId: tenant,
                actorId: 'user-1',
                dryRun: true,
            },
        })
    })

    it('passes typed fan-out dependency errors through unchanged', async () => {
        const { service, audit, run } = makeWorld()
        audit.verifyAll.mockReturnValueOnce(
            Effect.fail(
                new ORPCError('RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE', {
                    message: 'runtime unavailable',
                    data: {
                        statusCode: 503,
                        code: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
                        message: 'runtime unavailable',
                        orpcCode: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
                        dependency: 'node-admin-transport',
                        manualPath: 'Mount NODE_AGENT_ADMIN_SOCKETS.',
                        reason: 'admin_socket_missing',
                    },
                })
            )
        )
        await expect(
            run(service.verifyAuditAll().pipe(Effect.flip))
        ).resolves.toMatchObject({
            code: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
            data: { reason: 'admin_socket_missing' },
        })
    })
})
