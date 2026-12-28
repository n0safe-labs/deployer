import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    AuthUtilsEmpty,
    type UserSession,
} from '@/core/modules/auth/orpc/auth-utils/auth-utils'
import { SessionResolver } from '@/core/modules/auth/orpc/session-resolver/session-resolver'

import { FeatureFlagService } from '../services/feature-flag.service'

import { FeatureFlagController } from './feature-flag.controller'

const FLAG_ID = '11111111-1111-4111-8111-111111111111'

const flag = {
    id: FLAG_ID,
    key: 'checkout.v2',
    name: 'Checkout v2',
    description: '',
    kind: 'boolean' as const,
    value: true,
    enabled: true,
    scopeKind: 'platform' as const,
    scopeRef: 'platform',
    projectId: null,
    environmentId: null,
    serviceId: null,
    priority: 0,
    rolloutPercentage: 100,
    rowVersion: 1,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
}

function makeWorld(role: string | null) {
    const flags = {
        list: vi.fn(() =>
            Effect.succeed({
                items: [flag],
                generatedAt: '2026-12-01T00:00:00.000Z',
            })
        ),
        get: vi.fn(() => Effect.succeed(flag)),
        create: vi.fn(() => Effect.succeed(flag)),
        update: vi.fn(() => Effect.succeed(flag)),
        remove: vi.fn(() => Effect.succeed({ deleted: true })),
        evaluate: vi.fn(() =>
            Effect.succeed({
                key: 'checkout.v2',
                value: true,
                kind: 'boolean' as const,
                source: 'fallback' as const,
                reason: 'unknown' as const,
                flagId: null,
                scopeKind: null,
            })
        ),
        events: vi.fn(() =>
            Effect.succeed({
                events: [],
                generatedAt: '2026-12-01T00:00:00.000Z',
            })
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
        }).pipe(Context.add(FeatureFlagService, flags as never)),
    }
    return { flags, context }
}

const controller = new FeatureFlagController()

describe('feature-flag controller access', () => {
    it('refuses an anonymous caller with 401 before reaching the service', async () => {
        const { flags, context } = makeWorld(null)

        await expect(
            call(controller.list(), { query: {} }, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(flags.list).not.toHaveBeenCalled()
    })

    it('refuses a non-admin role with FORBIDDEN before reaching the service', async () => {
        const { flags, context } = makeWorld('viewer')

        await expect(
            call(controller.list(), { query: {} }, { context })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.create(),
                {
                    key: 'checkout.v2',
                    name: 'Checkout',
                    kind: 'boolean',
                    value: true,
                    scopeKind: 'platform',
                    projectId: null,
                    environmentId: null,
                    serviceId: null,
                },
                { context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(flags.list).not.toHaveBeenCalled()
        expect(flags.create).not.toHaveBeenCalled()
    })

    it('forwards an admin request to the service and returns the runtime answer', async () => {
        const { flags, context } = makeWorld('admin')

        await expect(
            call(controller.get(), { params: { id: FLAG_ID } }, { context })
        ).resolves.toMatchObject({ id: FLAG_ID })
        expect(flags.get).toHaveBeenCalledWith(FLAG_ID)

        await expect(
            call(
                controller.delete(),
                {
                    params: { id: FLAG_ID },
                    query: { rowVersion: 2, note: 'gone' },
                },
                { context }
            )
        ).resolves.toEqual({ deleted: true })
        expect(flags.remove).toHaveBeenCalledWith(FLAG_ID, {
            rowVersion: 2,
            note: 'gone',
        })
    })
})
