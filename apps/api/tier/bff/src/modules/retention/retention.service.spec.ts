import { Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { RuntimeLogArchivePort } from './retention.archive'
import {
    RuntimeLogRetentionArchiveUnavailableError,
    RuntimeLogRetentionLeaseLostError,
    RuntimeLogRetentionPolicyInvalidError,
    RuntimeLogRetentionRunInProgressError,
} from './retention.errors'
import { RuntimeLogRetentionRepository } from './retention.repository'
import { retentionScopeKey } from './retention.rules'
import { RuntimeLogRetentionService } from './retention.service'
import {
    FakeRuntimeLogArchive,
    FakeRuntimeLogRetentionRepository,
    makeLog,
} from './retention.test-fakes'
import { RuntimeLogRetentionWorker } from './retention.worker'

const NOW = new Date('2026-12-16T12:00:00.000Z')
const PROJECT_A = '11111111-1111-4111-8111-111111111111'
const PROJECT_B = '22222222-2222-4222-8222-222222222222'
const SERVICE_A = '33333333-3333-4333-8333-333333333333'

const DAY = 86_400_000

function setup(
    options: {
        now?: Date
        leaseOwner?: string
        batchSize?: number
        maxBatches?: number
    } = {}
) {
    const repository = new FakeRuntimeLogRetentionRepository()
    const archive = new FakeRuntimeLogArchive(repository.events)
    const clock = { now: options.now ?? NOW }
    const service = new RuntimeLogRetentionService.live({
        now: () => clock.now,
        leaseOwner: () => options.leaseOwner ?? 'owner-1',
        ...(options.batchSize === undefined
            ? {}
            : { batchSize: options.batchSize }),
        ...(options.maxBatches === undefined
            ? {}
            : { maxBatches: options.maxBatches }),
    })
    const execute = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            RuntimeLogRetentionRepository | RuntimeLogArchivePort | DatabasePort
        >,
        organizationId = 'org-a'
    ): Promise<A> =>
        runWithTenant(organizationId, () =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(
                        RuntimeLogRetentionRepository,
                        repository.shape() as never
                    ),
                    Effect.provideService(
                        RuntimeLogArchivePort,
                        archive.shape() as never
                    ),
                    Effect.provideService(DatabasePort, {
                        db: {},
                    } as never)
                )
            )
        )
    const failureOf = async <A, E>(
        effect: Effect.Effect<
            A,
            E,
            RuntimeLogRetentionRepository | RuntimeLogArchivePort | DatabasePort
        >,
        organizationId = 'org-a'
    ): Promise<unknown> => {
        const outcome = await execute(Effect.result(effect), organizationId)
        if (outcome._tag !== 'Failure') {
            throw new Error('expected a typed failure')
        }
        return outcome.failure
    }
    const exitOf = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            RuntimeLogRetentionRepository | RuntimeLogArchivePort | DatabasePort
        >,
        organizationId = 'org-a'
    ) => execute(Effect.exit(effect), organizationId)
    return {
        repository,
        archive,
        service,
        execute,
        failureOf,
        exitOf,
        clock,
    }
}

describe('runtime-log retention service policy CRUD', () => {
    it('persists tenant-scoped policies, revalidates bounds and bumps rowVersion on upsert', async () => {
        const { service, execute, failureOf } = setup()
        const created = await execute(
            service.upsertPolicy(
                {
                    name: 'app logs',
                    projectId: PROJECT_A,
                    serviceId: SERVICE_A,
                    retentionDays: 14,
                    archiveBeforeDelete: true,
                },
                'admin-1'
            )
        )
        expect(created).toMatchObject({
            organizationId: 'org-a',
            projectId: PROJECT_A,
            serviceId: SERVICE_A,
            scopeKey: `org-a|${PROJECT_A}|${SERVICE_A}`,
            name: 'app logs',
            enabled: true,
            retentionDays: 14,
            archiveBeforeDelete: true,
            rowVersion: 1,
            createdBy: 'admin-1',
            updatedBy: 'admin-1',
        })

        const updated = await execute(
            service.upsertPolicy(
                {
                    projectId: PROJECT_A,
                    serviceId: SERVICE_A,
                    maxEntries: 1000,
                    enabled: false,
                },
                'admin-2'
            )
        )
        expect(updated).toMatchObject({
            id: created.id,
            enabled: false,
            retentionDays: null,
            maxEntries: 1000,
            rowVersion: 2,
            createdBy: 'admin-1',
            updatedBy: 'admin-2',
        })

        const invalid = await failureOf(
            service.upsertPolicy({ retentionDays: 0 }, 'admin-1')
        )
        expect(invalid).toMatchObject({
            _tag: 'RuntimeLogRetentionPolicyValidationError',
        })
        const emptyLimits = await failureOf(service.upsertPolicy({}, 'admin-1'))
        expect(emptyLimits).toMatchObject({
            _tag: 'RuntimeLogRetentionPolicyValidationError',
        })
    })

    it('hides and refuses policies and runs across tenants', async () => {
        const { service, execute, failureOf, repository } = setup()
        const policy = await execute(
            service.upsertPolicy({ retentionDays: 30 }, 'admin-1')
        )
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                occurredAt: new Date(NOW.getTime() - 60 * DAY),
            })
        )
        const run = await execute(
            service.enforce({
                policyId: policy.id,
                trigger: 'manual',
                actorId: 'admin-1',
            })
        )
        expect(run.deleted).toBe(1)

        const listOther = await execute(service.listPolicies(), 'org-b')
        expect(listOther.items).toEqual([])
        const getOther = await failureOf(service.getPolicy(policy.id), 'org-b')
        expect(getOther).toMatchObject({
            _tag: 'RuntimeLogRetentionPolicyNotFoundError',
        })
        const deleteOther = await failureOf(
            service.deletePolicy(policy.id),
            'org-b'
        )
        expect(deleteOther).toMatchObject({
            _tag: 'RuntimeLogRetentionPolicyNotFoundError',
        })
        const enforceOther = await failureOf(
            service.enforce({ policyId: policy.id, trigger: 'manual' }),
            'org-b'
        )
        expect(enforceOther).toMatchObject({
            _tag: 'RuntimeLogRetentionPolicyNotFoundError',
        })
        const dryRunOther = await failureOf(
            service.enforce({
                policyId: policy.id,
                trigger: 'dry_run',
                dryRun: true,
            }),
            'org-b'
        )
        expect(dryRunOther).toMatchObject({
            _tag: 'RuntimeLogRetentionPolicyNotFoundError',
        })
        const scopeOther = await failureOf(
            service.enforce({ trigger: 'manual' }),
            'org-b'
        )
        expect(scopeOther).toMatchObject({
            _tag: 'RuntimeLogRetentionPolicyNotFoundError',
        })
        const runsOther = await execute(
            service.listRuns({ limit: 50 }),
            'org-b'
        )
        expect(runsOther.items).toEqual([])
        const runsOwn = await execute(service.listRuns({ limit: 50 }))
        expect(runsOwn.items).toHaveLength(1)
        const deleted = await execute(service.deletePolicy(policy.id))
        expect(deleted).toEqual({ deleted: true })
    })

    it('reports archive availability and recent runs in status', async () => {
        const { service, execute, archive } = setup()
        archive.available = false
        const status = await execute(service.status())
        expect(status.archive).toMatchObject({
            available: false,
            dependency: 'runtime-log-archive-sink',
        })
        expect(status.lastRun).toBeNull()
        expect(status.lastRuns).toEqual([])
    })
})

describe('runtime-log retention enforcement', () => {
    it('deletes only selected scope rows older than the cutoff, in bounded batches, resuming from checkpoint', async () => {
        const { service, execute, repository } = setup({
            leaseOwner: 'owner-1',
        })
        const policy = await execute(
            service.upsertPolicy(
                { projectId: PROJECT_A, retentionDays: 7 },
                'admin-1'
            )
        )
        const oldBase = NOW.getTime() - 10 * DAY
        for (let index = 0; index < 5; index += 1) {
            repository.logs.push(
                makeLog({
                    organizationId: 'org-a',
                    projectId: PROJECT_A,
                    serviceId: SERVICE_A,
                    occurredAt: new Date(oldBase + index * 1000),
                    message: `old-${String(index)}`,
                })
            )
        }
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_A,
                serviceId: SERVICE_A,
                occurredAt: new Date(NOW.getTime() - 1 * DAY),
                message: 'fresh',
            })
        )
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_B,
                serviceId: SERVICE_A,
                occurredAt: new Date(oldBase),
                message: 'other-project',
            })
        )
        repository.logs.push(
            makeLog({
                organizationId: 'org-b',
                projectId: PROJECT_A,
                serviceId: SERVICE_A,
                occurredAt: new Date(oldBase),
                message: 'other-tenant',
            })
        )

        const first = await execute(
            service.enforce({
                policyId: policy.id,
                trigger: 'manual',
                actorId: 'admin-1',
                batchSize: 2,
                maxBatches: 1,
            })
        )
        expect(first).toMatchObject({
            status: 'partial',
            trigger: 'manual',
            dryRun: false,
            eligible: 2,
            deleted: 2,
            archived: 0,
            batches: 1,
            actorId: 'admin-1',
        })
        expect(first.checkpoint).not.toBeNull()
        expect(first.cutoff).toBe(
            new Date(NOW.getTime() - 7 * DAY).toISOString()
        )
        expect(repository.logs.map((row) => row.message).sort()).toEqual(
            [
                'fresh',
                'old-2',
                'old-3',
                'old-4',
                'other-project',
                'other-tenant',
            ].sort()
        )
        const state = repository.states.get(
            retentionScopeKey({
                organizationId: 'org-a',
                projectId: PROJECT_A,
                serviceId: null,
            })
        )
        expect(state?.leaseOwner).toBeNull()
        expect(state?.cursorOccurredAt?.toISOString()).toBe(
            first.checkpoint?.cursorOccurredAt
        )
        expect(state?.cursorId).toBe(first.checkpoint?.cursorId)

        const second = await execute(
            service.enforce({
                policyId: policy.id,
                trigger: 'manual',
                actorId: 'admin-1',
                batchSize: 2,
                maxBatches: 5,
            })
        )
        expect(second).toMatchObject({
            status: 'succeeded',
            eligible: 3,
            deleted: 3,
            batches: 2,
            checkpoint: null,
        })
        expect(repository.logs.map((row) => row.message).sort()).toEqual(
            ['fresh', 'other-project', 'other-tenant'].sort()
        )
        expect(state?.cursorOccurredAt).toBeNull()
    })

    it('dry-run persists a dry_run row with estimate and deletes nothing', async () => {
        const { service, execute, repository } = setup()
        const policy = await execute(
            service.upsertPolicy({ retentionDays: 7 }, 'admin-1')
        )
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                message: 'abcd',
                occurredAt: new Date(NOW.getTime() - 10 * DAY),
            }),
            makeLog({
                organizationId: 'org-a',
                message: 'efgh',
                occurredAt: new Date(NOW.getTime() - 8 * DAY),
            }),
            makeLog({
                organizationId: 'org-a',
                message: 'fresh',
                occurredAt: new Date(NOW.getTime() - 1 * DAY),
            })
        )
        const run = await execute(
            service.enforce({
                policyId: policy.id,
                trigger: 'dry_run',
                dryRun: true,
                actorId: 'admin-1',
            })
        )
        expect(run).toMatchObject({
            trigger: 'dry_run',
            dryRun: true,
            status: 'succeeded',
            eligible: 2,
            eligibleBytes: 8,
            deleted: 0,
            archived: 0,
            batches: 0,
            checkpoint: null,
        })
        expect(repository.logs).toHaveLength(3)
        expect(repository.deleteBatches).toEqual([])
        // The dry run did not move the persisted checkpoint cursor.
        const state = repository.states.get(run.scopeKey)
        expect(state?.cursorId).toBeNull()
    })

    it('refuses archive-required policies when the sink is missing, persists refused run and deletes nothing', async () => {
        const { service, execute, failureOf, repository, archive } = setup()
        const policy = await execute(
            service.upsertPolicy(
                {
                    retentionDays: 7,
                    archiveBeforeDelete: true,
                },
                'admin-1'
            )
        )
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                occurredAt: new Date(NOW.getTime() - 10 * DAY),
            })
        )
        archive.available = false
        archive.detail = 'RUNTIME_LOG_ARCHIVE_DIR is not set.'
        const failure = await failureOf(
            service.enforce({
                policyId: policy.id,
                trigger: 'manual',
                actorId: 'admin-1',
            })
        )
        expect(failure).toBeInstanceOf(
            RuntimeLogRetentionArchiveUnavailableError
        )
        expect(failure).toMatchObject({
            _tag: 'RuntimeLogRetentionArchiveUnavailableError',
            dependency: 'runtime-log-archive-sink',
            manualPath:
                'Set RUNTIME_LOG_ARCHIVE_DIR to a writable directory and rerun enforcement, or disable archiveBeforeDelete on the policy.',
        })
        expect(repository.logs).toHaveLength(1)
        expect(repository.deleteBatches).toEqual([])
        expect(repository.runs).toHaveLength(1)
        const run = repository.runs[0]
        expect(run).toMatchObject({
            status: 'refused',
            deleted: 0,
            archived: 0,
            batches: 0,
            refusalCode: 'retention_archive_unavailable',
            dependency: 'runtime-log-archive-sink',
        })
        expect(run?.error).toContain('retention_archive_unavailable')
        expect(run?.error).toContain('runtime-log-archive-sink')
        expect(run?.error).toContain('Manual path:')
        expect(
            repository.states.get(run?.scopeKey ?? '')?.leaseOwner
        ).toBeNull()

        // Dry run still estimates without requiring the archive sink.
        const dry = await execute(
            service.enforce({
                policyId: policy.id,
                trigger: 'dry_run',
                dryRun: true,
            })
        )
        expect(dry).toMatchObject({
            status: 'succeeded',
            trigger: 'dry_run',
            eligible: 1,
            deleted: 0,
        })
    })

    it('archives before deleting and aborts a batch with no delete on archive write failure', async () => {
        const { service, execute, failureOf, repository, archive } = setup()
        const policy = await execute(
            service.upsertPolicy(
                {
                    retentionDays: 7,
                    archiveBeforeDelete: true,
                },
                'admin-1'
            )
        )
        for (let index = 0; index < 3; index += 1) {
            repository.logs.push(
                makeLog({
                    organizationId: 'org-a',
                    occurredAt: new Date(NOW.getTime() - (10 - index) * DAY),
                    message: `old-${String(index)}`,
                })
            )
        }
        const success = await execute(
            service.enforce({
                policyId: policy.id,
                trigger: 'manual',
                batchSize: 2,
                maxBatches: 5,
            })
        )
        expect(success).toMatchObject({
            status: 'succeeded',
            deleted: 3,
            archived: 3,
            batches: 2,
        })
        expect(archive.appended.map((batch) => batch.length)).toEqual([2, 1])
        expect(repository.logs).toHaveLength(0)
        expect(repository.events.indexOf('archive:2')).toBeLessThan(
            repository.events.indexOf('delete:2')
        )

        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                occurredAt: new Date(NOW.getTime() - 20 * DAY),
                message: 'will-fail',
            })
        )
        archive.failOnWriteCall = archive.writeCalls + 1
        const failure = await failureOf(
            service.enforce({
                policyId: policy.id,
                trigger: 'manual',
                batchSize: 5,
            })
        )
        expect(failure).toMatchObject({
            _tag: 'RuntimeLogRetentionArchiveUnavailableError',
            dependency: 'runtime-log-archive-sink',
        })
        expect(repository.logs.map((row) => row.message)).toEqual(['will-fail'])
        const failedRun = repository.runs[repository.runs.length - 1]
        expect(failedRun).toMatchObject({
            status: 'failed',
            deleted: 0,
            archived: 0,
            batches: 0,
            refusalCode: 'retention_archive_unavailable',
            dependency: 'runtime-log-archive-sink',
        })
        expect(failedRun?.error).toContain('archive disk full')
    })

    it('trims maxEntries and maxBytes oldest-first within the selected scope', async () => {
        const { service, execute, repository } = setup()
        const entriesPolicy = await execute(
            service.upsertPolicy(
                { projectId: PROJECT_A, maxEntries: 2 },
                'admin-1'
            )
        )
        const bytesPolicy = await execute(
            service.upsertPolicy(
                { projectId: PROJECT_B, maxBytes: 8 },
                'admin-1'
            )
        )
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_A,
                occurredAt: new Date(NOW.getTime() - 5 * DAY),
                message: 'one',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_A,
                occurredAt: new Date(NOW.getTime() - 4 * DAY),
                message: 'two',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_A,
                occurredAt: new Date(NOW.getTime() - 3 * DAY),
                message: 'three',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_A,
                occurredAt: new Date(NOW.getTime() - 2 * DAY),
                message: 'four',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_B,
                occurredAt: new Date(NOW.getTime() - 5 * DAY),
                message: 'aaaa',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_B,
                occurredAt: new Date(NOW.getTime() - 4 * DAY),
                message: 'bbbb',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_B,
                occurredAt: new Date(NOW.getTime() - 3 * DAY),
                message: 'cccc',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_B,
                occurredAt: new Date(NOW.getTime() - 2 * DAY),
                message: 'dddd',
            })
        )
        const entriesRun = await execute(
            service.enforce({
                policyId: entriesPolicy.id,
                trigger: 'manual',
                batchSize: 10,
            })
        )
        expect(entriesRun).toMatchObject({
            status: 'succeeded',
            deleted: 2,
            archived: 0,
        })
        expect(
            repository.logs
                .filter((row) => row.projectId === PROJECT_A)
                .map((row) => row.message)
        ).toEqual(['three', 'four'])

        const bytesRun = await execute(
            service.enforce({
                policyId: bytesPolicy.id,
                trigger: 'manual',
                batchSize: 10,
            })
        )
        expect(bytesRun).toMatchObject({
            status: 'succeeded',
            deleted: 2,
            archived: 0,
        })
        expect(
            repository.logs
                .filter((row) => row.projectId === PROJECT_B)
                .map((row) => row.message)
        ).toEqual(['cccc', 'dddd'])
    })

    it('excludes narrower policies (including disabled ones) from broader policy runs', async () => {
        const { service, execute, repository } = setup()
        const orgPolicy = await execute(
            service.upsertPolicy({ retentionDays: 7 }, 'admin-1')
        )
        await execute(
            service.upsertPolicy(
                {
                    projectId: PROJECT_A,
                    retentionDays: 7,
                    enabled: false,
                },
                'admin-1'
            )
        )
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_A,
                occurredAt: new Date(NOW.getTime() - 10 * DAY),
                message: 'parked-project',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_B,
                occurredAt: new Date(NOW.getTime() - 10 * DAY),
                message: 'deleted',
            })
        )
        const run = await execute(
            service.enforce({ policyId: orgPolicy.id, trigger: 'manual' })
        )
        expect(run).toMatchObject({ status: 'succeeded', deleted: 1 })
        expect(repository.logs.map((row) => row.message)).toEqual([
            'parked-project',
        ])
    })

    it('records a disabled policy as a parked no-op, invalid stored rows fail closed with zero delete', async () => {
        const { service, execute, failureOf, repository } = setup()
        const disabled = await execute(
            service.upsertPolicy(
                { retentionDays: 7, enabled: false },
                'admin-1'
            )
        )
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                occurredAt: new Date(NOW.getTime() - 10 * DAY),
            })
        )
        const parked = await execute(
            service.enforce({ policyId: disabled.id, trigger: 'manual' })
        )
        expect(parked).toMatchObject({
            status: 'succeeded',
            deleted: 0,
            eligible: 0,
            cutoff: null,
        })
        expect(repository.logs).toHaveLength(1)

        // Tamper with a stored row to simulate a legacy/invalid value that
        // bypassed the database CHECK.
        const seededPolicy = repository.policies[0]
        if (seededPolicy === undefined) {
            throw new Error('expected a seeded retention policy')
        }
        repository.policies.push({
            ...seededPolicy,
            id: '99999999-9999-4999-8999-999999999999',
            scopeKey: 'org-a|' + PROJECT_A + '|',
            projectId: PROJECT_A,
            enabled: true,
            retentionDays: 0,
        })
        const failure = await failureOf(
            service.enforce({
                policyId: '99999999-9999-4999-8999-999999999999',
                trigger: 'manual',
            })
        )
        expect(failure).toBeInstanceOf(RuntimeLogRetentionPolicyInvalidError)
        expect(failure).toMatchObject({
            _tag: 'RuntimeLogRetentionPolicyInvalidError',
        })
        expect(repository.logs).toHaveLength(1)
        const failed = repository.runs[repository.runs.length - 1]
        expect(failed).toMatchObject({
            status: 'failed',
            deleted: 0,
            refusalCode: 'retention_policy_invalid',
        })
    })

    it('refuses concurrent runs with typed conflict and takes over stale leases', async () => {
        const { service, execute, failureOf, repository, clock } = setup({
            leaseOwner: 'owner-1',
        })
        const policy = await execute(
            service.upsertPolicy({ retentionDays: 7 }, 'admin-1')
        )
        const scopeKey = retentionScopeKey({
            organizationId: 'org-a',
            projectId: null,
            serviceId: null,
        })
        repository.states.set(scopeKey, {
            scopeKey,
            organizationId: 'org-a',
            projectId: null,
            serviceId: null,
            leaseOwner: 'other-worker',
            leaseExpiresAt: new Date(NOW.getTime() + 60_000),
            cursorOccurredAt: null,
            cursorId: null,
            updatedAt: NOW,
        })
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                occurredAt: new Date(NOW.getTime() - 10 * DAY),
            })
        )
        const conflict = await failureOf(
            service.enforce({ policyId: policy.id, trigger: 'manual' })
        )
        expect(conflict).toBeInstanceOf(RuntimeLogRetentionRunInProgressError)
        expect(conflict).toMatchObject({
            _tag: 'RuntimeLogRetentionRunInProgressError',
            scopeKey,
            leaseOwner: 'other-worker',
        })
        expect(repository.logs).toHaveLength(1)
        expect(repository.runs).toHaveLength(0)

        clock.now = new Date(NOW.getTime() + 2 * 60_000)
        const takeover = await execute(
            service.enforce({ policyId: policy.id, trigger: 'manual' })
        )
        expect(takeover).toMatchObject({ status: 'succeeded', deleted: 1 })
        expect(repository.states.get(scopeKey)?.leaseOwner).toBeNull()
    })

    it('runs scheduled enforcement across enabled policies and worker.tick is bounded', async () => {
        const { service, execute, repository } = setup()
        await execute(
            service.upsertPolicy({ retentionDays: 7 }, 'admin-1'),
            'org-a'
        )
        await execute(
            service.upsertPolicy(
                { projectId: PROJECT_A, retentionDays: 7 },
                'admin-1'
            ),
            'org-b'
        )
        await execute(
            service.upsertPolicy(
                { projectId: PROJECT_B, retentionDays: 7, enabled: false },
                'admin-1'
            ),
            'org-b'
        )
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                occurredAt: new Date(NOW.getTime() - 10 * DAY),
            }),
            makeLog({
                organizationId: 'org-b',
                projectId: PROJECT_A,
                occurredAt: new Date(NOW.getTime() - 10 * DAY),
            }),
            makeLog({
                organizationId: 'org-b',
                projectId: PROJECT_B,
                occurredAt: new Date(NOW.getTime() - 10 * DAY),
            })
        )
        const worker = new RuntimeLogRetentionWorker.live({
            intervalMs: 60_000,
        })
        const ticked = await execute(
            worker
                .tick()
                .pipe(
                    Effect.provideService(
                        RuntimeLogRetentionService,
                        service as never
                    )
                )
        )
        expect(ticked.runs).toHaveLength(2)
        expect(ticked.runs.every((run) => run.trigger === 'scheduled')).toBe(
            true
        )
        expect(repository.logs.map((row) => row.organizationId)).toEqual([
            'org-b',
        ])
        expect(repository.runs).toHaveLength(2)
    })
})

describe('runtime-log retention audit regressions', () => {
    it('preserves NULL project/service rows and excludes narrower scopes in estimate, caps and delete', async () => {
        const { service, execute, repository } = setup()
        await execute(service.upsertPolicy({ maxEntries: 1 }, 'admin-1'))
        await execute(
            service.upsertPolicy(
                {
                    projectId: PROJECT_A,
                    maxEntries: 1,
                    enabled: false,
                },
                'admin-1'
            )
        )
        await execute(
            service.upsertPolicy(
                {
                    serviceId: SERVICE_A,
                    maxEntries: 1,
                    enabled: false,
                },
                'admin-1'
            )
        )
        const old = (days: number) => new Date(NOW.getTime() - days * DAY)
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                projectId: null,
                serviceId: null,
                occurredAt: old(10),
                message: 'aaaa',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_A,
                serviceId: null,
                occurredAt: old(9),
                message: 'bbbb',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: null,
                serviceId: SERVICE_A,
                occurredAt: old(8),
                message: 'cccc',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_B,
                serviceId: SERVICE_A,
                occurredAt: old(7),
                message: 'dddd',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_B,
                serviceId: null,
                occurredAt: old(5),
                message: 'eeee',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: null,
                serviceId: null,
                occurredAt: old(2),
                message: 'ffff',
            })
        )

        const dry = await execute(
            service.enforce({
                trigger: 'dry_run',
                dryRun: true,
            })
        )
        expect(dry).toMatchObject({
            trigger: 'dry_run',
            status: 'succeeded',
            eligible: 2,
            deleted: 0,
            archived: 0,
            batches: 0,
        })
        expect(repository.logs).toHaveLength(6)

        const run = await execute(
            service.enforce({
                trigger: 'manual',
                batchSize: 10,
            })
        )
        expect(run).toMatchObject({
            status: 'succeeded',
            deleted: 2,
            archived: 0,
            batches: 1,
        })
        expect(repository.logs.map((row) => row.message).sort()).toEqual(
            ['bbbb', 'cccc', 'dddd', 'ffff'].sort()
        )
    })

    it('applies maxBytes with a narrower service exclusion while preserving null-service rows', async () => {
        const { service, execute, repository } = setup()
        const PROJECT_C = '55555555-5555-4555-8555-555555555555'
        const SERVICE_C = '66666666-6666-4666-8666-666666666666'
        const projectPolicy = await execute(
            service.upsertPolicy(
                { projectId: PROJECT_C, maxBytes: 8 },
                'admin-1'
            )
        )
        await execute(
            service.upsertPolicy(
                {
                    projectId: PROJECT_C,
                    serviceId: SERVICE_C,
                    maxBytes: 1,
                    enabled: false,
                },
                'admin-1'
            )
        )
        const old = (days: number) => new Date(NOW.getTime() - days * DAY)
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_C,
                serviceId: null,
                occurredAt: old(10),
                message: 'aaaa',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_C,
                serviceId: SERVICE_C,
                occurredAt: old(9),
                message: 'zzzz',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_C,
                serviceId: null,
                occurredAt: old(8),
                message: 'bbbb',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_C,
                serviceId: null,
                occurredAt: old(7),
                message: 'cccc',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_B,
                serviceId: null,
                occurredAt: old(6),
                message: 'qqqq',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: null,
                serviceId: null,
                occurredAt: old(5),
                message: 'rrrr',
            })
        )
        const dry = await execute(
            service.enforce({
                policyId: projectPolicy.id,
                trigger: 'dry_run',
                dryRun: true,
            })
        )
        expect(dry).toMatchObject({
            status: 'succeeded',
            eligible: 1,
            eligibleBytes: 4,
            deleted: 0,
        })
        expect(repository.logs).toHaveLength(6)

        const run = await execute(
            service.enforce({
                policyId: projectPolicy.id,
                trigger: 'manual',
                batchSize: 10,
            })
        )
        expect(run).toMatchObject({
            status: 'succeeded',
            deleted: 1,
            archived: 0,
        })
        expect(
            repository.logs
                .filter((row) => row.projectId === PROJECT_C)
                .map((row) => row.message)
        ).toEqual(['zzzz', 'bbbb', 'cccc'])
        expect(repository.logs.map((row) => row.message).sort()).toEqual(
            ['bbbb', 'cccc', 'qqqq', 'rrrr', 'zzzz'].sort()
        )
    })

    it('applies service scope to rows with NULL project while keeping NULL service rows out of scope', async () => {
        const { service, execute, repository } = setup()
        const SERVICE_D = '77777777-7777-4777-8777-777777777777'
        const servicePolicy = await execute(
            service.upsertPolicy(
                { serviceId: SERVICE_D, retentionDays: 7 },
                'admin-1'
            )
        )
        const old = (days: number) => new Date(NOW.getTime() - days * DAY)
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                projectId: null,
                serviceId: SERVICE_D,
                occurredAt: old(10),
                message: 'service-null-project',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: PROJECT_B,
                serviceId: SERVICE_D,
                occurredAt: old(10),
                message: 'service-project',
            }),
            makeLog({
                organizationId: 'org-a',
                projectId: null,
                serviceId: null,
                occurredAt: old(10),
                message: 'null-service',
            })
        )
        const run = await execute(
            service.enforce({
                policyId: servicePolicy.id,
                trigger: 'manual',
                batchSize: 10,
            })
        )
        expect(run).toMatchObject({ status: 'succeeded', deleted: 2 })
        expect(repository.logs.map((row) => row.message)).toEqual([
            'null-service',
        ])
    })

    it('aborts after lease loss at checkpoint write and records a failed lease_lost run', async () => {
        const { service, execute, failureOf, repository } = setup({
            leaseOwner: 'owner-1',
        })
        const policy = await execute(
            service.upsertPolicy({ retentionDays: 7 }, 'admin-1')
        )
        for (let index = 0; index < 3; index += 1) {
            repository.logs.push(
                makeLog({
                    organizationId: 'org-a',
                    occurredAt: new Date(
                        NOW.getTime() - 10 * DAY + index * 1000
                    ),
                    message: `old-${String(index)}`,
                })
            )
        }
        const scopeKey = retentionScopeKey({
            organizationId: 'org-a',
            projectId: null,
            serviceId: null,
        })
        repository.onWriteCheckpoint = (state) => {
            repository.onWriteCheckpoint = null
            if (state !== undefined) state.leaseOwner = 'other-worker'
        }
        const failure = await failureOf(
            service.enforce({
                policyId: policy.id,
                trigger: 'manual',
                batchSize: 1,
                maxBatches: 10,
            })
        )
        expect(failure).toBeInstanceOf(RuntimeLogRetentionLeaseLostError)
        expect(failure).toMatchObject({
            _tag: 'RuntimeLogRetentionLeaseLostError',
            scopeKey,
        })
        expect(repository.deleteBatches).toHaveLength(1)
        expect(repository.logs.map((row) => row.message)).toEqual([
            'old-1',
            'old-2',
        ])
        const run = repository.runs[0]
        expect(run).toMatchObject({
            status: 'failed',
            refusalCode: 'retention_lease_lost',
            deleted: 1,
            batches: 1,
        })
        expect(run?.error).toContain('retention_lease_lost')
        expect(repository.states.get(scopeKey)?.leaseOwner).toBe('other-worker')
        expect(repository.states.get(scopeKey)?.cursorId).toBeNull()
    })

    it('aborts before delete when lease renewal finds another owner', async () => {
        const { service, execute, failureOf, repository } = setup({
            leaseOwner: 'owner-1',
        })
        const policy = await execute(
            service.upsertPolicy({ retentionDays: 7 }, 'admin-1')
        )
        repository.logs.push(
            makeLog({
                organizationId: 'org-a',
                occurredAt: new Date(NOW.getTime() - 10 * DAY),
                message: 'keep-me',
            })
        )
        const scopeKey = retentionScopeKey({
            organizationId: 'org-a',
            projectId: null,
            serviceId: null,
        })
        let renewCalls = 0
        repository.onRenewLease = (state) => {
            renewCalls += 1
            if (renewCalls === 2 && state !== undefined) {
                state.leaseOwner = 'other-worker'
            }
        }
        const failure = await failureOf(
            service.enforce({ policyId: policy.id, trigger: 'manual' })
        )
        expect(failure).toBeInstanceOf(RuntimeLogRetentionLeaseLostError)
        expect(repository.deleteBatches).toEqual([])
        expect(repository.logs.map((row) => row.message)).toEqual(['keep-me'])
        const run = repository.runs[0]
        expect(run).toMatchObject({
            status: 'failed',
            refusalCode: 'retention_lease_lost',
            deleted: 0,
            batches: 0,
        })
        expect(repository.states.get(scopeKey)?.leaseOwner).toBe('other-worker')
    })

    it('releases the lease and records failed state on createRun, dry-run estimate and finishRun failures', async () => {
        const scopeKey = retentionScopeKey({
            organizationId: 'org-a',
            projectId: null,
            serviceId: null,
        })

        // createRun fails before a run row exists: lease still released.
        {
            const { service, execute, repository, exitOf } = setup({
                leaseOwner: 'owner-1',
            })
            const policy = await execute(
                service.upsertPolicy({ retentionDays: 7 }, 'admin-1')
            )
            repository.createRunDefect = new Error('create boom')
            const exit = await exitOf(
                service.enforce({ policyId: policy.id, trigger: 'manual' })
            )
            expect(Exit.isFailure(exit)).toBe(true)
            expect(repository.runs).toEqual([])
            expect(repository.states.get(scopeKey)?.leaseOwner).toBeNull()
        }

        // dry-run estimate failure after the running row exists: failed row + released lease.
        {
            const { service, execute, repository, exitOf } = setup({
                leaseOwner: 'owner-1',
            })
            const policy = await execute(
                service.upsertPolicy({ retentionDays: 7 }, 'admin-1')
            )
            repository.logs.push(
                makeLog({
                    organizationId: 'org-a',
                    occurredAt: new Date(NOW.getTime() - 10 * DAY),
                })
            )
            repository.measureScopeDefect = new Error('measure boom')
            const exit = await exitOf(
                service.enforce({
                    policyId: policy.id,
                    trigger: 'dry_run',
                    dryRun: true,
                })
            )
            expect(Exit.isFailure(exit)).toBe(true)
            expect(repository.logs).toHaveLength(1)
            expect(repository.runs).toHaveLength(1)
            expect(repository.runs[0]).toMatchObject({
                status: 'failed',
                deleted: 0,
                batches: 0,
            })
            expect(repository.runs[0]?.error).toContain('measure boom')
            expect(repository.states.get(scopeKey)?.leaseOwner).toBeNull()
        }

        // success finishRun fails once: fallback failed row is persisted, lease released.
        {
            const { service, execute, repository, exitOf } = setup({
                leaseOwner: 'owner-1',
            })
            const policy = await execute(
                service.upsertPolicy({ retentionDays: 7 }, 'admin-1')
            )
            repository.logs.push(
                makeLog({
                    organizationId: 'org-a',
                    occurredAt: new Date(NOW.getTime() - 10 * DAY),
                })
            )
            repository.finishRunFailures.push(new Error('finish boom'))
            const exit = await exitOf(
                service.enforce({ policyId: policy.id, trigger: 'manual' })
            )
            expect(Exit.isFailure(exit)).toBe(true)
            expect(repository.runs).toHaveLength(1)
            expect(repository.runs[0]).toMatchObject({
                status: 'failed',
                refusalCode: 'retention_run_finalize_failed',
            })
            expect(repository.runs[0]?.error).toContain('finish boom')
            expect(repository.states.get(scopeKey)?.leaseOwner).toBeNull()
        }
    })

    it('rotates scheduled enforcement beyond the first 100 enabled policies', async () => {
        const { service, execute, repository, clock } = setup()
        for (let index = 0; index < 105; index += 1) {
            const projectId = `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
            await execute(
                service.upsertPolicy({ projectId, retentionDays: 7 }, 'admin-1')
            )
        }
        const first = await execute(service.enforceScheduled())
        expect(first.runs).toHaveLength(100)
        const ranFirst = new Set(
            repository.runs
                .map((run) => run.policyId)
                .filter((id): id is string => id !== null)
        )
        expect(ranFirst.size).toBe(100)
        const notYetRun = repository.policies
            .filter((policy) => !ranFirst.has(policy.id))
            .map((policy) => policy.id)
        expect(notYetRun).toHaveLength(5)

        clock.now = new Date(NOW.getTime() + 60_000)
        const second = await execute(service.enforceScheduled())
        expect(second.runs).toHaveLength(100)
        const ranSecond = new Set(
            second.runs
                .map((run) => run.policyId)
                .filter((id): id is string => id !== null)
        )
        for (const policyId of notYetRun) {
            expect(ranSecond.has(policyId)).toBe(true)
        }
        const allRun = new Set(
            repository.runs
                .map((run) => run.policyId)
                .filter((id): id is string => id !== null)
        )
        expect(allRun.size).toBe(105)
    })
})

describe('runtime-log retention worker interval parsing', () => {
    it('defaults invalid/missing values and raises parseable values to the floor', async () => {
        const { readRuntimeLogRetentionIntervalMs } =
            await import('./retention.worker')
        expect(readRuntimeLogRetentionIntervalMs({})).toBe(3_600_000)
        expect(
            readRuntimeLogRetentionIntervalMs({
                RUNTIME_LOG_RETENTION_INTERVAL_MS: 'nope',
            })
        ).toBe(3_600_000)
        expect(
            readRuntimeLogRetentionIntervalMs({
                RUNTIME_LOG_RETENTION_INTERVAL_MS: '1000',
            })
        ).toBe(60_000)
        expect(
            readRuntimeLogRetentionIntervalMs({
                RUNTIME_LOG_RETENTION_INTERVAL_MS: '120000',
            })
        ).toBe(120_000)
    })
})
