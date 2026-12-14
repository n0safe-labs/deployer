import { Test } from '@nestjs/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { TestingModule } from '@nestjs/testing'

/**
 * ioredis must never open a socket in a unit test. The selection under test is
 * the module's, not the client's.
 */
class FakeRedis {}

vi.mock('ioredis', () => ({ default: FakeRedis }))

describe('RelayStoreModule fanout selection', () => {
    afterEach(() => {
        vi.unstubAllEnvs()
        vi.resetModules()
    })

    it('uses the in-memory fanout without RELAY_REDIS_URL', async () => {
        vi.stubEnv('RELAY_REDIS_URL', '')
        const moduleRef = await compileRelayStoreModule()
        const { SessionFanout } = await import('./fanout/session-fanout')

        try {
            expect(moduleRef.get(SessionFanout)).toBeInstanceOf(
                SessionFanout.live
            )
        } finally {
            await moduleRef.close()
        }
    })

    it('uses the Redis fanout when RELAY_REDIS_URL is set', async () => {
        vi.stubEnv('RELAY_REDIS_URL', 'redis://127.0.0.1:6379')
        const moduleRef = await compileRelayStoreModule()
        const { SessionFanout } = await import('./fanout/session-fanout')
        const { RedisSessionFanout } =
            await import('./fanout/redis-session-fanout')

        try {
            expect(moduleRef.get(SessionFanout)).toBeInstanceOf(
                RedisSessionFanout
            )
        } finally {
            await moduleRef.close()
        }
    })
})

async function compileRelayStoreModule(): Promise<TestingModule> {
    const { RelayStoreModule } = await import('./relay-store.module')
    const moduleRef = await Test.createTestingModule({
        imports: [RelayStoreModule],
    }).compile()
    await moduleRef.init()
    return moduleRef
}
