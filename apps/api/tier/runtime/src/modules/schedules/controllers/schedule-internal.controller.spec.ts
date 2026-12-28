import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { ServiceScheduleRepository } from '../repositories/service-schedule.repository'

import { ScheduleInternalController } from './schedule-internal.controller'

// The signed-actor check is the shared middleware's concern; here it lets the
// call through so validation, the access declaration and the Effect handler run.
vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async () => {
        const { os } = await import('@orpc/server')
        const passThrough = () => os.$context().middleware(({ next }) => next())
        return { requireSystemActor: passThrough }
    }
)

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'

const schedules = [
    {
        name: 'nightly',
        enabled: true,
        kind: 'cron',
        expression: '0 3 * * *',
        timezone: 'UTC',
        overlap: 'skip',
        command: 'bun run backup',
        steps: null,
        retries: 2,
        timeoutSeconds: 600,
        ttlSeconds: 3600,
    },
    {
        name: 'cleanup',
        enabled: false,
        kind: 'interval',
        expression: '15m',
        timezone: 'Europe/Berlin',
        overlap: 'replace',
        command: null,
        steps: [
            {
                name: 'cleanup',
                command: 'echo clean',
                timeoutSeconds: 30,
            },
        ],
        retries: 0,
        timeoutSeconds: 120,
        ttlSeconds: 300,
    },
]

describe('ScheduleInternalController', () => {
    let controller: ScheduleInternalController
    let repository: { create: ReturnType<typeof vi.fn> }
    let runtimeDb: {
        db: { transaction: ReturnType<typeof vi.fn> }
    }
    let context: ReturnType<
        typeof effectContext<DatabasePort | ServiceScheduleRepository>
    >

    beforeEach(() => {
        repository = {
            create: vi.fn(() => Effect.succeed({} as never)),
        }
        runtimeDb = {
            db: {
                transaction: vi.fn(
                    (run: (tx: unknown) => Effect.Effect<unknown>) =>
                        run({} as never)
                ),
            },
        }
        context = effectContext(
            Context.empty().pipe(
                Context.add(DatabasePort, runtimeDb as never),
                Context.add(ServiceScheduleRepository, repository as never)
            )
        )
        controller = new ScheduleInternalController()
    })

    function call<TOutput>(input: unknown) {
        return callProcedure<TOutput>(
            controller.importSchedules(),
            input,
            context
        )
    }

    it('imports every schedule for the service atomically, preserving its fields', async () => {
        const result = await call<{ imported: number }>({
            serviceId: SERVICE_ID,
            schedules,
        })

        expect(result).toEqual({ imported: 2 })
        expect(runtimeDb.db.transaction).toHaveBeenCalledTimes(1)
        expect(repository.create).toHaveBeenCalledTimes(2)
        expect(repository.create).toHaveBeenNthCalledWith(1, {
            serviceId: SERVICE_ID,
            name: 'nightly',
            enabled: true,
            kind: 'cron',
            expression: '0 3 * * *',
            timezone: 'UTC',
            overlap: 'skip',
            command: 'bun run backup',
            steps: null,
            retries: 2,
            missedRunPolicy: 'run_once',
            retryBackoffSeconds: 0,
            timeoutSeconds: 600,
            ttlSeconds: 3600,
        })
        expect(repository.create).toHaveBeenNthCalledWith(2, {
            serviceId: SERVICE_ID,
            name: 'cleanup',
            enabled: false,
            kind: 'interval',
            expression: '15m',
            timezone: 'Europe/Berlin',
            overlap: 'replace',
            command: null,
            steps: [
                {
                    name: 'cleanup',
                    command: 'echo clean',
                    timeoutSeconds: 30,
                },
            ],
            retries: 0,
            missedRunPolicy: 'run_once',
            retryBackoffSeconds: 0,
            timeoutSeconds: 120,
            ttlSeconds: 300,
        })
    })
})
