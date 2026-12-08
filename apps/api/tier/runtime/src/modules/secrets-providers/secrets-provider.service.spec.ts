import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { configureSchemaCodecs } from '@deployer/nest-schema/codecs/codec-registry'
import {
    infisicalSecretsProviderConfigSchema,
    vaultSecretsProviderConfigSchema,
    type SecretsProviderConfig,
    type SecretsProviderKind,
} from '@deployer/runtime-contracts/modules/secrets-providers'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'
import { RuntimeConflict, RuntimeInvalid } from '../../core/runtime.errors'

import { registerExternalSecretProviders } from './external-secret-reference'
import {
    openSecretsProvider,
    sealSecretsProvider,
    type SecretsProviderConfigRead,
    type StoredSecretsProviderRead,
} from './secrets-provider.model'
import { SecretsProviderProbe } from './secrets-provider.probe'
import { SecretsProviderReferenceIndex } from './secrets-provider.reference-index'
import { SecretsProviders } from './secrets-provider.service'
import { SecretsProviderStore } from './secrets-provider.store'

beforeAll(() => {
    configureSchemaCodecs({
        sealing: {
            seal: (plaintext) =>
                `enc:v1:${Buffer.from(plaintext).toString('base64')}`,
            open: (stored) =>
                Buffer.from(stored.slice('enc:v1:'.length), 'base64').toString(
                    'utf8'
                ),
        },
    })
})

afterEach(() => {
    registerExternalSecretProviders([])
})

const vault = vaultSecretsProviderConfigSchema.parse({
    type: 'vault',
    enabled: true,
    name: 'vault',
    address: 'https://vault.test',
    mount: 'secret',
    authMethod: 'token',
    token: 'vault-token',
})

const infisical = infisicalSecretsProviderConfigSchema.parse({
    type: 'infisical',
    enabled: true,
    name: 'infisical',
    siteUrl: 'https://infisical.test',
    projectId: 'project-1',
    environment: 'prod',
    authMethod: 'universal-auth',
    clientId: 'client-1',
    clientSecret: 'client-secret',
})

type ProbeSpies = {
    probe: ReturnType<typeof vi.fn>
    resolve: ReturnType<typeof vi.fn>
    keys: ReturnType<typeof vi.fn>
}

const probeSpies = (world: World): ProbeSpies =>
    world.probe as unknown as ProbeSpies

type World = {
    store: SecretsProviderStore
    index: SecretsProviderReferenceIndex
    probe: SecretsProviderProbe
    provide: <A, E>(effect: Effect.Effect<A, E, unknown>) => Effect.Effect<A, E>
    run: <A, E>(effect: Effect.Effect<A, E, unknown>) => Promise<A>
}

function world(
    options: {
        vault?: SecretsProviderConfig | null
        infisical?: SecretsProviderConfig | null
        references?: readonly {
            source: 'service'
            id: string
            name: string
            key: string
            reference: never
        }[]
    } = {}
): World {
    const configs: Record<SecretsProviderKind, SecretsProviderConfig | null> = {
        vault: options.vault === undefined ? vault : options.vault,
        infisical:
            options.infisical === undefined ? infisical : options.infisical,
    }
    const byKind = (kind: SecretsProviderKind) => configs[kind]
    const stored = (kind: SecretsProviderKind): StoredSecretsProviderRead => {
        const config = byKind(kind)
        if (config === null) return { state: 'absent' }
        return {
            state: 'ready',
            stored: sealSecretsProvider(config),
            updatedAt: '2026-12-08T10:00:00.000Z',
            updatedBy: 'user-1',
        }
    }
    const read = (kind: SecretsProviderKind): SecretsProviderConfigRead => {
        const config = byKind(kind)
        if (config === null) return { state: 'absent' }
        return {
            state: 'ready',
            config: openSecretsProvider(sealSecretsProvider(config)),
            stored: sealSecretsProvider(config),
            updatedAt: '2026-12-08T10:00:00.000Z',
            updatedBy: 'user-1',
        }
    }
    const store = {
        readStored: (kind: SecretsProviderKind) => Effect.succeed(stored(kind)),
        read: (kind: SecretsProviderKind) => Effect.succeed(read(kind)),
        save: (config: SecretsProviderConfig) => {
            configs[config.type] = config
            return Effect.succeed(config)
        },
        remove: (kind: SecretsProviderKind) => {
            configs[kind] = null
            return Effect.succeed(undefined)
        },
    } as unknown as SecretsProviderStore

    const index = {
        references: () => Effect.succeed(options.references ?? []),
    } as unknown as SecretsProviderReferenceIndex

    const probe = {
        probe: vi.fn(() =>
            Effect.succeed({
                ok: true,
                message: 'Connected to HashiCorp Vault 1.18.2',
                version: '1.18.2',
            })
        ),
        resolve: vi.fn(() => Effect.succeed('resolved-secret')),
        keys: vi.fn(() => Effect.succeed(['password', 'user'])),
    } as unknown as SecretsProviderProbe

    const provide = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        effect.pipe(
            Effect.provideService(SecretsProviderStore, store as never),
            Effect.provideService(
                SecretsProviderReferenceIndex,
                index as never
            ),
            Effect.provideService(SecretsProviderProbe, probe as never),
            Effect.provideService(RuntimeDb, {} as never),
            Effect.provideService(RuntimeDatabasePort, {} as never)
        ) as Effect.Effect<A, E>
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(provide(effect))
    return { store, index, probe, provide, run }
}

describe('SecretsProviders service', () => {
    it('lists both kinds with unconfigured defaults and redacted flags', async () => {
        const w = world({ vault: null, infisical: null })
        const list = await w.run(new SecretsProviders.live({} as never).list())
        expect(list.providers).toHaveLength(2)
        expect(list.providers[0]).toMatchObject({
            type: 'vault',
            configured: false,
        })
        expect(list.providers[1]).toMatchObject({
            type: 'infisical',
            configured: false,
        })
    })

    it('saves a whole document and never returns the credential', async () => {
        const w = world()
        const service = new SecretsProviders.live({} as never, w.probe as never)
        const view = await w.run(
            service.upsert(
                'vault',
                {
                    type: 'vault',
                    enabled: true,
                    name: 'renamed',
                    address: 'https://vault.test',
                    mount: 'secret',
                    authMethod: 'token',
                },
                'user-2'
            )
        )
        expect(view).toMatchObject({
            type: 'vault',
            configured: true,
            name: 'renamed',
            hasToken: true,
        })
        expect(JSON.stringify(view)).not.toContain('vault-token')
    })

    it('refuses a body kind that does not match the path', async () => {
        const w = world()
        const service = new SecretsProviders.live({} as never, w.probe as never)
        await expect(
            w.run(
                service.upsert(
                    'vault',
                    {
                        type: 'infisical',
                        enabled: true,
                        name: 'wrong',
                        siteUrl: 'https://infisical.test',
                        projectId: 'p',
                        environment: 'prod',
                        authMethod: 'universal-auth',
                    },
                    null
                )
            )
        ).rejects.toBeInstanceOf(RuntimeInvalid)
    })

    it('rotates only credentials and re-seals them', async () => {
        const w = world()
        const service = new SecretsProviders.live({} as never, w.probe as never)
        const view = await w.run(
            service.rotate(
                'vault',
                { type: 'vault', token: 'rotated' },
                'user-2'
            )
        )
        expect(view).toMatchObject({ hasToken: true })
        expect(JSON.stringify(view)).not.toContain('rotated')
    })

    it('refuses to delete while a reference remains', async () => {
        const w = world({
            references: [
                {
                    source: 'service',
                    id: 'service-1',
                    name: 'web',
                    key: 'DB_PASSWORD',
                    reference: {} as never,
                },
            ],
        })
        const service = new SecretsProviders.live({} as never, w.probe as never)
        await expect(w.run(service.remove('vault'))).rejects.toBeInstanceOf(
            RuntimeConflict
        )
    })

    it('deletes when no reference remains', async () => {
        const w = world()
        const service = new SecretsProviders.live({} as never, w.probe as never)
        await expect(w.run(service.remove('vault'))).resolves.toEqual({
            provider: 'vault',
            deleted: true,
        })
    })

    it('runs the saved configuration through the live probe for test and status', async () => {
        const w = world()
        const service = new SecretsProviders.live({} as never, w.probe as never)
        await expect(w.run(service.test('vault'))).resolves.toMatchObject({
            provider: 'vault',
            configured: true,
            ok: true,
            version: '1.18.2',
        })
        await expect(w.run(service.status('vault'))).resolves.toMatchObject({
            ok: true,
        })
        expect(probeSpies(w).probe).toHaveBeenCalledTimes(2)
    })

    it('bounds a live probe that never answers and returns a failure', async () => {
        const w = world()
        probeSpies(w).probe.mockImplementation(() => Effect.never)
        const service = new SecretsProviders.live({} as never, w.probe as never)

        const health = await Effect.runPromise(
            Effect.gen(function* () {
                const fiber = yield* Effect.forkChild(
                    w.provide(service.test('vault'))
                )
                yield* TestClock.adjust('46 seconds')
                return yield* Fiber.join(fiber)
            }).pipe(Effect.provide(TestClock.layer()))
        )

        expect(health).toMatchObject({
            provider: 'vault',
            configured: true,
            ok: false,
            version: null,
            message: expect.stringContaining('did not answer'),
        })
    })

    it('returns an honest unconfigured health answer without a probe', async () => {
        const w = world({ vault: null })
        const service = new SecretsProviders.live({} as never, w.probe as never)
        await expect(w.run(service.test('vault'))).resolves.toMatchObject({
            configured: false,
            ok: false,
            message: expect.stringContaining('No HashiCorp Vault provider'),
        })
        expect(probeSpies(w).probe).not.toHaveBeenCalled()
    })

    it('previews key names and never returns values', async () => {
        const w = world()
        const service = new SecretsProviders.live({} as never, w.probe as never)
        await expect(
            w.run(service.keys('vault', '/prod/database'))
        ).resolves.toEqual({
            provider: 'vault',
            path: '/prod/database',
            keys: ['password', 'user'],
            fetchedAt: expect.any(String),
        })
        expect(probeSpies(w).keys).toHaveBeenCalledWith(
            expect.anything(),
            '/prod/database'
        )
    })
})
