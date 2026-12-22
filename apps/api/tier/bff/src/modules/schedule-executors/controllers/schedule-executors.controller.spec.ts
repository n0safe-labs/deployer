import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { ScheduleExecutorsService } from '../services/schedule-executors.service'

import { ScheduleExecutorsController } from './schedule-executors.controller'

const SERVICE_ID = '44444444-4444-4444-8444-444444444444'
const SCHEDULE_ID = '22222222-2222-4222-8222-222222222222'

const state = {
    scheduleId: SCHEDULE_ID,
    mappings: [],
    operations: [],
    generatedAt: '2026-12-16T01:00:00.000Z',
}

function makeWorld(authenticated: boolean) {
    const executors = {
        status: vi.fn(() => Effect.succeed(state)),
        configure: vi.fn(() =>
            Effect.succeed({ mapping: null, operation: {} })
        ),
    }
    const session: UserSession | null = authenticated
        ? ({
              session: { id: 'session-1' },
              user: {
                  id: 'owner-1',
                  role: 'user',
                  name: 'Ada Lovelace',
                  email: 'ada@example.test',
              },
          } as unknown as UserSession)
        : null
    const request = new Request('http://bff.test/rpc')
    const auth = new AuthUtilsEmpty()
    const context = {
        request,
        auth,
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(Context.add(ScheduleExecutorsService, executors as never)),
    }
    return { executors, context }
}

describe('bff ScheduleExecutorsController access', () => {
    it('refuses anonymous callers with 401 and declares the auth+delegation path', async () => {
        const { executors, context } = makeWorld(false)
        await expect(
            call(
                new ScheduleExecutorsController().status(),
                {
                    params: { serviceId: SERVICE_ID, scheduleId: SCHEDULE_ID },
                    query: { limit: 20 },
                },
                { context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(executors.status).not.toHaveBeenCalled()
    })

    it('delegates access to the runtime and forwards params/query for authenticated callers', async () => {
        const { executors, context } = makeWorld(true)
        await expect(
            call(
                new ScheduleExecutorsController().status(),
                {
                    params: { serviceId: SERVICE_ID, scheduleId: SCHEDULE_ID },
                    query: { limit: 20 },
                },
                { context }
            )
        ).resolves.toEqual(state)
        expect(executors.status).toHaveBeenCalledWith(SERVICE_ID, SCHEDULE_ID, {
            limit: 20,
        })
    })
})
