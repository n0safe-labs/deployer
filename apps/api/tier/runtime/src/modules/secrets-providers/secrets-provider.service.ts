import { Context, Duration, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import {
    secretsProviderKindLabel,
    type ExternalSecretReference,
    type SecretsProviderHealth,
    type SecretsProviderKeyPreview,
    type SecretsProviderKind,
    type SecretsProviderList,
    type SecretsProviderRotate,
    type SecretsProviderUpdate,
    type SecretsProviderView,
    type PlatformSecretCreate,
    type PlatformSecretHistory,
    type PlatformSecretList,
    type PlatformSecretListQuery,
    type PlatformSecretReveal,
    type PlatformSecretRotate,
    type PlatformSecretUpdate,
    type PlatformSecretView,
} from '@deployer/runtime-contracts/modules/secrets-providers'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'
import { RuntimeConflict, RuntimeInvalid } from '../../core/runtime.errors'

import {
    registerExternalSecretProviders,
    type ExternalSecretProvider,
} from './external-secret-reference'
import {
    mergeSecretsProviderUpdate,
    rotateSecretsProvider,
    secretsProviderProblem,
    secretsProviderView,
    type SecretsProviderConfigRead,
    type StoredSecretsProviderRead,
} from './secrets-provider.model'
import {
    SecretsProviderProbe,
    type SecretsProviderProbeShape,
} from './secrets-provider.probe'
import {
    referenceGuardMessage,
    SecretsProviderReferenceIndex,
} from './secrets-provider.reference-index'
import { SecretsProviderStore } from './secrets-provider.store'
import { PlatformSecretService } from './platform-secret.service'
import { PlatformSecretStore } from './platform-secret.store'

type Requirements =
    | SecretsProviderStore
    | SecretsProviderProbe
    | SecretsProviderReferenceIndex
    | RuntimeDb
    | RuntimeDatabasePort

export type SecretsProvidersShape = {
    readonly list: () => Effect.Effect<SecretsProviderList, never, Requirements>
    readonly get: (
        kind: SecretsProviderKind
    ) => Effect.Effect<SecretsProviderView, never, Requirements>
    readonly upsert: (
        kind: SecretsProviderKind,
        update: SecretsProviderUpdate,
        actorId: string | null
    ) => Effect.Effect<
        SecretsProviderView,
        RuntimeInvalid | DbError,
        Requirements
    >
    readonly rotate: (
        kind: SecretsProviderKind,
        body: SecretsProviderRotate,
        actorId: string | null
    ) => Effect.Effect<
        SecretsProviderView,
        RuntimeInvalid | DbError,
        Requirements
    >
    readonly remove: (
        kind: SecretsProviderKind
    ) => Effect.Effect<
        { readonly provider: SecretsProviderKind; readonly deleted: true },
        RuntimeConflict | DbError,
        Requirements
    >
    readonly test: (
        kind: SecretsProviderKind
    ) => Effect.Effect<SecretsProviderHealth, never, Requirements>
    readonly status: (
        kind: SecretsProviderKind
    ) => Effect.Effect<SecretsProviderHealth, never, Requirements>
    readonly keys: (
        kind: SecretsProviderKind,
        path: string
    ) => Effect.Effect<SecretsProviderKeyPreview, RuntimeInvalid, Requirements>
    readonly listPlatformSecrets: (
        query: PlatformSecretListQuery
    ) => Effect.Effect<PlatformSecretList, unknown, Requirements>
    readonly getPlatformSecret: (
        id: string
    ) => Effect.Effect<PlatformSecretView, unknown, Requirements>
    readonly createPlatformSecret: (
        input: PlatformSecretCreate,
        actorId: string | null
    ) => Effect.Effect<PlatformSecretView, unknown, Requirements>
    readonly updatePlatformSecret: (
        id: string,
        input: PlatformSecretUpdate,
        actorId: string | null
    ) => Effect.Effect<PlatformSecretView, unknown, Requirements>
    readonly rotatePlatformSecret: (
        id: string,
        input: PlatformSecretRotate,
        actorId: string | null
    ) => Effect.Effect<PlatformSecretView, unknown, Requirements>
    readonly revealPlatformSecret: (
        id: string,
        actorId: string | null,
        now: Date
    ) => Effect.Effect<PlatformSecretReveal, unknown, Requirements>
    readonly historyPlatformSecret: (
        id: string
    ) => Effect.Effect<PlatformSecretHistory, unknown, Requirements>
    readonly removePlatformSecret: (
        id: string,
        actorId: string | null
    ) => Effect.Effect<{ readonly deleted: true }, unknown, Requirements>
}

const NO_CONFIGURATION_MESSAGE = (kind: SecretsProviderKind): string =>
    `No ${secretsProviderKindLabel[kind]} provider is configured. Add one in Settings → Secrets → Providers.`

/**
 * The whole live probe, not one HTTP call: a Vault test may authenticate and
 * then check two endpoints, and an Infisical test may log in and list. The
 * bound is below the BFF's forwarding deadline (120 s) so the edge never times
 * out a probe that the runtime then keeps running. The timeout interrupts the
 * probe, which aborts the provider request through its `AbortSignal`.
 */
const PROVIDER_PROBE_TIMEOUT = Duration.seconds(45)

const healthOf = (
    kind: SecretsProviderKind,
    read: SecretsProviderConfigRead,
    probe: { ok: boolean; message: string; version: string | null },
    latencyMs: number | null,
    checkedAt: string
): SecretsProviderHealth => ({
    provider: kind,
    configured: read.state !== 'absent',
    enabled: read.state === 'ready' ? read.config.enabled : false,
    ok: probe.ok,
    message: probe.message,
    version: probe.version,
    latencyMs,
    checkedAt,
})

/**
 * FEAT-143 — provider CRUD, tests, key-name previews and the delete guard.
 *
 * The store separates the sealed read path (the console) from the open read path
 * (a live test or a resolution), so a screen render never decrypts a credential.
 * The live probe is a separate call and is never polled.
 */
export class SecretsProviders extends Context.Service<
    SecretsProviders,
    SecretsProvidersShape
>()('runtime/SecretsProviders') {
    static readonly live = class SecretsProvidersImpl implements SecretsProvidersShape {
        private readonly store = new SecretsProviderStore.live()

        constructor(
            private readonly database: GlobalDatabaseServiceShape,
            private readonly probe: SecretsProviderProbeShape = new SecretsProviderProbe.live()
        ) {
            // The deployment resolver runs outside an Effect, so the configured
            // providers are handed to it once, here. The resolver re-reads the
            // provider document on every deployment, which is what makes a
            // credential rotation take effect on the next deploy.
            const providers: ExternalSecretProvider[] = [
                {
                    provider: 'vault',
                    resolve: (reference) => this.resolveExternal(reference),
                },
                {
                    provider: 'infisical',
                    resolve: (reference) => this.resolveExternal(reference),
                },
            ]
            registerExternalSecretProviders(providers)
        }

        private run<A, E>(
            effect: Effect.Effect<A, E, RuntimeDb | RuntimeDatabasePort>
        ): Promise<A> {
            return Effect.runPromise(
                effect.pipe(
                    Effect.provideService(RuntimeDb, RuntimeDb.live),
                    Effect.provideService(RuntimeDatabasePort, this.database)
                )
            )
        }

        private async resolveExternal(
            reference: ExternalSecretReference
        ): Promise<string | null> {
            const kind = reference.provider
            const read = await this.run(this.store.read(kind))
            if (read.state === 'absent') {
                throw new Error(
                    `The ${secretsProviderKindLabel[kind]} provider is not configured. ${NO_CONFIGURATION_MESSAGE(kind)}`
                )
            }
            if (read.state === 'invalid') {
                throw new Error(
                    `The ${secretsProviderKindLabel[kind]} provider configuration is unreadable: ${read.reason}`
                )
            }
            if (!read.config.enabled) {
                throw new Error(
                    `The ${secretsProviderKindLabel[kind]} provider is disabled. Enable it before deploying a reference.`
                )
            }
            return Effect.runPromise(this.probe.resolve(read.config, reference))
        }

        private view(
            kind: SecretsProviderKind,
            read: StoredSecretsProviderRead
        ): SecretsProviderView {
            return secretsProviderView(kind, read)
        }

        list(): ReturnType<SecretsProvidersShape['list']> {
            return Effect.gen(function* () {
                const store = yield* SecretsProviderStore
                const vault = yield* store.readStored('vault')
                const infisical = yield* store.readStored('infisical')
                return {
                    providers: [
                        secretsProviderView('vault', vault),
                        secretsProviderView('infisical', infisical),
                    ],
                }
            })
        }

        get(
            kind: SecretsProviderKind
        ): ReturnType<SecretsProvidersShape['get']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* SecretsProviderStore
                const read = yield* store.readStored(kind)
                return this.view(kind, read)
            })
        }

        upsert(
            kind: SecretsProviderKind,
            update: SecretsProviderUpdate,
            actorId: string | null
        ): ReturnType<SecretsProvidersShape['upsert']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* SecretsProviderStore
                if (update.type !== kind) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `The request body is a ${secretsProviderKindLabel[update.type]} configuration, but the path names ${secretsProviderKindLabel[kind]}`,
                        })
                    )
                }
                const read = yield* store.read(kind)
                const merged = yield* Effect.try({
                    try: () =>
                        mergeSecretsProviderUpdate(
                            read.state === 'ready' ? read.config : null,
                            update
                        ),
                    catch: (cause) =>
                        new RuntimeInvalid({
                            reason: secretsProviderProblem(cause),
                        }),
                })
                yield* store.save(merged, actorId)
                const saved = yield* store.readStored(kind)
                return this.view(kind, saved)
            })
        }

        rotate(
            kind: SecretsProviderKind,
            body: SecretsProviderRotate,
            actorId: string | null
        ): ReturnType<SecretsProvidersShape['rotate']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* SecretsProviderStore
                if (body.type !== kind) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `The rotation body is for ${secretsProviderKindLabel[body.type]}, but the path names ${secretsProviderKindLabel[kind]}`,
                        })
                    )
                }
                const read = yield* store.read(kind)
                if (read.state === 'absent') {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: NO_CONFIGURATION_MESSAGE(kind),
                        })
                    )
                }
                if (read.state === 'invalid') {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `The stored ${secretsProviderKindLabel[kind]} provider configuration is unreadable: ${read.reason}`,
                        })
                    )
                }
                const rotated = yield* Effect.try({
                    try: () => rotateSecretsProvider(read.config, body),
                    catch: (cause) =>
                        new RuntimeInvalid({
                            reason: secretsProviderProblem(cause),
                        }),
                })
                yield* store.save(rotated, actorId)
                const saved = yield* store.readStored(kind)
                return this.view(kind, saved)
            })
        }

        remove(
            kind: SecretsProviderKind
        ): ReturnType<SecretsProvidersShape['remove']> {
            return Effect.gen(function* () {
                const store = yield* SecretsProviderStore
                const index = yield* SecretsProviderReferenceIndex
                const references = yield* index.references(kind)
                if (references.length > 0) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: referenceGuardMessage(kind, references),
                        })
                    )
                }
                yield* store.remove(kind)
                return { provider: kind, deleted: true } as const
            })
        }

        test(
            kind: SecretsProviderKind
        ): ReturnType<SecretsProvidersShape['test']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* SecretsProviderStore
                const read = yield* store.read(kind)
                const checkedAt = new Date().toISOString()
                if (read.state === 'absent') {
                    return healthOf(
                        kind,
                        read,
                        {
                            ok: false,
                            message: NO_CONFIGURATION_MESSAGE(kind),
                            version: null,
                        },
                        null,
                        checkedAt
                    )
                }
                if (read.state === 'invalid') {
                    return healthOf(
                        kind,
                        read,
                        {
                            ok: false,
                            message: `The stored ${secretsProviderKindLabel[kind]} provider configuration is unreadable: ${read.reason}`,
                            version: null,
                        },
                        null,
                        checkedAt
                    )
                }
                const live = yield* SecretsProviderProbe
                const startedAt = Date.now()
                const result = yield* live.probe(read.config).pipe(
                    Effect.timeoutOrElse({
                        duration: PROVIDER_PROBE_TIMEOUT,
                        orElse: () =>
                            Effect.succeed({
                                ok: false,
                                message: `The ${secretsProviderKindLabel[kind]} provider did not answer within ${String(
                                    Duration.toSeconds(PROVIDER_PROBE_TIMEOUT)
                                )} seconds.`,
                                version: null,
                            }),
                    })
                )
                return healthOf(
                    kind,
                    read,
                    result,
                    Date.now() - startedAt,
                    checkedAt
                )
            })
        }

        status(
            kind: SecretsProviderKind
        ): ReturnType<SecretsProvidersShape['status']> {
            return Effect.gen({ self: this }, function* () {
                return yield* this.test(kind)
            })
        }

        keys(
            kind: SecretsProviderKind,
            path: string
        ): ReturnType<SecretsProvidersShape['keys']> {
            return Effect.gen(function* () {
                const store = yield* SecretsProviderStore
                const read = yield* store.read(kind)
                if (read.state === 'absent') {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: NO_CONFIGURATION_MESSAGE(kind),
                        })
                    )
                }
                if (read.state === 'invalid') {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `The stored ${secretsProviderKindLabel[kind]} provider configuration is unreadable: ${read.reason}`,
                        })
                    )
                }
                const live = yield* SecretsProviderProbe
                const keys = yield* live.keys(read.config, path).pipe(
                    Effect.mapError(
                        (error) =>
                            new RuntimeInvalid({
                                reason: `${secretsProviderKindLabel[kind]} could not list keys: ${error.message}`,
                            })
                    )
                )
                return {
                    provider: kind,
                    path,
                    keys,
                    fetchedAt: new Date().toISOString(),
                } as const
            })
        }

        private platform<A, E>(
            effect: Effect.Effect<
                A,
                E,
                PlatformSecretStore | RuntimeDb | RuntimeDatabasePort
            >
        ): Effect.Effect<A, E, Requirements> {
            return effect.pipe(
                Effect.provideService(
                    PlatformSecretStore,
                    new PlatformSecretStore.live()
                )
            ) as Effect.Effect<A, E, Requirements>
        }

        listPlatformSecrets(
            query: PlatformSecretListQuery
        ): ReturnType<SecretsProvidersShape['listPlatformSecrets']> {
            return this.platform(
                new PlatformSecretService.live().list(query)
            ) as ReturnType<SecretsProvidersShape['listPlatformSecrets']>
        }

        getPlatformSecret(
            id: string
        ): ReturnType<SecretsProvidersShape['getPlatformSecret']> {
            return this.platform(
                new PlatformSecretService.live().get(id)
            ) as ReturnType<SecretsProvidersShape['getPlatformSecret']>
        }

        createPlatformSecret(
            input: PlatformSecretCreate,
            actorId: string | null
        ): ReturnType<SecretsProvidersShape['createPlatformSecret']> {
            return this.platform(
                new PlatformSecretService.live().create(input, actorId)
            ) as ReturnType<SecretsProvidersShape['createPlatformSecret']>
        }

        updatePlatformSecret(
            id: string,
            input: PlatformSecretUpdate,
            actorId: string | null
        ): ReturnType<SecretsProvidersShape['updatePlatformSecret']> {
            return this.platform(
                new PlatformSecretService.live().update(id, input, actorId)
            ) as ReturnType<SecretsProvidersShape['updatePlatformSecret']>
        }

        rotatePlatformSecret(
            id: string,
            input: PlatformSecretRotate,
            actorId: string | null
        ): ReturnType<SecretsProvidersShape['rotatePlatformSecret']> {
            return this.platform(
                new PlatformSecretService.live().rotate(id, input, actorId)
            ) as ReturnType<SecretsProvidersShape['rotatePlatformSecret']>
        }

        revealPlatformSecret(
            id: string,
            actorId: string | null,
            now: Date
        ): ReturnType<SecretsProvidersShape['revealPlatformSecret']> {
            return this.platform(
                new PlatformSecretService.live().reveal(id, actorId, now)
            ) as ReturnType<SecretsProvidersShape['revealPlatformSecret']>
        }

        historyPlatformSecret(
            id: string
        ): ReturnType<SecretsProvidersShape['historyPlatformSecret']> {
            return this.platform(
                new PlatformSecretService.live().history(id)
            ) as ReturnType<SecretsProvidersShape['historyPlatformSecret']>
        }

        removePlatformSecret(
            id: string,
            actorId: string | null
        ): ReturnType<SecretsProvidersShape['removePlatformSecret']> {
            return this.platform(
                new PlatformSecretService.live().remove(id, actorId)
            ) as ReturnType<SecretsProvidersShape['removePlatformSecret']>
        }
    }
}
