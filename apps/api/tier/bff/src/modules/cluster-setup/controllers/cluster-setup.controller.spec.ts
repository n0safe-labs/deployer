import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { ClusterSetupService } from '../cluster-setup.service'

import { ClusterSetupController } from './cluster-setup.controller'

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

const controller = new ClusterSetupController()

const REVISION = {
    clusterId: 'cluster-1',
    revision: 3,
    spec: {
        clusterId: 'cluster-1',
        name: 'prod',
        founderAddrs: ['10.0.0.1:7946'],
        databaseMode: 'managed',
        dashboardEnabled: true,
        rolePolicy: { allowManagerJoins: true },
    },
    specHash: 'sha256:abc',
    signedAt: '2026-12-16T09:00:00.000Z',
    signature: 'sig',
}

const JOIN_PREVIEW = {
    valid: true,
    reasonCode: null,
    preview: {
        clusterId: 'cluster-1',
        clusterName: 'prod',
        specRevision: 3,
        founderAddrs: ['10.0.0.1:7946'],
        roleCap: 'worker',
        expiresAt: '2026-12-16T09:15:00.000Z',
        databaseMode: 'managed',
        dashboardEnabled: true,
    },
}

const ISSUED_JOIN_CODE = {
    code: 'v1.payload.sig',
    jti: 'jti-1',
    clusterId: 'cluster-1',
    specRevision: 3,
    roleCap: 'worker',
    expiresAt: '2026-12-16T09:15:00.000Z',
}

const REDEEM_RESULT = {
    clusterId: 'cluster-1',
    specRevision: 3,
    roleCap: 'worker',
    spec: REVISION.spec,
}

const CAPABILITY = {
    jti: 'jti-1',
    clusterId: 'cluster-1',
    specRevision: 3,
    roleCap: 'worker',
    status: 'issued',
    expiresAt: '2026-12-16T09:15:00.000Z',
    usedAt: null,
    usedByNodeId: null,
    issuedBy: 'actor-a',
    createdAt: '2026-12-16T09:00:00.000Z',
}

function makeService(over: Record<string, unknown> = {}) {
    return {
        getSpec: vi.fn(() => Effect.succeed(REVISION)),
        reviseSpec: vi.fn(() => Effect.succeed(REVISION)),
        listRevisions: vi.fn(() => Effect.succeed([REVISION])),
        issueJoinCode: vi.fn(() => Effect.succeed(ISSUED_JOIN_CODE)),
        previewJoinCode: vi.fn(() => Effect.succeed(JOIN_PREVIEW)),
        redeemJoinCode: vi.fn(() => Effect.succeed(REDEEM_RESULT)),
        revokeJoinCode: vi.fn(() => Effect.succeed(CAPABILITY)),
        ...over,
    }
}

function context(role: string, service: Record<string, unknown>) {
    return {
        ...effectContext(
            Context.make(ClusterSetupService, service as never).pipe(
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

const REVISE_BODY = {
    clusterId: 'cluster-1',
    expectedRevision: 3,
    name: 'prod',
    founderAddrs: ['10.0.0.1:7946'],
    databaseMode: 'managed',
    dashboardEnabled: true,
    rolePolicy: { allowManagerJoins: true },
}

const ISSUE_BODY = { roleCap: 'worker' }
const PREVIEW_BODY = { code: 'v1.payload.sig' }
const REDEEM_BODY = { code: 'v1.payload.sig', nodeId: 'node-1' }
const REVOKE_BODY = { jti: 'jti-1' }

describe('BFF ClusterSetupController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('declares exactly one access middleware per handler', () => {
        const audit = auditController(controller, 'clusterSetup')
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toHaveLength(7)
        expect(audit.delegated).toHaveLength(7)
        expect(
            audit.delegated.every((entry) => entry.reason.trim().length > 0)
        ).toBe(true)
        expect(audit.delegated.map((entry) => entry.path)).toEqual(
            expect.arrayContaining([
                'clusterSetup.getSpec',
                'clusterSetup.reviseSpec',
                'clusterSetup.listRevisions',
                'clusterSetup.issueJoinCode',
                'clusterSetup.previewJoinCode',
                'clusterSetup.redeemJoinCode',
                'clusterSetup.revokeJoinCode',
            ])
        )
    })

    it('refuses viewer mutations, allows operator forwarding and viewer reads', async () => {
        const service = makeService()

        await expect(
            call(controller.reviseSpec(), REVISE_BODY, 'viewer', service)
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.reviseSpec).not.toHaveBeenCalled()
        await expect(
            call(controller.issueJoinCode(), ISSUE_BODY, 'viewer', service)
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.issueJoinCode).not.toHaveBeenCalled()
        await expect(
            call(controller.redeemJoinCode(), REDEEM_BODY, 'viewer', service)
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.redeemJoinCode).not.toHaveBeenCalled()
        await expect(
            call(controller.revokeJoinCode(), REVOKE_BODY, 'viewer', service)
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.revokeJoinCode).not.toHaveBeenCalled()

        expect(
            await call(
                controller.reviseSpec(),
                REVISE_BODY,
                'operator',
                service
            )
        ).toEqual(REVISION)
        expect(service.reviseSpec).toHaveBeenCalledWith(REVISE_BODY)

        const getSpecQuery = { clusterId: 'cluster-1' }
        expect(
            await call(
                controller.getSpec(),
                { query: getSpecQuery },
                'viewer',
                service
            )
        ).toEqual(REVISION)
        expect(service.getSpec).toHaveBeenCalledWith(getSpecQuery)

        expect(
            await call(
                controller.listRevisions(),
                { query: { limit: 10 } },
                'viewer',
                service
            )
        ).toEqual([REVISION])
        expect(service.listRevisions).toHaveBeenCalledWith({ limit: 10 })

        expect(
            await call(
                controller.previewJoinCode(),
                PREVIEW_BODY,
                'viewer',
                service
            )
        ).toEqual(JOIN_PREVIEW)
        expect(service.previewJoinCode).toHaveBeenCalledWith(PREVIEW_BODY)
    })

    it('keeps requireAuth on procedures', () => {
        controller.getSpec()
        controller.reviseSpec()
        controller.listRevisions()
        controller.issueJoinCode()
        controller.previewJoinCode()
        controller.redeemJoinCode()
        controller.revokeJoinCode()
        expect(auth.requireAuth).toHaveBeenCalledTimes(7)
    })
})
