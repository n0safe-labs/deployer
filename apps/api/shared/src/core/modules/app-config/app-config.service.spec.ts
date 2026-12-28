import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformDatabasePort } from '../database/storage'
import { PlatformControlStore } from '../platform-control/platform-control.store'
import { AppConfigService } from './app-config.service'

import type { PlatformControlStoreShape } from '../platform-control/platform-control.store'

function fakeDatabase(rows: readonly Record<string, unknown>[]) {
    const select = vi.fn(() => {
        const query = Effect.succeed([...rows]) as Effect.Effect<
            Record<string, unknown>[]
        > &
            Record<string, unknown>
        Object.assign(query, {
            from: () => query,
            where: () => query,
            limit: () => query,
        })
        return query
    })
    return { database: { db: { select } } as never, select }
}

const oauth = {
    clientId: 'client-id',
    clientSecret: 'client-secret',
}

describe('AppConfigService fallback', () => {
    it('reads through PlatformDatabasePort when no platform control store is present', async () => {
        const { database, select } = fakeDatabase([
            { value: JSON.stringify(oauth) },
        ])
        const service = new AppConfigService.live()

        const config = await Effect.runPromise(
            service
                .getGitHubOAuthConfig()
                .pipe(Effect.provideService(PlatformDatabasePort, database))
        )

        expect(config).toEqual(oauth)
        expect(select).toHaveBeenCalledTimes(1)
    })

    it('prefers the platform control store without touching PlatformDatabasePort', async () => {
        const { database, select } = fakeDatabase([])
        const getConfig = vi.fn(() =>
            Effect.succeed({
                value: JSON.stringify(oauth),
                updatedAt: new Date(),
                updatedBy: null,
            })
        )
        const store = { getConfig } as unknown as PlatformControlStoreShape
        const service = new AppConfigService.live()

        const config = await Effect.runPromise(
            service.getGitHubOAuthConfig().pipe(
                Effect.provideService(PlatformControlStore, store),
                Effect.provideService(PlatformDatabasePort, database)
            )
        )

        expect(config).toEqual(oauth)
        expect(getConfig).toHaveBeenCalledWith('github_oauth')
        expect(select).not.toHaveBeenCalled()
    })
})
