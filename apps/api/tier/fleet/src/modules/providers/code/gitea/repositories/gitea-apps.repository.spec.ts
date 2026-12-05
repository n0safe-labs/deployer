import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { FleetDb } from '@/core/database/fleet-db'

import { GiteaAppsStore } from './gitea-apps.repository'

/** A Drizzle stand-in: every builder call answers the builder, awaiting it answers `rows`. */
function run<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    rows: unknown[]
): Promise<A> {
    const builder: object = new Proxy(
        {},
        {
            get(_target, key) {
                if (key === 'then')
                    return (resolve: (value: unknown) => void) => {
                        resolve(rows)
                    }
                return () => builder
            },
        }
    )
    const database = {
        use: (use: (db: object) => Promise<unknown>) =>
            Effect.tryPromise({
                try: () => use(builder),
                catch: (cause) => cause,
            }),
    }
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(FleetDb, database as never)
        ) as Effect.Effect<A, E>
    )
}

describe('GiteaAppsStore', () => {
    it('finds an account by name, or null when there is none', async () => {
        expect(
            await run(GiteaAppsStore.live.findByName('main'), [{ id: 'g1' }])
        ).toEqual({ id: 'g1' })
        expect(await run(GiteaAppsStore.live.findByName('main'), [])).toBeNull()
    })

    it('finds the active account with the longest matching URL and its token', async () => {
        const rows = [
            {
                id: 'g1',
                url: 'https://gitea.example.com',
                accessToken: 'tok-root',
            },
            {
                id: 'g2',
                url: 'https://gitea.example.com/team',
                accessToken: 'tok-team',
            },
        ]
        expect(
            await run(
                GiteaAppsStore.live.findAccountForRepositoryUrl(
                    'https://gitea.example.com/team/app'
                ),
                rows
            )
        ).toEqual(rows[1])
        expect(
            await run(
                GiteaAppsStore.live.findAccountForRepositoryUrl(
                    'https://other.example.com/team/app'
                ),
                rows
            )
        ).toBeNull()
    })

    it('answers the created row with the validated login, or null when the insert returned none', async () => {
        const input = {
            name: 'main',
            url: 'https://gitea.example.com',
            username: 'acme',
            accessToken: 'tok',
        }
        expect(
            await run(GiteaAppsStore.live.create(input), [
                { id: 'g1', ...input },
            ])
        ).toMatchObject({ id: 'g1', username: 'acme' })
        expect(await run(GiteaAppsStore.live.create(input), [])).toBeNull()
    })

    it('answers the removed id, or null when the account did not exist', async () => {
        expect(
            await run(GiteaAppsStore.live.deleteById('g1'), [{ id: 'g1' }])
        ).toEqual({ id: 'g1' })
        expect(await run(GiteaAppsStore.live.deleteById('g1'), [])).toBeNull()
    })

    it('lists only active accounts that have a webhook secret as verification candidates', async () => {
        expect(
            await run(GiteaAppsStore.live.findActiveWebhookAccounts(), [
                {
                    id: 'g1',
                    url: 'https://gitea.example.com',
                    webhookSecret: 'secret',
                },
                {
                    id: 'g2',
                    url: 'https://gitea.other.com',
                    webhookSecret: null,
                },
            ])
        ).toEqual([
            {
                id: 'g1',
                url: 'https://gitea.example.com',
                webhookSecret: 'secret',
            },
        ])
    })

    it('claims a delivery when the insert returned a row, and reports a replay when it did not', async () => {
        const input = {
            appId: 'g1',
            event: 'push',
            deliveryId: 'delivery-1',
            payload: { ref: 'refs/heads/main' },
        }
        expect(
            await run(GiteaAppsStore.live.claimWebhookDelivery(input), [
                { id: 'e1' },
            ])
        ).toBe(true)
        expect(
            await run(GiteaAppsStore.live.claimWebhookDelivery(input), [])
        ).toBe(false)
    })
})
