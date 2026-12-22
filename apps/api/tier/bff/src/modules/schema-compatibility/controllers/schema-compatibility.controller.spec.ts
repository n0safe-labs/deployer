import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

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

const NODE_VERSION = {
    nodeId: 'node-1',
    schemaVersion: '2026-12-16',
    appliedMigrations: ['20261216023400_0393_cluster_setup'],
    appVersion: '1.0.0',
    lastVerification: '2026-12-16T09:00:00.000Z',
    createdAt: '2026-12-16T09:00:00.000Z',
    updatedAt: '2026-12-16T09:00:00.000Z',
}

const CONSENSUS = {
    clusterSchemaVersion: '2026-12-16',
    requiredAppVersion: '1.0.0',
    consensusNodeIds: ['node-1'],
    recordVersion: 1,
    lastConsensusAt: '2026-12-16T09:00:00.000Z',
    updatedAt: '2026-12-16T09:00:00.000Z',
}

const VERDICT = { compatible: true }

const READINESS = {
    ready: true,
    schemaVersion: '2026-12-16',
    clusterSchemaVersion: '2026-12-16',
}

const MATRIX = {
    available: true,
    clusterSchemaVersion: '2026-12-16',
    requiredAppVersion: '1.0.0',
    nMinusOne: { allowed: false, previousSchemaVersion: null },
    rows: [],
}

const STATUS = {
    ...MATRIX,
    consensusNodeIds: ['node-1'],
    recordVersion: 1,
    lastConsensusAt: '2026-12-16T09:00:00.000Z',
}

function makeService(over: Record<string, unknown> = {}) {
    return {
        schemaCompatibilityReport: vi.fn(() => Effect.succeed(NODE_VERSION)),
        schemaCompatibilityRecomputeConsensus: vi.fn(() =>
            Effect.succeed(CONSENSUS)
        ),
        schemaCompatibilityCheckJoin: vi.fn(() => Effect.succeed(VERDICT)),
        schemaCompatibilityCheckReadiness: vi.fn(() =>
            Effect.succeed(READINESS)
        ),
        schemaCompatibilityCheckUpgrade: vi.fn(() => Effect.succeed(VERDICT)),
        schemaCompatibilityMatrix: vi.fn(() => Effect.succeed(MATRIX)),
        schemaCompatibilityStatus: vi.fn(() => Effect.succeed(STATUS)),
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
    nodeId: 'node-1',
    schemaVersion: '2026-12-16',
    appliedMigrations: ['20261216023400_0393_cluster_setup'],
    appVersion: '1.0.0',
}

const CONSENSUS_BODY = {
    activeNodeIds: ['node-1'],
    requiredAppVersion: '1.0.0',
}

const JOIN_BODY = {
    nodeId: 'node-1',
    localSchemaVersion: '2026-12-16',
    appVersion: '1.0.0',
}

const READINESS_BODY = { nodeId: 'node-1' }

const UPGRADE_BODY = {
    currentVersion: '1.0.0',
    targetVersion: '1.1.0',
    currentSchemaVersion: '2026-12-16',
    targetSchemaVersion: '2026-12-17',
}

describe('BFF SchemaCompatibilityController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('declares exactly one access middleware per handler', () => {
        const audit = auditController(controller, 'schemaCompatibility')
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toHaveLength(7)
        expect(audit.delegated).toHaveLength(7)
        expect(
            audit.delegated.every((entry) => entry.reason.trim().length > 0)
        ).toBe(true)
        expect(audit.delegated.map((entry) => entry.path)).toEqual(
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

    it('refuses viewer mutations, allows operator forwarding and viewer reads', async () => {
        const service = makeService()

        await expect(
            call(
                controller.schemaCompatibilityReport(),
                REPORT_BODY,
                'viewer',
                service
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.schemaCompatibilityReport).not.toHaveBeenCalled()
        await expect(
            call(
                controller.schemaCompatibilityRecomputeConsensus(),
                CONSENSUS_BODY,
                'viewer',
                service
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(
            service.schemaCompatibilityRecomputeConsensus
        ).not.toHaveBeenCalled()
        await expect(
            call(
                controller.schemaCompatibilityCheckJoin(),
                JOIN_BODY,
                'viewer',
                service
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.schemaCompatibilityCheckJoin).not.toHaveBeenCalled()
        await expect(
            call(
                controller.schemaCompatibilityCheckReadiness(),
                READINESS_BODY,
                'viewer',
                service
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.schemaCompatibilityCheckReadiness).not.toHaveBeenCalled()
        await expect(
            call(
                controller.schemaCompatibilityCheckUpgrade(),
                UPGRADE_BODY,
                'viewer',
                service
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.schemaCompatibilityCheckUpgrade).not.toHaveBeenCalled()

        expect(
            await call(
                controller.schemaCompatibilityReport(),
                REPORT_BODY,
                'operator',
                service
            )
        ).toEqual(NODE_VERSION)
        expect(service.schemaCompatibilityReport).toHaveBeenCalledWith(
            REPORT_BODY
        )

        const matrixQuery = { allowNMinusOne: true }
        expect(
            await call(
                controller.schemaCompatibilityMatrix(),
                { query: matrixQuery },
                'viewer',
                service
            )
        ).toEqual(MATRIX)
        expect(service.schemaCompatibilityMatrix).toHaveBeenCalledWith(
            matrixQuery
        )

        expect(
            await call(
                controller.schemaCompatibilityStatus(),
                undefined,
                'viewer',
                service
            )
        ).toEqual(STATUS)
        expect(service.schemaCompatibilityStatus).toHaveBeenCalledWith()
    })

    it('keeps requireAuth on procedures', () => {
        controller.schemaCompatibilityReport()
        controller.schemaCompatibilityRecomputeConsensus()
        controller.schemaCompatibilityCheckJoin()
        controller.schemaCompatibilityCheckReadiness()
        controller.schemaCompatibilityCheckUpgrade()
        controller.schemaCompatibilityMatrix()
        controller.schemaCompatibilityStatus()
        expect(auth.requireAuth).toHaveBeenCalledTimes(7)
    })
})
