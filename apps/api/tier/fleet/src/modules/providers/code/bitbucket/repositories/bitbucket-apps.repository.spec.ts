import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { FleetDb } from '@/core/database/fleet-db'

import {
    BitbucketAppsStore,
    bitbucketAccountUrl,
    isUnderBitbucketWorkspace,
    normalizeBitbucketWorkspace,
} from './bitbucket-apps.repository'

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

describe('BitbucketAppsStore', () => {
    it('normalizes workspace identity and recognizes repositories under it', () => {
        expect(normalizeBitbucketWorkspace('  Acme/ ')).toBe('acme')
        expect(bitbucketAccountUrl('Acme')).toBe('https://bitbucket.org/acme')
        expect(
            isUnderBitbucketWorkspace('https://bitbucket.org/acme/app', 'ACME')
        ).toBe(true)
        expect(
            isUnderBitbucketWorkspace(
                'https://bitbucket.org/acme-other/app',
                'acme'
            )
        ).toBe(false)
    })

    it('finds the active account with the longest matching workspace and its credential', async () => {
        const rows = [
            {
                id: 'bb-1',
                workspace: 'acme',
                username: 'bot',
                authType: 'app_password',
                accessToken: 'tok-acme',
            },
            {
                id: 'bb-2',
                workspace: 'acme-team',
                username: 'bot',
                authType: 'access_token',
                accessToken: 'tok-team',
            },
        ]
        expect(
            await run(
                BitbucketAppsStore.live.findAccountForRepositoryUrl(
                    'https://bitbucket.org/acme-team/app'
                ),
                rows
            )
        ).toEqual(rows[1])
        expect(
            await run(
                BitbucketAppsStore.live.findAccountForRepositoryUrl(
                    'https://bitbucket.org/other/app'
                ),
                rows
            )
        ).toBeNull()
    })

    it('answers the created row, or null when the insert returned none', async () => {
        const input = {
            name: 'main',
            workspace: 'acme',
            username: 'deploy-bot',
            authType: 'app_password',
            accessToken: 'app-password',
        }
        expect(
            await run(BitbucketAppsStore.live.create(input), [
                { id: 'bb-1', ...input },
            ])
        ).toMatchObject({ id: 'bb-1' })
        expect(await run(BitbucketAppsStore.live.create(input), [])).toBeNull()
    })

    it('lists only active accounts that have a webhook secret as verification candidates', async () => {
        expect(
            await run(BitbucketAppsStore.live.findActiveWebhookAccounts(), [
                {
                    id: 'bb-1',
                    workspace: 'Acme',
                    webhookSecret: 'secret',
                },
                {
                    id: 'bb-2',
                    workspace: 'other',
                    webhookSecret: null,
                },
            ])
        ).toEqual([
            {
                id: 'bb-1',
                workspace: 'acme',
                webhookSecret: 'secret',
            },
        ])
    })

    it('claims a delivery when the insert returned a row, and reports a replay when it did not', async () => {
        const input = {
            appId: 'bb-1',
            event: 'push',
            deliveryId: 'derived:event-1',
            payload: { push: { changes: [] } },
        }
        expect(
            await run(BitbucketAppsStore.live.claimWebhookDelivery(input), [
                { id: 'e1' },
            ])
        ).toBe(true)
        expect(
            await run(BitbucketAppsStore.live.claimWebhookDelivery(input), [])
        ).toBe(false)
    })
})
