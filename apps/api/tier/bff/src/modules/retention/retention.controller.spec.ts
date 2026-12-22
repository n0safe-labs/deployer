import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { RuntimeLogRetentionController } from './retention.controller'
import { RuntimeLogRetentionService } from './retention.service'

const POLICY_ID = '11111111-1111-4111-8111-111111111111'
const POLICY = {
    id: POLICY_ID,
    organizationId: 'org-a',
    projectId: null,
    serviceId: null,
    scopeKey: 'org-a||',
    name: '',
    enabled: true,
    retentionDays: 30,
    maxBytes: null,
    maxEntries: null,
    archiveBeforeDelete: false,
    rowVersion: 1,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
}
const RUN = {
    id: '22222222-2222-4222-8222-222222222222',
    policyId: POLICY_ID,
    organizationId: 'org-a',
    projectId: null,
    serviceId: null,
    scopeKey: 'org-a||',
    trigger: 'manual',
    status: 'succeeded',
    dryRun: false,
    cutoff: '2026-11-16T00:00:00.000Z',
    eligible: 2,
    eligibleBytes: 22,
    deleted: 2,
    archived: 0,
    batches: 1,
    checkpoint: null,
    error: null,
    refusalCode: null,
    dependency: null,
    notChecked: [],
    actorId: 'user-1',
    startedAt: '2026-12-16T00:00:00.000Z',
    finishedAt: '2026-12-16T00:00:01.000Z',
}

function makeWorld(role: string | null) {
    const service = {
        listPolicies: vi.fn(() => Effect.succeed({ items: [POLICY] })),
        getPolicy: vi.fn(() => Effect.succeed(POLICY)),
        upsertPolicy: vi.fn(() => Effect.succeed(POLICY)),
        deletePolicy: vi.fn(() => Effect.succeed({ deleted: true as const })),
        status: vi.fn(() =>
            Effect.succeed({
                generatedAt: '2026-12-16T00:00:00.000Z',
                archive: {
                    available: false,
                    dependency: 'runtime-log-archive-sink',
                    manualPath: 'set env',
                    detail: 'not set',
                },
                lastRun: RUN,
                lastRuns: [RUN],
            })
        ),
        listRuns: vi.fn(() => Effect.succeed({ items: [RUN] })),
        enforce: vi.fn(() => Effect.succeed(RUN)),
        enforceScheduled: vi.fn(() => Effect.succeed({ runs: [RUN] })),
    }
    const session: UserSession | null =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: {
                      id: 'user-1',
                      role,
                      name: 'Ada Lovelace',
                      email: 'ada@example.test',
                  },
              } as unknown as UserSession)
    const context = {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(Context.add(RuntimeLogRetentionService, service as never)),
    }
    return { service, context }
}

const controller = new RuntimeLogRetentionController()

describe('runtime-log retention BFF controller access and actor', () => {
    it('allows operator/admin/superAdmin reads and refuses anonymous/viewer callers', async () => {
        for (const role of ['superAdmin', 'admin', 'operator']) {
            const { service, context } = makeWorld(role)
            await expect(
                call(controller.listPolicies(), {}, { context })
            ).resolves.toEqual({ items: [POLICY] })
            await expect(
                call(controller.status(), {}, { context })
            ).resolves.toMatchObject({ lastRun: RUN })
            await expect(
                call(
                    controller.getPolicy(),
                    { params: { id: POLICY_ID } },
                    { context }
                )
            ).resolves.toEqual(POLICY)
            await expect(
                call(
                    controller.listRuns(),
                    { query: { limit: 50 } },
                    { context }
                )
            ).resolves.toEqual({ items: [RUN] })
            expect(service.listPolicies).toHaveBeenCalled()
        }
        for (const role of [null, 'viewer', 'user']) {
            const { service, context } = makeWorld(role)
            await expect(
                call(controller.listPolicies(), {}, { context })
            ).rejects.toMatchObject({
                code: role === null ? 'UNAUTHORIZED' : 'FORBIDDEN',
            })
            await expect(
                call(controller.status(), {}, { context })
            ).rejects.toMatchObject({
                code: role === null ? 'UNAUTHORIZED' : 'FORBIDDEN',
            })
            expect(service.listPolicies).not.toHaveBeenCalled()
            expect(service.status).not.toHaveBeenCalled()
        }
    })

    it('restricts policy writes and manual enforcement to admin/superAdmin', async () => {
        for (const role of ['superAdmin', 'admin']) {
            const { service, context } = makeWorld(role)
            await expect(
                call(
                    controller.upsertPolicy(),
                    { retentionDays: 30 },
                    { context }
                )
            ).resolves.toEqual(POLICY)
            expect(service.upsertPolicy).toHaveBeenCalledWith(
                { retentionDays: 30 },
                'user-1'
            )
            await expect(
                call(
                    controller.deletePolicy(),
                    { params: { id: POLICY_ID } },
                    { context }
                )
            ).resolves.toEqual({ deleted: true })
            await expect(
                call(controller.enforce(), { policyId: POLICY_ID }, { context })
            ).resolves.toEqual(RUN)
            expect(service.enforce).toHaveBeenCalledWith({
                policyId: POLICY_ID,
                trigger: 'manual',
                actorId: 'user-1',
            })
            await expect(
                call(controller.dryRun(), { policyId: POLICY_ID }, { context })
            ).resolves.toEqual(RUN)
            expect(service.enforce).toHaveBeenLastCalledWith({
                policyId: POLICY_ID,
                trigger: 'dry_run',
                dryRun: true,
                actorId: 'user-1',
            })
        }
        for (const role of ['operator', 'user', 'viewer']) {
            const { service, context } = makeWorld(role)
            await expect(
                call(
                    controller.upsertPolicy(),
                    { retentionDays: 30 },
                    { context }
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            await expect(
                call(
                    controller.deletePolicy(),
                    { params: { id: POLICY_ID } },
                    { context }
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            await expect(
                call(controller.enforce(), { policyId: POLICY_ID }, { context })
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            await expect(
                call(controller.dryRun(), { policyId: POLICY_ID }, { context })
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            expect(service.upsertPolicy).not.toHaveBeenCalled()
            expect(service.deletePolicy).not.toHaveBeenCalled()
            expect(service.enforce).not.toHaveBeenCalled()
        }
    })

    it('never accepts a caller-supplied organizationId in write or enforce bodies', async () => {
        const { service, context } = makeWorld('admin')
        await expect(
            call(
                controller.upsertPolicy(),
                {
                    organizationId: 'org-b',
                    retentionDays: 30,
                } as never,
                { context }
            )
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
        await expect(
            call(
                controller.enforce(),
                {
                    organizationId: 'org-b',
                    policyId: POLICY_ID,
                } as never,
                { context }
            )
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
        expect(service.upsertPolicy).not.toHaveBeenCalled()
        expect(service.enforce).not.toHaveBeenCalled()
    })
})
