import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    EdgeFunctionDeploymentRow,
    EdgeFunctionRow,
    EdgeFunctionVersionRow,
} from '@deployer/nest-schema/global/runtime/edge-function'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import {
    EdgeFunctionProviderPort,
    type EdgeProviderOutcome,
    type EdgeFunctionProviderShape,
} from '../edge.provider'
import { EdgeFunctionRepository } from '../repositories/edge-function.repository'

import { EdgeFunctionService } from './edge-function.service'

/**
 * The deploy/rollback rules that matter to an operator:
 *
 *  - a refused or failed attempt never advances `deployed_version`;
 *  - a rollback validates its target BEFORE the provider is called;
 *  - the ledger records the typed outcome of every attempt.
 */

const AT = new Date('2026-12-09T12:00:00.000Z')

const row = (overrides: Partial<EdgeFunctionRow> = {}): EdgeFunctionRow => ({
    id: '11111111-1111-4111-8111-111111111111',
    organizationId: '00000000-0000-0000-0000-000000000001',
    projectId: '22222222-2222-4222-8222-222222222222',
    serviceId: null,
    name: 'handler',
    slug: 'handler',
    runtime: 'javascript',
    route: '/handler',
    domain: 'api.example.com',
    sourceKind: 'inline',
    source: 'export default {}',
    envRefs: [],
    version: 3,
    deployedVersion: 2,
    deployedAt: AT,
    rowVersion: 4,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
})

const versionRow = (source: EdgeFunctionRow): EdgeFunctionVersionRow => ({
    id: '33333333-3333-4333-8333-333333333333',
    functionId: source.id,
    version: source.version,
    runtime: source.runtime,
    route: source.route,
    domain: source.domain,
    sourceKind: source.sourceKind,
    source: source.source,
    envRefs: source.envRefs,
    createdBy: 'user-1',
    createdAt: AT,
})

function harness(
    options: {
        readonly fn?: EdgeFunctionRow
        readonly outcome?: EdgeProviderOutcome
        readonly deployed?: readonly number[]
        readonly snapshots?: readonly EdgeFunctionVersionRow[]
    } = {}
) {
    let current = options.fn ?? row()
    const deployments: EdgeFunctionDeploymentRow[] = []
    const markDeployed = vi.fn((_id: string, version: number, at: Date) => {
        current = { ...current, deployedVersion: version, deployedAt: at }
        return Effect.succeed(undefined)
    })
    const repository = {
        find: vi.fn(() => Effect.succeed(current)),
        findVersion: vi.fn((_id: string, version: number) => {
            const snapshots =
                options.snapshots ??
                [1, 2, 3].map((value) => ({
                    ...versionRow(current),
                    id: `version-${String(value)}`,
                    version: value,
                }))
            const found = snapshots.find(
                (snapshot) => snapshot.version === version
            )
            return Effect.succeed(found ?? null)
        }),
        deployedVersions: vi.fn(() =>
            Effect.succeed(
                new Set<number>(
                    options.deployed ??
                        (current.deployedVersion === null
                            ? []
                            : [current.deployedVersion])
                )
            )
        ),
        createDeployment: vi.fn(
            (input: Omit<EdgeFunctionDeploymentRow, 'id' | 'createdAt'>) => {
                const created: EdgeFunctionDeploymentRow = {
                    ...input,
                    id: `deployment-${String(deployments.length + 1)}`,
                    createdAt: AT,
                }
                deployments.push(created)
                return Effect.succeed(created)
            }
        ),
        update: vi.fn(
            (
                _id: string,
                expectedRowVersion: number,
                patch: Record<string, unknown>,
                bumpVersion: boolean
            ) => {
                current = {
                    ...current,
                    ...(patch as Partial<EdgeFunctionRow>),
                    version: bumpVersion
                        ? current.version + 1
                        : current.version,
                    rowVersion: expectedRowVersion + 1,
                    updatedAt: AT,
                }
                return Effect.succeed(current)
            }
        ),
        markDeployed,
        listDeployments: vi.fn(() => Effect.succeed(deployments)),
    }
    const provider: EdgeFunctionProviderShape = {
        deploy: vi.fn(() =>
            Effect.succeed(
                options.outcome ?? {
                    status: 'deployed' as const,
                    detail: { statusCode: 200 },
                }
            )
        ),
    }
    const access = {
        assertProjectAccess: vi.fn(() =>
            Effect.succeed({
                id: current.projectId,
                organizationId: current.organizationId,
                ownerId: 'user-1',
            })
        ),
    }
    return {
        repository,
        provider,
        access,
        deployments,
        state: {
            get row() {
                return current
            },
        },
    }
}

function withServices<A, E, R>(
    h: ReturnType<typeof harness>,
    effect: Effect.Effect<A, E, R>
) {
    return effect.pipe(
        Effect.provideService(
            EdgeFunctionService,
            new EdgeFunctionService.live()
        ),
        Effect.provideService(EdgeFunctionRepository, h.repository as never),
        Effect.provideService(EdgeFunctionProviderPort, h.provider),
        Effect.provideService(ProjectAccessService, h.access as never)
    )
}

const run = <A, E, R>(
    h: ReturnType<typeof harness>,
    effect: Effect.Effect<A, E, R>
) => Effect.runPromise(withServices(h, effect) as Effect.Effect<A, E>)

describe('EdgeFunctionService deploy', () => {
    it('advances the deployed version only after the provider confirms', async () => {
        const h = harness()
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* EdgeFunctionService
                return yield* service.deploy({
                    id: h.state.row.id,
                    requesterId: 'user-1',
                })
            })
        )

        expect(result.outcome).toBe('deployed')
        expect(result.reasonCode).toBeNull()
        expect(result.version).toBe(3)
        expect(result.deployedVersion).toBe(3)
        expect(h.state.row.deployedVersion).toBe(3)
        expect(h.repository.markDeployed).toHaveBeenCalledOnce()
        expect(h.deployments[0]).toMatchObject({
            version: 3,
            action: 'deploy',
            outcome: 'deployed',
            reasonCode: null,
            actor: 'user-1',
        })
    })

    it('leaves the previous deployed version untouched on a refusal', async () => {
        const h = harness({
            outcome: {
                status: 'refused',
                reasonCode: 'not_configured',
                detail: { missing: ['EDGE_FUNCTIONS_ENDPOINT'] },
            },
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* EdgeFunctionService
                return yield* service.deploy({
                    id: h.state.row.id,
                    requesterId: 'user-1',
                })
            })
        )

        expect(result).toMatchObject({
            outcome: 'refused',
            reasonCode: 'not_configured',
            version: 3,
            deployedVersion: 2,
        })
        expect(h.state.row.deployedVersion).toBe(2)
        expect(h.repository.markDeployed).not.toHaveBeenCalled()
        expect(h.deployments[0]).toMatchObject({
            outcome: 'refused',
            reasonCode: 'not_configured',
        })
    })

    it('leaves the previous deployed version untouched on a failure', async () => {
        const h = harness({
            outcome: {
                status: 'failed',
                reasonCode: 'provider_rejected',
                detail: { statusCode: 500 },
            },
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* EdgeFunctionService
                return yield* service.deploy({
                    id: h.state.row.id,
                    requesterId: 'user-1',
                })
            })
        )

        expect(result).toMatchObject({
            outcome: 'failed',
            reasonCode: 'provider_rejected',
            deployedVersion: 2,
        })
        expect(h.state.row.deployedVersion).toBe(2)
        expect(h.repository.markDeployed).not.toHaveBeenCalled()
        expect(h.deployments[0]?.detail).toEqual({ statusCode: 500 })
    })
})

describe('EdgeFunctionService update', () => {
    it('bumps the version when the source changes', async () => {
        const h = harness()
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* EdgeFunctionService
                return yield* service.update({
                    id: h.state.row.id,
                    body: {
                        source: 'export default { fetch() {} }',
                        expectedRowVersion: 4,
                    },
                    requesterId: 'user-1',
                })
            })
        )

        expect(h.repository.update).toHaveBeenCalledWith(
            '11111111-1111-4111-8111-111111111111',
            4,
            expect.objectContaining({
                source: 'export default { fetch() {} }',
            }),
            true
        )
        expect(result.version).toBe(4)
    })

    it('does not bump the version for a rename-only edit', async () => {
        const h = harness()
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* EdgeFunctionService
                return yield* service.update({
                    id: h.state.row.id,
                    body: { name: 'renamed', expectedRowVersion: 4 },
                    requesterId: 'user-1',
                })
            })
        )

        expect(h.repository.update).toHaveBeenCalledWith(
            '11111111-1111-4111-8111-111111111111',
            4,
            expect.objectContaining({ name: 'renamed' }),
            false
        )
        expect(result.version).toBe(3)
    })
})

describe('EdgeFunctionService rollback', () => {
    it('refuses a target that was never deployed WITHOUT calling the provider', async () => {
        const h = harness({ deployed: [1, 2] })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* EdgeFunctionService
                return yield* service.rollback({
                    id: h.state.row.id,
                    version: 5,
                    requesterId: 'user-1',
                })
            })
        )

        expect(result).toMatchObject({
            action: 'rollback',
            outcome: 'refused',
            reasonCode: 'invalid_target',
            deployedVersion: 2,
        })
        expect(h.provider.deploy).not.toHaveBeenCalled()
        expect(h.deployments[0]).toMatchObject({
            action: 'rollback',
            outcome: 'refused',
            reasonCode: 'invalid_target',
        })
    })

    it('re-sends a previously deployed version and records action rollback', async () => {
        const h = harness({ deployed: [1, 2] })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* EdgeFunctionService
                return yield* service.rollback({
                    id: h.state.row.id,
                    version: 1,
                    requesterId: 'user-1',
                })
            })
        )

        expect(result).toMatchObject({
            action: 'rollback',
            outcome: 'deployed',
            version: 1,
            deployedVersion: 1,
        })
        expect(h.provider.deploy).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'rollback',
                version: 1,
            })
        )
        expect(h.deployments[0]).toMatchObject({
            action: 'rollback',
            outcome: 'deployed',
            version: 1,
        })
        expect(h.state.row.deployedVersion).toBe(1)
    })
})
