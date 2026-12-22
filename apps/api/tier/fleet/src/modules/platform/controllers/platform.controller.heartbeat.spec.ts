import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    APP_INSTANCE_HEARTBEAT_SCOPE,
    AppInstanceService,
    STALE_AFTER_MS,
    type AppInstanceServiceShape,
    type AppInstanceVerificationResult,
} from '@deployer/shared/core/modules/platform-ingress/services/app-instance.service'

import { PlatformController } from './platform.controller'

const NOW = new Date('2026-12-16T00:00:00.000Z')
const TOKEN = 'raw-app-instance-token'
const INSTANCE_ID = '11111111-1111-4111-8111-111111111111'

function verified(
    overrides: {
        readonly status?: 'active' | 'stale'
        readonly expiresAt?: Date
    } = {}
): AppInstanceVerificationResult {
    const expiresAt =
        overrides.expiresAt ?? new Date(NOW.getTime() + 86_400_000)
    return {
        ok: true,
        claims: {
            kind: 'app_instance',
            scopes: [APP_INSTANCE_HEARTBEAT_SCOPE],
        },
        instance: {
            id: INSTANCE_ID,
            label: 'Web app',
            kind: 'external',
            status: overrides.status ?? 'active',
            createdByUserId: null,
            lastSeenAt: NOW,
            expiresAt,
            revokedAt: null,
            tokenGeneration: 2,
            claims: {
                kind: 'app_instance',
                scopes: [APP_INSTANCE_HEARTBEAT_SCOPE],
            },
            createdAt: NOW,
            updatedAt: NOW,
        },
    }
}

function makeWorld(options: {
    readonly token?: string | null
    readonly result?: AppInstanceVerificationResult
    readonly lastSeenAt?: Date | null
}) {
    const verifyToken = vi.fn(() =>
        Effect.succeed(options.result ?? verified())
    )
    const heartbeat = vi.fn(() =>
        Effect.succeed(
            options.lastSeenAt === undefined ? NOW : options.lastSeenAt
        )
    )
    const service = {
        verifyToken,
        heartbeat,
    } as unknown as AppInstanceServiceShape
    const headers = new Headers()
    const token = options.token === undefined ? TOKEN : options.token
    if (token !== null) headers.set('x-app-instance-token', token)
    const context = {
        request: new Request(
            'http://svc-fleet.test/platform/app-instances/heartbeat',
            { method: 'POST', headers }
        ),
        ...effectContext(
            Context.make(AppInstanceService, service).pipe(
                Context.add(SessionResolver, {
                    resolve: () => Effect.succeed(null),
                })
            )
        ),
    }
    return { verifyToken, heartbeat, context }
}

const controller = new PlatformController()

describe('PlatformController app-instance heartbeat lifecycle', () => {
    it('verifies the token with the heartbeat scope, calls heartbeat and bounds renewUntil by expiresAt', async () => {
        const expiresAt = new Date(NOW.getTime() + 60_000)
        const world = makeWorld({
            result: verified({ expiresAt }),
            lastSeenAt: NOW,
        })
        const response = await callProcedure<{
            status: number
            body: { renewUntil: Date; expiresAt?: Date }
        }>(
            controller.heartbeat(),
            { body: {}, headers: { 'x-app-instance-token': TOKEN } },
            world.context
        )
        expect(world.verifyToken).toHaveBeenCalledWith(TOKEN, {
            requiredScope: APP_INSTANCE_HEARTBEAT_SCOPE,
            allowStale: true,
        })
        expect(world.heartbeat).toHaveBeenCalledWith(TOKEN)
        expect(response.status).toBe(201)
        expect(response.body.renewUntil).toEqual(expiresAt)
        expect(response.body.renewUntil.getTime()).toBeLessThanOrEqual(
            expiresAt.getTime()
        )
    })

    it('reactivates a stale instance through the heartbeat route', async () => {
        const world = makeWorld({
            result: verified({ status: 'stale' }),
            lastSeenAt: NOW,
        })
        const response = await callProcedure<{
            status: number
            body: { renewUntil: Date }
        }>(
            controller.heartbeat(),
            { body: {}, headers: { 'x-app-instance-token': TOKEN } },
            world.context
        )
        expect(response.status).toBe(201)
        expect(world.heartbeat).toHaveBeenCalledWith(TOKEN)
        expect(response.body.renewUntil).toEqual(
            new Date(NOW.getTime() + STALE_AFTER_MS)
        )
    })

    it('answers 401 for missing/revoked/expired/stale tokens and 403 for scope or claim failures', async () => {
        const missing = makeWorld({ token: null })
        await expect(
            callProcedure(
                controller.heartbeat(),
                { body: {}, headers: {} },
                missing.context
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(missing.heartbeat).not.toHaveBeenCalled()

        for (const reason of [
            'unknown',
            'revoked',
            'expired',
            'stale',
        ] as const) {
            const world = makeWorld({
                result: { ok: false, reason },
            })
            await expect(
                callProcedure(
                    controller.heartbeat(),
                    { body: {}, headers: { 'x-app-instance-token': TOKEN } },
                    world.context
                )
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
            expect(world.heartbeat).not.toHaveBeenCalled()
        }

        for (const reason of ['invalid_claims', 'scope_missing'] as const) {
            const world = makeWorld({
                result: { ok: false, reason },
            })
            await expect(
                callProcedure(
                    controller.heartbeat(),
                    { body: {}, headers: { 'x-app-instance-token': TOKEN } },
                    world.context
                )
            ).rejects.toMatchObject({
                code: 'FORBIDDEN',
                message: expect.stringContaining(reason),
            })
            expect(world.heartbeat).not.toHaveBeenCalled()
        }
    })

    it('answers 401 when heartbeat loses the race with revocation/expiry', async () => {
        const world = makeWorld({ lastSeenAt: null })
        await expect(
            callProcedure(
                controller.heartbeat(),
                { body: {}, headers: { 'x-app-instance-token': TOKEN } },
                world.context
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(world.verifyToken).toHaveBeenCalledTimes(1)
        expect(world.heartbeat).toHaveBeenCalledWith(TOKEN)
    })
})
