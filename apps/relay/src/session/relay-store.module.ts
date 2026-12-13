import Redis from 'ioredis'

import { createModuleContext } from '@deployer/nest-effect'

import { RedisSessionFanout } from './fanout/redis-session-fanout'
import { RedisSessionStore } from './store/redis-session-store'
import { SessionFanout } from './fanout/session-fanout'
import { SessionStore } from './store/session-store'

/**
 * The two ports and their implementations. Redis is selected when the relay is
 * deployed with `RELAY_REDIS_URL`; otherwise the in-memory store and fanout are
 * used for local/dev.
 *
 * The URL is read lazily, inside the factories, not at module load: a test stubs
 * `RELAY_REDIS_URL` before importing the module, and a deployment may inject it
 * through the process environment after this file is parsed.
 */
let redis: Redis | null | undefined

function redisClient(): Redis | null {
    if (redis !== undefined) return redis
    const redisUrl = process.env.RELAY_REDIS_URL
    redis =
        redisUrl === undefined || redisUrl === ''
            ? null
            : new Redis(redisUrl, {
                  maxRetriesPerRequest: 2,
                  enableOfflineQueue: false,
              })
    return redis
}

export class RelayStoreModule extends createModuleContext({
    providers: [
        {
            provide: SessionStore,
            useFactory: () => {
                const client = redisClient()
                return client === null
                    ? new SessionStore.live()
                    : new RedisSessionStore(client)
            },
        },
        {
            provide: SessionFanout,
            useFactory: () => {
                const client = redisClient()
                return client === null
                    ? new SessionFanout.live()
                    : new RedisSessionFanout(client)
            },
        },
    ],
    exports: [SessionStore, SessionFanout],
}) {}
