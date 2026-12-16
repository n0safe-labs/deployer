import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import { AuthUtilsEmpty } from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { RuntimeAppGovernanceClientsPort } from '../runtime-app-governance.clients.port'
import { RuntimeAppGovernanceService } from '../services/runtime-app-governance.service'

import { RuntimeAppGovernanceController } from './runtime-app-governance.controller'

const POLICY_ID = '11111111-1111-4111-8111-111111111111'

function makeWorld(role: string | null) {
    const runtimeClient = {
        quota: {
            list: vi.fn((_input: unknown) => Effect.succeed({ policies: [] })),
            get: vi.fn(() => Effect.die(new Error('not called'))),
            create: vi.fn(() => Effect.die(new Error('not called'))),
            update: vi.fn(() => Effect.die(new Error('not called'))),
            delete: vi.fn(() => Effect.die(new Error('not called'))),
            effective: vi.fn(() => Effect.die(new Error('not called'))),
        },
        audit: {
            verify: vi.fn(() =>
                Effect.succeed({
                    nodeId: 'node-a',
                    ok: true,
                    checked: 0,
                    headSeq: 0,
                    headHash: '0'.repeat(64),
                    firstBroken: null,
                })
            ),
            export: vi.fn(() => Effect.die(new Error('not called'))),
            checkpoints: {
                list: vi.fn(() => Effect.die(new Error('not called'))),
                create: vi.fn(() => Effect.die(new Error('not called'))),
            },
            retention: {
                policyGet: vi.fn(() => Effect.die(new Error('not called'))),
                policySet: vi.fn(() => Effect.die(new Error('not called'))),
                stats: vi.fn(() => Effect.die(new Error('not called'))),
                apply: vi.fn(() => Effect.die(new Error('not called'))),
            },
        },
    }
    const port = { effectFor: vi.fn(() => runtimeClient) }
    const session =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: { id: 'user-1', role },
              } as unknown as never)
    const context = {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        ...effectContext(
            Context.make(SessionResolver, {
                resolve: () => Effect.succeed(session),
            }).pipe(
                Context.add(RuntimeAppGovernanceClientsPort, port as never),
                Context.add(
                    RuntimeAppGovernanceService,
                    new RuntimeAppGovernanceService.live() as never
                )
            )
        ),
    }
    return { port, runtimeClient, context }
}

const controller = new RuntimeAppGovernanceController()

describe('RuntimeAppGovernanceController access', () => {
    it('refuses an unauthenticated caller with 401', async () => {
        const { context } = makeWorld(null)
        await expect(
            callProcedure(controller.listQuotaPolicies(), {}, context)
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })

    it('refuses a non-admin role with a typed 403 and never calls runtime', async () => {
        const { context, port } = makeWorld('viewer')
        await expect(
            callProcedure(controller.listQuotaPolicies(), {}, context)
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            callProcedure(controller.listQuotaPolicies(), {}, context)
        ).rejects.toThrow('superAdmin, admin')
        await expect(
            callProcedure(controller.verifyAudit(), { body: {} }, context)
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            callProcedure(
                controller.applyRetention(),
                { body: { dryRun: false } },
                context
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(port.effectFor).not.toHaveBeenCalled()
    })

    it('allows a platform admin and proxies the tenant-scoped call', async () => {
        const { context, runtimeClient } = makeWorld('admin')
        await expect(
            callProcedure(controller.listQuotaPolicies(), {}, context)
        ).resolves.toEqual({ policies: [] })
        expect(runtimeClient.quota.list).toHaveBeenCalledTimes(1)
        const listCall = runtimeClient.quota.list.mock.calls[0]?.[0] as
            { query?: { organizationId?: unknown } } | undefined
        expect(typeof listCall?.query?.organizationId).toBe('string')
        await expect(
            callProcedure(controller.verifyAudit(), { body: {} }, context)
        ).resolves.toMatchObject({ nodeId: 'node-a', ok: true })
        await expect(
            callProcedure(
                controller.getQuotaPolicy(),
                { params: { id: POLICY_ID } },
                context
            )
        ).rejects.toThrow()
    })
})
