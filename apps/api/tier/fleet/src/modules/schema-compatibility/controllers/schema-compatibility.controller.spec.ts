import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { SchemaCompatibilityRefused } from '../schema-compatibility.errors'
import { SchemaCompatibilityService } from '../schema-compatibility.service'

import { SchemaCompatibilityController } from './schema-compatibility.controller'

const auth = vi.hoisted(() => ({ requireAuth: vi.fn() }))

vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@deployer/shared/core/modules/auth/orpc/middlewares/middlewares')
            >()
        const { os } = await import('@orpc/server')
        auth.requireAuth.mockImplementation(() =>
            os.$context().middleware(({ next }) => next())
        )
        return { ...actual, requireAuth: auth.requireAuth }
    }
)

const policy = {
    store: {
        capabilities: () => Promise.resolve({ permissions: [], sources: [] }),
    },
    mode: 'off',
} as const

const controller = new SchemaCompatibilityController()

const nodeVersion = {
    nodeId: 'node-a',
    schemaVersion: '20261216023400_0393_cluster_setup',
    appliedMigrations: ['20261216023400_0393_cluster_setup'],
    appVersion: '1.2.0',
    lastVerification: '2026-12-16T10:00:00.000Z',
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
}

function makeService(over: Record<string, unknown> = {}) {
    return {
        reportNodeSchemaVersion: vi.fn(() => Effect.succeed(nodeVersion)),
        recomputeConsensus: vi.fn(() =>
            Effect.succeed({
                clusterSchemaVersion: '20261216023400_0393_cluster_setup',
                requiredAppVersion: '1.0.0',
                consensusNodeIds: ['node-a'],
                recordVersion: 1,
                lastConsensusAt: '2026-12-16T10:00:00.000Z',
                updatedAt: '2026-12-16T10:00:00.000Z',
            })
        ),
        checkJoin: vi.fn(() => Effect.succeed({ compatible: true })),
        checkReadiness: vi.fn(() =>
            Effect.succeed({
                ready: true,
                schemaVersion: '20261216023400_0393_cluster_setup',
                clusterSchemaVersion: '20261216023400_0393_cluster_setup',
            })
        ),
        checkUpgrade: vi.fn(() => Effect.succeed({ compatible: true })),
        matrix: vi.fn(() =>
            Effect.succeed({
                available: false,
                reason: 'cluster_migration_state_missing',
                dependency: 'cluster-migration-state',
                manualPath:
                    'docs/feature-wave/I06-integration.md#migration-compatibility',
            })
        ),
        status: vi.fn(() =>
            Effect.succeed({
                available: false,
                reason: 'cluster_migration_state_missing',
                dependency: 'cluster-migration-state',
                manualPath:
                    'docs/feature-wave/I06-integration.md#migration-compatibility',
            })
        ),
        ...over,
    }
}

function context(role: string, service: Record<string, unknown>) {
    return {
        ...effectContext(
            Context.make(SchemaCompatibilityService, service as never).pipe(
                Context.add(CurrentActor, Actor.user('u1', role, 's1')),
                Context.add(AccessPolicy, policy as never)
            )
        ),
        auth: {
            isLoggedIn: true,
            session: { id: 's1' },
            user: { id: 'u1', role },
        },
        request: { headers: { 'x-correlation-id': 'c-1' } },
    }
}

const call = <T>(
    implementation: unknown,
    input: unknown,
    role: string,
    service: Record<string, unknown>
) => callProcedure<T>(implementation, input, context(role, service))

const REPORT_BODY = {
    nodeId: 'node-a',
    schemaVersion: '20261216023400_0393_cluster_setup',
    appliedMigrations: ['20261216023400_0393_cluster_setup'],
    appVersion: '1.2.0',
}

describe('SchemaCompatibilityController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('declares exactly one access middleware on every procedure', () => {
        const audit = auditController(controller, 'schemaCompatibility')
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toEqual(
            expect.arrayContaining([
                'schemaCompatibility.schemaCompatibilityReport',
                'schemaCompatibility.schemaCompatibilityRecomputeConsensus',
                'schemaCompatibility.schemaCompatibilityCheckJoin',
                'schemaCompatibility.schemaCompatibilityCheckReadiness',
                'schemaCompatibility.schemaCompatibilityCheckUpgrade',
                'schemaCompatibility.schemaCompatibilityMatrix',
                'schemaCompatibility.schemaCompatibilityStatus',
            ])
        )
    })

    it('refuses a viewer mutation, allows an operator mutation and reads', async () => {
        const service = makeService()
        await expect(
            call(
                controller.schemaCompatibilityReport(),
                REPORT_BODY,
                'viewer',
                service
            )
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringContaining(
                'superAdmin, admin, operator'
            ) as string,
        })
        expect(service.reportNodeSchemaVersion).not.toHaveBeenCalled()

        const reported = await call(
            controller.schemaCompatibilityReport(),
            REPORT_BODY,
            'operator',
            service
        )
        expect(reported).toEqual(nodeVersion)
        expect(service.reportNodeSchemaVersion).toHaveBeenCalledWith(
            REPORT_BODY
        )

        const matrix = await call(
            controller.schemaCompatibilityMatrix(),
            { query: {} },
            'viewer',
            service
        )
        expect(matrix).toMatchObject({ available: false })
        expect(service.matrix).toHaveBeenCalledWith({})
    })

    it('maps the typed refusal to SCHEMA_COMPATIBILITY_REFUSED with code/reason/dependency/manualPath', async () => {
        const refusal = new SchemaCompatibilityRefused({
            code: 'SCHEMA_BEHIND',
            reason: 'Local schema is behind cluster consensus.',
            dependency: 'cluster-migration-state',
            manualPath:
                'docs/feature-wave/I06-integration.md#migration-compatibility',
        })
        const service = makeService({
            checkJoin: vi.fn(() => Effect.fail(refusal)),
        })
        await expect(
            call(
                controller.schemaCompatibilityCheckJoin(),
                {
                    nodeId: 'node-a',
                    localSchemaVersion:
                        '20261216022500_0384_audit_org_attribution',
                    appVersion: '1.2.0',
                },
                'operator',
                service
            )
        ).rejects.toMatchObject({
            code: 'SCHEMA_COMPATIBILITY_REFUSED',
            data: {
                code: 'SCHEMA_BEHIND',
                reason: 'Local schema is behind cluster consensus.',
                dependency: 'cluster-migration-state',
                manualPath:
                    'docs/feature-wave/I06-integration.md#migration-compatibility',
            },
        })
    })

    it('keeps requireAuth on procedures', () => {
        controller.schemaCompatibilityReport()
        controller.schemaCompatibilityMatrix()
        expect(auth.requireAuth).toHaveBeenCalledTimes(2)
    })
})
