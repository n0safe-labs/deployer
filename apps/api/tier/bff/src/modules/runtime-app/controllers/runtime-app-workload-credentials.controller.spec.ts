import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { RuntimeAppWorkloadCredentialsService } from '../services/runtime-app-workload-credentials.service'

import { RuntimeAppWorkloadCredentialsController } from './runtime-app-workload-credentials.controller'

const CREDENTIAL_ID = 'credential-1'

const VIEW = {
    credentialId: CREDENTIAL_ID,
    organizationId: 'org-1',
    projectId: 'project-1',
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    nodeId: 'node-a',
    targetNodeIds: ['node-a'],
    scopes: ['identity'],
    status: 'active' as const,
    generation: 1,
    tokenHashPrefix: 'a'.repeat(12),
    issuedAt: '2026-12-15T00:00:00.000Z',
    expiresAt: '2026-12-22T00:00:00.000Z',
    rotatedFrom: null,
    overlapExpiresAt: null,
    revokedAt: null,
    renewedAt: null,
    rotationReason: null,
    revokedBy: null,
    revokeReason: null,
    auditRequestId: null,
}

function makeWorld(role: string | null) {
    const credentials = {
        list: vi.fn(() => Effect.succeed({ credentials: [VIEW] })),
        inspect: vi.fn(() =>
            Effect.succeed({ credential: VIEW, events: [], nodeSyncs: [] })
        ),
        rotate: vi.fn(() =>
            Effect.succeed({ credential: VIEW, nodeSyncs: [] })
        ),
        revoke: vi.fn(() =>
            Effect.succeed({ credential: VIEW, nodeSyncs: [] })
        ),
    }
    const session: UserSession | null =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: { id: 'user-1', role },
              } as unknown as UserSession)
    const context = {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(
            Context.add(
                RuntimeAppWorkloadCredentialsService,
                credentials as never
            )
        ),
    }
    return { credentials, context }
}

const controller = new RuntimeAppWorkloadCredentialsController()

describe('RuntimeAppWorkloadCredentialsController access', () => {
    it('refuses a non-admin viewer on every procedure and never reaches the service', async () => {
        const { credentials, context } = makeWorld('viewer')
        for (const callPromise of [
            call(controller.list(), { query: { limit: 100 } }, { context }),
            call(
                controller.inspect(),
                { params: { credentialId: CREDENTIAL_ID } },
                { context }
            ),
            call(
                controller.rotate(),
                {
                    params: { credentialId: CREDENTIAL_ID },
                    body: { reason: 'rotate' },
                },
                { context }
            ),
            call(
                controller.revoke(),
                {
                    params: { credentialId: CREDENTIAL_ID },
                    body: { reason: 'revoke' },
                },
                { context }
            ),
        ]) {
            await expect(callPromise).rejects.toMatchObject({
                code: 'FORBIDDEN',
            })
        }
        expect(credentials.list).not.toHaveBeenCalled()
        expect(credentials.inspect).not.toHaveBeenCalled()
        expect(credentials.rotate).not.toHaveBeenCalled()
        expect(credentials.revoke).not.toHaveBeenCalled()
    })

    it('refuses an anonymous caller with 401 and never reaches the service', async () => {
        const { credentials, context } = makeWorld(null)
        await expect(
            call(controller.list(), { query: { limit: 100 } }, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(credentials.list).not.toHaveBeenCalled()
    })

    it('lets an admin list, inspect, rotate and revoke with the actor user id', async () => {
        const { credentials, context } = makeWorld('admin')
        await expect(
            call(
                controller.list(),
                { query: { limit: 50, status: 'active' } },
                { context }
            )
        ).resolves.toEqual({ credentials: [VIEW] })
        expect(credentials.list).toHaveBeenCalledWith({
            limit: 50,
            status: 'active',
        })

        await expect(
            call(
                controller.inspect(),
                { params: { credentialId: CREDENTIAL_ID } },
                { context }
            )
        ).resolves.toMatchObject({
            credential: { credentialId: CREDENTIAL_ID },
        })
        expect(credentials.inspect).toHaveBeenCalledWith(CREDENTIAL_ID)

        const rotateBody = {
            reason: 'rotate now',
            overlapSeconds: 60,
            requestId: 'req-1',
        }
        await expect(
            call(
                controller.rotate(),
                { params: { credentialId: CREDENTIAL_ID }, body: rotateBody },
                { context }
            )
        ).resolves.toMatchObject({
            credential: { credentialId: CREDENTIAL_ID },
        })
        expect(credentials.rotate).toHaveBeenCalledWith(
            'user-1',
            CREDENTIAL_ID,
            rotateBody
        )

        const revokeBody = { reason: 'leaked token', requestId: 'req-2' }
        await expect(
            call(
                controller.revoke(),
                { params: { credentialId: CREDENTIAL_ID }, body: revokeBody },
                { context }
            )
        ).resolves.toMatchObject({
            credential: { credentialId: CREDENTIAL_ID },
        })
        expect(credentials.revoke).toHaveBeenCalledWith(
            'user-1',
            CREDENTIAL_ID,
            revokeBody
        )
    })
})
