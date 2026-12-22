import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import {
    ClusterSetupConflictError,
    ClusterSetupRefusedError,
} from '../cluster-setup.errors'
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

const revision = {
    clusterId: 'default',
    revision: 1,
    spec: {
        clusterId: 'default',
        name: 'Acme production',
        founderAddrs: ['10.0.0.5:2377'],
        databaseMode: 'managed',
        dashboardEnabled: true,
        rolePolicy: { allowManagerJoins: false },
    },
    specHash: 'a'.repeat(64),
    signedAt: '2026-12-16T10:00:00.000Z',
    signature: 'sig',
}

const issued = {
    code: 'v1.payload.signature',
    jti: '11111111-1111-4111-8111-111111111111',
    clusterId: 'default',
    specRevision: 1,
    roleCap: 'worker',
    expiresAt: '2026-12-16T10:15:00.000Z',
}

function makeService(over: Record<string, unknown> = {}) {
    return {
        getSpec: vi.fn(() => Effect.succeed(revision)),
        reviseSpec: vi.fn(() => Effect.succeed(revision)),
        listRevisions: vi.fn(() => Effect.succeed([revision])),
        issueJoinCode: vi.fn(() => Effect.succeed(issued)),
        previewJoinCode: vi.fn(() =>
            Effect.succeed({
                valid: true,
                reasonCode: null,
                preview: {
                    clusterId: 'default',
                    clusterName: 'Acme production',
                    specRevision: 1,
                    founderAddrs: ['10.0.0.5:2377'],
                    roleCap: 'worker',
                    expiresAt: '2026-12-16T10:15:00.000Z',
                    databaseMode: 'managed',
                    dashboardEnabled: true,
                },
            })
        ),
        redeemJoinCode: vi.fn(() =>
            Effect.succeed({
                clusterId: 'default',
                specRevision: 1,
                roleCap: 'worker',
                spec: revision.spec,
            })
        ),
        revokeJoinCode: vi.fn(() =>
            Effect.succeed({
                jti: issued.jti,
                clusterId: 'default',
                specRevision: 1,
                roleCap: 'worker',
                status: 'revoked',
                expiresAt: issued.expiresAt,
                usedAt: null,
                usedByNodeId: null,
                issuedBy: 'u1',
                createdAt: '2026-12-16T10:00:00.000Z',
            })
        ),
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
    name: 'Acme production',
    founderAddrs: ['10.0.0.5:2377'],
    databaseMode: 'managed',
    dashboardEnabled: true,
    rolePolicy: { allowManagerJoins: false },
}

const ISSUE_BODY = { roleCap: 'worker' }

describe('ClusterSetupController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('declares exactly one access middleware on every procedure', () => {
        const audit = auditController(controller, 'clusterSetup')
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toEqual(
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

    it('refuses a viewer mutation, allows an operator mutation and reads', async () => {
        const service = makeService()
        await expect(
            call(controller.reviseSpec(), REVISE_BODY, 'viewer', service)
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringContaining(
                'superAdmin, admin, operator'
            ) as string,
        })
        expect(service.reviseSpec).not.toHaveBeenCalled()

        const revised = await call(
            controller.reviseSpec(),
            REVISE_BODY,
            'operator',
            service
        )
        expect(revised).toEqual(revision)
        expect(service.reviseSpec).toHaveBeenCalledWith(REVISE_BODY)

        const spec = await call(
            controller.getSpec(),
            { query: { clusterId: 'default' } },
            'viewer',
            service
        )
        expect(spec).toEqual(revision)
        expect(service.getSpec).toHaveBeenCalledWith({ clusterId: 'default' })

        const preview = await call(
            controller.previewJoinCode(),
            { code: 'v1.a.b' },
            'viewer',
            service
        )
        expect(preview).toMatchObject({ valid: true })
        expect(service.previewJoinCode).toHaveBeenCalledWith({
            code: 'v1.a.b',
        })

        const listed = await call(
            controller.listRevisions(),
            { query: { limit: 10 } },
            'viewer',
            service
        )
        expect(listed).toEqual([revision])
        expect(service.listRevisions).toHaveBeenCalledWith({ limit: 10 })
    })

    it('maps typed refusals to CLUSTER_SETUP_REFUSED with code, dependency, reason and manual path', async () => {
        const refusal = new ClusterSetupRefusedError({
            code: 'role_cap_exceeded',
            reason: 'The current cluster spec does not allow manager joins.',
            dependency: 'role-policy',
            manualPath:
                'docs/feature-wave/I06-integration.md#setup-v2-signed-join-codes',
        })
        const service = makeService({
            issueJoinCode: vi.fn(() => Effect.fail(refusal)),
        })
        await expect(
            call(
                controller.issueJoinCode(),
                { roleCap: 'manager' },
                'operator',
                service
            )
        ).rejects.toMatchObject({
            code: 'CLUSTER_SETUP_REFUSED',
            data: {
                code: 'role_cap_exceeded',
                dependency: 'role-policy',
                reason: 'The current cluster spec does not allow manager joins.',
                manualPath:
                    'docs/feature-wave/I06-integration.md#setup-v2-signed-join-codes',
            },
        })
    })

    it('maps spec conflicts to CLUSTER_SETUP_CONFLICT with currentRevision', async () => {
        const conflict = new ClusterSetupConflictError({
            code: 'cluster_spec_conflict',
            reason: 'Expected spec revision 1 but the current revision is 2.',
            currentRevision: 2,
        })
        const service = makeService({
            reviseSpec: vi.fn(() => Effect.fail(conflict)),
        })
        await expect(
            call(
                controller.reviseSpec(),
                { ...REVISE_BODY, expectedRevision: 1 },
                'operator',
                service
            )
        ).rejects.toMatchObject({
            code: 'CLUSTER_SETUP_CONFLICT',
            data: {
                code: 'cluster_spec_conflict',
                reason: 'Expected spec revision 1 but the current revision is 2.',
                currentRevision: 2,
            },
        })
    })

    it('keeps requireAuth on procedures', () => {
        controller.getSpec()
        controller.reviseSpec()
        controller.issueJoinCode()
        controller.previewJoinCode()
        controller.redeemJoinCode()
        controller.revokeJoinCode()
        controller.listRevisions()
        expect(auth.requireAuth).toHaveBeenCalledTimes(7)
    })
})
