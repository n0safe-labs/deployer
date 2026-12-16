import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { runtimeAppProcedureIds } from '@deployer/bff-contracts/modules/runtime-app'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeAppPolicyRepository,
    type RuntimeAppPolicyFilter,
    type RuntimeAppPolicyRepositoryShape,
} from '../repositories/runtime-app-policy.repository'

import { RuntimeAppPolicyService } from './runtime-app-policy.service'

import type {
    NewRuntimeAppPolicyRecord,
    RuntimeAppPolicyPatch,
    RuntimeAppPolicyRecord,
} from '../runtime-app.model'

function procedureId(index: number): string {
    const id = runtimeAppProcedureIds[index]
    if (id === undefined)
        throw new Error('runtime procedure catalogue is empty')
    return id
}

const POLICY_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const DEPLOYMENT_ID = '33333333-3333-4333-8333-333333333333'
const ORG = currentOrganizationId()

const record = (
    overrides: Partial<RuntimeAppPolicyRecord> = {}
): RuntimeAppPolicyRecord => ({
    id: POLICY_ID,
    organizationId: ORG,
    scopeKind: 'organization',
    scopeRef: ORG,
    projectId: null,
    deploymentId: null,
    allowedFeatures: ['identity', 'discovery'],
    deniedProcedures: [],
    allowedScopes: ['identity', 'discovery'],
    revision: 1,
    updatedBy: 'user-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
})

/** In-memory repository with the same optimistic-concurrency semantics as the SQL. */
function makeRepository(
    seed: readonly RuntimeAppPolicyRecord[] = [],
    targets: {
        readonly projects?: Record<string, string>
        readonly deployments?: Record<string, string>
    } = {}
) {
    const rows: RuntimeAppPolicyRecord[] = [...seed]
    const projects = targets.projects ?? {}
    const deployments = targets.deployments ?? {}

    const insert = vi.fn(
        (
            input: NewRuntimeAppPolicyRecord
        ): Effect.Effect<RuntimeAppPolicyRecord> => {
            const inserted = record({
                id: '44444444-4444-4444-8444-444444444444',
                organizationId: ORG,
                scopeKind: input.scopeKind,
                scopeRef: input.scopeRef,
                projectId: input.projectId,
                deploymentId: input.deploymentId,
                allowedFeatures: input.allowedFeatures,
                deniedProcedures: input.deniedProcedures,
                allowedScopes: input.allowedScopes,
                revision: 1,
                updatedBy: input.updatedBy,
            })
            rows.push(inserted)
            return Effect.succeed(inserted)
        }
    )

    const update = vi.fn(
        (
            id: string,
            patch: RuntimeAppPolicyPatch,
            expectedRevision: number
        ): Effect.Effect<RuntimeAppPolicyRecord | null> => {
            const index = rows.findIndex((candidate) => candidate.id === id)
            const current = rows[index]
            if (current === undefined) return Effect.succeed(null)
            if (current.revision !== expectedRevision) {
                return Effect.succeed(null)
            }
            const next: RuntimeAppPolicyRecord = {
                ...current,
                ...(patch.allowedFeatures === undefined
                    ? {}
                    : { allowedFeatures: patch.allowedFeatures }),
                ...(patch.deniedProcedures === undefined
                    ? {}
                    : { deniedProcedures: patch.deniedProcedures }),
                ...(patch.allowedScopes === undefined
                    ? {}
                    : { allowedScopes: patch.allowedScopes }),
                ...(patch.updatedBy === undefined
                    ? {}
                    : { updatedBy: patch.updatedBy }),
                revision: current.revision + 1,
                updatedAt: '2026-12-02T00:00:00.000Z',
            }
            rows[index] = next
            return Effect.succeed(next)
        }
    )

    const remove = vi.fn(
        (id: string, expectedRevision: number): Effect.Effect<boolean> => {
            const index = rows.findIndex((candidate) => candidate.id === id)
            const current = rows[index]
            if (current === undefined) return Effect.succeed(false)
            if (current.revision !== expectedRevision) {
                return Effect.succeed(false)
            }
            rows.splice(index, 1)
            return Effect.succeed(true)
        }
    )

    const matches = (
        candidate: RuntimeAppPolicyRecord,
        filter: RuntimeAppPolicyFilter
    ) =>
        (filter.scopeKind === undefined ||
            candidate.scopeKind === filter.scopeKind) &&
        (filter.projectId === undefined ||
            candidate.projectId === filter.projectId) &&
        (filter.deploymentId === undefined ||
            candidate.deploymentId === filter.deploymentId)

    const repository: RuntimeAppPolicyRepositoryShape = {
        list: vi.fn((filter: RuntimeAppPolicyFilter) =>
            Effect.succeed(
                rows.filter((candidate) => matches(candidate, filter))
            )
        ),
        findById: vi.fn((id: string) =>
            Effect.succeed(
                rows.find((candidate) => candidate.id === id) ?? null
            )
        ),
        findByScope: vi.fn((scopeKind, scopeRef) =>
            Effect.succeed(
                rows.find(
                    (candidate) =>
                        candidate.scopeKind === scopeKind &&
                        candidate.scopeRef === scopeRef
                ) ?? null
            )
        ),
        findProjectOrganization: vi.fn((projectId: string) =>
            Effect.succeed(projects[projectId] ?? null)
        ),
        findDeploymentOrganization: vi.fn((deploymentId: string) =>
            Effect.succeed(deployments[deploymentId] ?? null)
        ),
        insert,
        update,
        remove,
    }

    return { repository, rows, insert, update, remove }
}

function makeService(repository: RuntimeAppPolicyRepositoryShape) {
    const service = new RuntimeAppPolicyService.live()
    const run = <A, E>(
        effect: Effect.Effect<A, E, RuntimeAppPolicyRepository | DatabasePort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    RuntimeAppPolicyRepository,
                    repository as never
                ),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
        )
    return { service, run }
}

describe('RuntimeAppPolicyService.create', () => {
    it('stamps the tenant organization scope and the operator as updatedBy', async () => {
        const { repository, insert } = makeRepository()
        const { service, run } = makeService(repository)
        const procedure = procedureId(0)

        const created = await run(
            service.create('user-1', {
                scopeKind: 'organization',
                projectId: null,
                deploymentId: null,
                allowedFeatures: ['identity', 'logs'],
                deniedProcedures: [procedure],
                allowedScopes: ['identity', 'logs.read'],
            })
        )

        expect(created.scopeRef).toBe(ORG)
        expect(created.organizationId).toBe(ORG)
        expect(created.revision).toBe(1)
        expect(created.updatedBy).toBe('user-1')
        expect(created.deniedProcedures).toEqual([procedure])
        expect(insert).toHaveBeenCalledTimes(1)
    })

    it('derives a project scope ref and verifies the project belongs to the tenant', async () => {
        const { repository } = makeRepository([], {
            projects: { [PROJECT_ID]: ORG },
        })
        const { service, run } = makeService(repository)

        const created = await run(
            service.create('user-1', {
                scopeKind: 'project',
                projectId: PROJECT_ID,
                deploymentId: null,
                allowedFeatures: ['discovery'],
                deniedProcedures: [],
                allowedScopes: ['discovery'],
            })
        )

        expect(created.scopeKind).toBe('project')
        expect(created.scopeRef).toBe(PROJECT_ID)
        expect(created.projectId).toBe(PROJECT_ID)
        expect(created.deploymentId).toBeNull()
    })

    it('refuses a project owned by another organization', async () => {
        const { repository, insert } = makeRepository([], {
            projects: { [PROJECT_ID]: 'another-org' },
        })
        const { service, run } = makeService(repository)

        await expect(
            run(
                service.create('user-1', {
                    scopeKind: 'project',
                    projectId: PROJECT_ID,
                    deploymentId: null,
                    allowedFeatures: ['discovery'],
                    deniedProcedures: [],
                    allowedScopes: ['discovery'],
                })
            )
        ).rejects.toMatchObject({ _tag: 'RuntimeAppPolicyInvalidError' })
        expect(insert).not.toHaveBeenCalled()
    })

    it('refuses unknown features, scopes and procedures', async () => {
        const { repository, insert } = makeRepository()
        const { service, run } = makeService(repository)

        await expect(
            run(
                service.create('user-1', {
                    scopeKind: 'organization',
                    projectId: null,
                    deploymentId: null,
                    allowedFeatures: ['not-a-feature' as never],
                    deniedProcedures: ['not.a.procedure'],
                    allowedScopes: ['not-a-scope' as never],
                })
            )
        ).rejects.toMatchObject({ _tag: 'RuntimeAppPolicyInvalidError' })
        expect(insert).not.toHaveBeenCalled()
    })

    it('refuses a duplicate policy at the same scope', async () => {
        const { repository, insert } = makeRepository([record()])
        const { service, run } = makeService(repository)

        await expect(
            run(
                service.create('user-1', {
                    scopeKind: 'organization',
                    projectId: null,
                    deploymentId: null,
                    allowedFeatures: ['identity'],
                    deniedProcedures: [],
                    allowedScopes: ['identity'],
                })
            )
        ).rejects.toMatchObject({ _tag: 'RuntimeAppPolicyScopeTakenError' })
        expect(insert).not.toHaveBeenCalled()
    })

    it('refuses a deployment target missing from the tenant', async () => {
        const { repository, insert } = makeRepository()
        const { service, run } = makeService(repository)

        await expect(
            run(
                service.create('user-1', {
                    scopeKind: 'deployment',
                    projectId: null,
                    deploymentId: DEPLOYMENT_ID,
                    allowedFeatures: ['logs'],
                    deniedProcedures: [],
                    allowedScopes: ['logs.read'],
                })
            )
        ).rejects.toMatchObject({ _tag: 'RuntimeAppPolicyInvalidError' })
        expect(insert).not.toHaveBeenCalled()
    })
})

describe('RuntimeAppPolicyService.update', () => {
    it('refuses a stale revision instead of overwriting', async () => {
        const { repository, update } = makeRepository([record()])
        const { service, run } = makeService(repository)

        await expect(
            run(
                service.update('user-2', POLICY_ID, {
                    allowedFeatures: ['identity'],
                    revision: 9,
                })
            )
        ).rejects.toMatchObject({ _tag: 'RuntimeAppPolicyStaleError' })
        expect(update).toHaveBeenCalledWith(
            POLICY_ID,
            expect.objectContaining({ updatedBy: 'user-2' }),
            9
        )
    })

    it('increments the revision and records the editor', async () => {
        const { repository } = makeRepository([record()])
        const { service, run } = makeService(repository)

        const updated = await run(
            service.update('user-2', POLICY_ID, {
                allowedFeatures: ['identity'],
                deniedProcedures: [procedureId(0)],
                revision: 1,
            })
        )

        expect(updated.revision).toBe(2)
        expect(updated.updatedBy).toBe('user-2')
        expect(updated.allowedFeatures).toEqual(['identity'])
    })

    it('refuses an unknown policy id', async () => {
        const { repository } = makeRepository()
        const { service, run } = makeService(repository)

        await expect(
            run(
                service.update('user-2', POLICY_ID, {
                    allowedScopes: ['identity'],
                    revision: 1,
                })
            )
        ).rejects.toMatchObject({ _tag: 'RuntimeAppPolicyNotFoundError' })
    })
})

describe('RuntimeAppPolicyService.remove', () => {
    it('deletes the policy when the revision is current', async () => {
        const { repository, rows } = makeRepository([record()])
        const { service, run } = makeService(repository)

        const result = await run(service.remove(POLICY_ID, 1))

        expect(result).toEqual({ deleted: true })
        expect(rows).toHaveLength(0)
    })

    it('refuses a stale delete and leaves the row', async () => {
        const { repository, rows } = makeRepository([record()])
        const { service, run } = makeService(repository)

        await expect(run(service.remove(POLICY_ID, 9))).rejects.toMatchObject({
            _tag: 'RuntimeAppPolicyStaleError',
        })
        expect(rows).toHaveLength(1)
    })
})

describe('RuntimeAppPolicyService.list', () => {
    it('passes the scope filter through to the repository', async () => {
        const projectPolicy = record({
            scopeKind: 'project',
            scopeRef: PROJECT_ID,
            projectId: PROJECT_ID,
        })
        const { repository } = makeRepository([record(), projectPolicy])
        const { service, run } = makeService(repository)

        const result = await run(service.list({ projectId: PROJECT_ID }))

        expect(result.policies).toHaveLength(1)
        expect(result.policies[0]?.scopeRef).toBe(PROJECT_ID)
    })
})
