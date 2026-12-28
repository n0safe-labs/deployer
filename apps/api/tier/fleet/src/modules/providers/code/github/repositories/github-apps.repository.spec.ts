import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { PlatformDatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PlatformControlStore } from '@deployer/shared/core/modules/platform-control/platform-control.store'

import { FleetDb } from '@/core/database/fleet-db'

import { GithubAppsStore } from './github-apps.repository'

/**
 * A Drizzle stand-in: every builder call answers the same builder (recording its name), and
 * yielding the builder answers the next queued result, or fails when it is an Error.
 */
function fakeHandle(results: unknown[]) {
    const calls: string[] = []
    const queue = [...results]
    const builderFor = (result: unknown): object => {
        const effect =
            result instanceof Error ? Effect.fail(result) : Effect.succeed(result)
        const builder: object = new Proxy(effect, {
            get(target, key) {
                if (key === 'then') return undefined
                if (Reflect.has(target, key)) return Reflect.get(target, key)
                return () => {
                    calls.push(typeof key === 'string' ? key : 'symbol')
                    return builder
                }
            },
        })
        return builder
    }
    const db: object = new Proxy(
        {},
        {
            get(target, key) {
                if (Reflect.has(target, key)) return Reflect.get(target, key)
                return () => {
                    calls.push(typeof key === 'string' ? key : 'symbol')
                    return builderFor(queue.shift())
                }
            },
        }
    )
    return { calls, database: { db: db as never } }
}

/**
 * The store over distinct fleet and platform fakes (split mode), or one shared fake (shared mode).
 * `PlatformControlStore` is provided when `store` is given.
 */
function fakeDb(
    fleetResults: unknown[],
    platformResults: unknown[] = [],
    options: { shared?: boolean; store?: unknown } = {}
) {
    const fleet = fakeHandle(fleetResults)
    const platform = options.shared ? fleet : fakeHandle(platformResults)
    /** The store, run over the fake databases. */
    const run = <A, E, R>(
        effect: Effect.Effect<A, E, R>,
        store = options.store
    ): Promise<A> => {
        const base = effect.pipe(
            Effect.provideService(FleetDb, fleet.database as never),
            Effect.provideService(
                PlatformDatabasePort,
                platform.database as never
            )
        ) as Effect.Effect<A, E>
        return Effect.runPromise(
            store === undefined
                ? base
                : (base.pipe(
                      Effect.provideService(
                          PlatformControlStore,
                          store as never
                      )
                  ) as Effect.Effect<A, E>)
        )
    }
    return {
        run,
        calls: fleet.calls,
        fleetCalls: fleet.calls,
        platformCalls: platform.calls,
    }
}

describe('GithubAppsStore', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    describe('claimWebhookDelivery', () => {
        it('is true for the first delivery: the insert returned its row', async () => {
            const { run, calls } = fakeDb([[{ id: 'evt-1' }]])

            expect(
                await run(
                    GithubAppsStore.live.claimWebhookDelivery({
                        event: 'push',
                        deliveryId: 'd-1',
                        payload: {},
                    })
                )
            ).toBe(true)
            expect(calls).toContain('onConflictDoNothing')
        })

        it('is false for a redelivery: the conflicting insert returned nothing', async () => {
            const { run } = fakeDb([[]])

            expect(
                await run(
                    GithubAppsStore.live.claimWebhookDelivery({
                        event: 'push',
                        deliveryId: 'd-1',
                        payload: {},
                    })
                )
            ).toBe(false)
        })
    })

    describe('getWebhookSecret', () => {
        it('selects the secret of the app named by the target-id header', async () => {
            const { run } = fakeDb([[{ secret: 'app-secret' }]])

            expect(await run(GithubAppsStore.live.getWebhookSecret('42'))).toBe(
                'app-secret'
            )
        })

        it('falls back to the single active app when the header is absent', async () => {
            const { run } = fakeDb([[{ secret: 'app-secret' }]])

            expect(await run(GithubAppsStore.live.getWebhookSecret())).toBe(
                'app-secret'
            )
        })

        it('falls back to the legacy github_webhook config on the platform database', async () => {
            const { run, fleetCalls, platformCalls } = fakeDb(
                [[]],
                [
                    [
                        {
                            key: 'github_webhook',
                            value: JSON.stringify({ webhookSecret: 's3cret' }),
                        },
                    ],
                ]
            )

            expect(await run(GithubAppsStore.live.getWebhookSecret())).toBe(
                's3cret'
            )
            expect(fleetCalls.filter((call) => call === 'select')).toHaveLength(
                1
            )
            expect(
                platformCalls.filter((call) => call === 'select')
            ).toHaveLength(1)
            expect(platformCalls).toEqual(
                expect.arrayContaining(['select', 'from', 'where', 'limit'])
            )
        })

        it('works when FleetDb and PlatformDatabasePort share one handle (shared mode)', async () => {
            const { run } = fakeDb(
                [
                    [],
                    [
                        {
                            key: 'github_webhook',
                            value: JSON.stringify({ webhookSecret: 'shared' }),
                        },
                    ],
                ],
                [],
                { shared: true }
            )

            expect(await run(GithubAppsStore.live.getWebhookSecret())).toBe(
                'shared'
            )
        })

        it('is null when the config is absent, has no secret, or is not JSON', async () => {
            expect(
                await fakeDb([[]], [[]]).run(
                    GithubAppsStore.live.getWebhookSecret()
                )
            ).toBeNull()
            expect(
                await fakeDb([[]], [[{ value: JSON.stringify({}) }]]).run(
                    GithubAppsStore.live.getWebhookSecret()
                )
            ).toBeNull()
            expect(
                await fakeDb([[]], [[{ value: '{not json' }]]).run(
                    GithubAppsStore.live.getWebhookSecret()
                )
            ).toBeNull()
        })

        it('is null when the database is not available, so the webhook guard fails closed', async () => {
            const { run } = fakeDb([new Error('connection refused')])

            expect(
                await run(GithubAppsStore.live.getWebhookSecret())
            ).toBeNull()
        })

        it('is null when the platform database is not available', async () => {
            const { run } = fakeDb(
                [[]],
                [new Error('platform connection refused')]
            )

            expect(
                await run(GithubAppsStore.live.getWebhookSecret())
            ).toBeNull()
        })

        it('prefers PlatformControlStore without touching the platform database', async () => {
            const getConfig = vi.fn(() =>
                Effect.succeed({
                    key: 'github_webhook',
                    value: JSON.stringify({ webhookSecret: 'from-store' }),
                    updatedAt: new Date(),
                    updatedBy: null,
                })
            )
            const { run, platformCalls } = fakeDb([[]], [], {
                store: { getConfig },
            })

            expect(await run(GithubAppsStore.live.getWebhookSecret())).toBe(
                'from-store'
            )
            expect(getConfig).toHaveBeenCalledWith('github_webhook')
            expect(platformCalls).toEqual([])
        })
    })

    describe('manifest state', () => {
        it('writes manifest state through PlatformDatabasePort, not FleetDb', async () => {
            const { run, fleetCalls, platformCalls } = fakeDb([], [[]])

            await run(
                GithubAppsStore.live.putManifestState('tok', {
                    userId: 'u1',
                    expiresAt: new Date(Date.now() + 60_000).toISOString(),
                })
            )

            expect(platformCalls).toEqual(
                expect.arrayContaining([
                    'insert',
                    'values',
                    'onConflictDoUpdate',
                ])
            )
            expect(fleetCalls).toEqual([])
        })

        it('consumes manifest state through PlatformDatabasePort, not FleetDb', async () => {
            const { run, fleetCalls, platformCalls } = fakeDb(
                [],
                [
                    [
                        {
                            value: JSON.stringify({
                                userId: 'u1',
                                expiresAt: new Date(
                                    Date.now() + 60_000
                                ).toISOString(),
                            }),
                        },
                    ],
                ]
            )

            expect(
                await run(
                    GithubAppsStore.live.consumeManifestState('tok', 'u1')
                )
            ).toBe(true)
            expect(platformCalls).toEqual(
                expect.arrayContaining(['delete', 'where', 'returning'])
            )
            expect(fleetCalls).toEqual([])
        })

        it('answers false when the platform manifest row is absent', async () => {
            const { run, fleetCalls, platformCalls } = fakeDb([], [[]])

            expect(
                await run(
                    GithubAppsStore.live.consumeManifestState('tok', 'u1')
                )
            ).toBe(false)
            expect(platformCalls).toContain('delete')
            expect(fleetCalls).toEqual([])
        })

        it('prefers PlatformControlStore for manifest state without touching either database', async () => {
            const upsertConfig = vi.fn(() => Effect.void)
            const deleteConfig = vi.fn(() =>
                Effect.succeed({
                    value: JSON.stringify({
                        userId: 'u1',
                        expiresAt: new Date(Date.now() + 60_000).toISOString(),
                    }),
                })
            )
            const { run, fleetCalls, platformCalls } = fakeDb([], [], {
                store: { upsertConfig, deleteConfig },
            })

            await run(
                GithubAppsStore.live.putManifestState('tok', {
                    userId: 'u1',
                    expiresAt: new Date(Date.now() + 60_000).toISOString(),
                })
            )
            expect(upsertConfig).toHaveBeenCalledWith(
                expect.objectContaining({
                    key: 'github.manifest.state.tok',
                    updatedBy: 'u1',
                })
            )

            expect(
                await run(
                    GithubAppsStore.live.consumeManifestState('tok', 'u1')
                )
            ).toBe(true)
            expect(deleteConfig).toHaveBeenCalledWith(
                'github.manifest.state.tok'
            )
            expect(fleetCalls).toEqual([])
            expect(platformCalls).toEqual([])
        })
    })

    describe('findServicesBySourceUrl', () => {
        const serviceRow = (id: string, sourceUrl: string | null) => ({
            id,
            providerConfig: sourceUrl === null ? null : { sourceUrl },
        })

        it('matches the repository URL ignoring case, surrounding spaces and trailing slashes', async () => {
            const { run } = fakeDb([
                [
                    serviceRow('svc-a', 'https://github.com/other/repo'),
                    serviceRow('svc-b', '  HTTPS://GitHub.com/Org/Repo// '),
                ],
            ])

            expect(
                await run(
                    GithubAppsStore.live.findServicesBySourceUrl(
                        'https://github.com/org/repo/'
                    )
                )
            ).toMatchObject([{ id: 'svc-b' }])
        })

        it('returns EVERY service linked to one repository (a monorepo)', async () => {
            const { run } = fakeDb([
                [
                    serviceRow('svc-a', 'https://github.com/org/repo'),
                    serviceRow('svc-b', 'https://github.com/org/repo/'),
                    serviceRow('svc-c', 'https://github.com/other/repo'),
                ],
            ])

            const found = await run(
                GithubAppsStore.live.findServicesBySourceUrl(
                    'https://github.com/org/repo'
                )
            )

            expect(found.map((row) => row.id)).toEqual(['svc-a', 'svc-b'])
        })

        it('is empty when no service is linked to the repository', async () => {
            const { run } = fakeDb([
                [
                    serviceRow('svc-a', null),
                    serviceRow('svc-b', 'https://github.com/other/repo'),
                ],
            ])

            expect(
                await run(
                    GithubAppsStore.live.findServicesBySourceUrl(
                        'https://github.com/org/repo'
                    )
                )
            ).toEqual([])
        })
    })

    describe('rows', () => {
        it('answers null when an insert or an update returned no row', async () => {
            const input = {
                name: 'n',
                appId: '1',
                clientId: 'c',
                clientSecret: 's',
                privateKey: 'k',
                webhookSecret: 'w',
            }
            expect(
                await fakeDb([[]]).run(GithubAppsStore.live.create(input))
            ).toBeNull()
            expect(
                await fakeDb([[]]).run(
                    GithubAppsStore.live.updateById('missing', { name: 'x' })
                )
            ).toBeNull()
            expect(
                await fakeDb([[]]).run(
                    GithubAppsStore.live.setInstallationByName('missing', '42')
                )
            ).toBeNull()
        })

        it('answers whether an installation id matched an app', async () => {
            expect(
                await fakeDb([[{ id: 'a1' }]]).run(
                    GithubAppsStore.live.setInstallation('7', '42')
                )
            ).toBe(true)
            expect(
                await fakeDb([[]]).run(
                    GithubAppsStore.live.setInstallation('7', null)
                )
            ).toBe(false)
        })

        it('scopes provider apps by id when given, else to the active ones', async () => {
            const scoped = fakeDb([[{ id: 'a1' }]])
            await scoped.run(GithubAppsStore.live.findProviderApps('a1'))
            expect(scoped.calls).toContain('limit')

            const active = fakeDb([[{ id: 'a1' }]])
            await active.run(GithubAppsStore.live.findProviderApps())
            expect(active.calls).not.toContain('limit')
        })
    })
})
