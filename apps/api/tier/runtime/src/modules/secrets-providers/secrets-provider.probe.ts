import { createHash } from 'node:crypto'

import { Context, Effect } from 'effect'

import {
    secretsProviderKindLabel,
    type ExternalSecretReference,
    type SecretsProviderConfig,
} from '@deployer/runtime-contracts/modules/secrets-providers'

import { createInfisicalClient, type InfisicalClient } from './infisical.client'
import { createVaultClient, type VaultClient } from './vault.client'

import type { ProviderHttpTransport } from './provider-http'

/**
 * FEAT-143 — the live provider operations behind one tag.
 *
 * `probe` never fails: a settings page must render "unreachable, because …"
 * rather than an error boundary. `resolve` and `keys` do fail, with a message
 * that names the path/key — the deployment resolver turns that into a refused
 * deploy, while the reference picker shows it beside the path.
 */

export type ProviderProbeResult = {
    readonly ok: boolean
    readonly message: string
    readonly version: string | null
}

export type SecretsProviderProbeShape = {
    readonly probe: (
        config: SecretsProviderConfig
    ) => Effect.Effect<ProviderProbeResult>
    readonly resolve: (
        config: SecretsProviderConfig,
        reference: ExternalSecretReference
    ) => Effect.Effect<string | null, Error>
    readonly keys: (
        config: SecretsProviderConfig,
        path: string
    ) => Effect.Effect<string[], Error>
}

const describe = (cause: unknown): string =>
    cause instanceof Error
        ? cause.message.length > 0
            ? cause.message
            : cause.name
        : String(cause)

export class SecretsProviderProbe extends Context.Service<
    SecretsProviderProbe,
    SecretsProviderProbeShape
>()('runtime/SecretsProviderProbe') {
    static readonly live = class SecretsProviderProbeImpl implements SecretsProviderProbeShape {
        /**
         * Clients are reused so their auth-token and value caches survive across
         * the references of one deployment. The key is a hash of the document:
         * a rotated credential produces a different key and a fresh client. The
         * map is small and bounded; it never leaves this process.
         */
        private readonly vaultClients = new Map<string, VaultClient>()
        private readonly infisicalClients = new Map<string, InfisicalClient>()

        constructor(private readonly transport?: ProviderHttpTransport) {}

        private key(config: SecretsProviderConfig): string {
            return createHash('sha256')
                .update(JSON.stringify(config))
                .digest('base64url')
        }

        private cached<T>(
            cache: Map<string, T>,
            key: string,
            make: () => T
        ): T {
            const found = cache.get(key)
            if (found !== undefined) {
                cache.delete(key)
                cache.set(key, found)
                return found
            }
            const created = make()
            if (cache.size >= 4) {
                const oldest = cache.keys().next()
                if (!oldest.done) cache.delete(oldest.value)
            }
            cache.set(key, created)
            return created
        }

        private vaultClient(config: SecretsProviderConfig): VaultClient {
            return this.cached(this.vaultClients, this.key(config), () =>
                createVaultClient(config as never, this.transport)
            )
        }

        private infisicalClient(
            config: SecretsProviderConfig
        ): InfisicalClient {
            return this.cached(this.infisicalClients, this.key(config), () =>
                createInfisicalClient(config as never, this.transport)
            )
        }

        probe(
            config: SecretsProviderConfig
        ): Effect.Effect<ProviderProbeResult> {
            return Effect.gen({ self: this }, function* () {
                const result = yield* Effect.tryPromise({
                    try: async (signal) => {
                        if (config.type === 'vault') {
                            const { version } =
                                await this.vaultClient(config).test(signal)
                            return { version }
                        }
                        const { version } =
                            await this.infisicalClient(config).test(signal)
                        return { version }
                    },
                    catch: describe,
                }).pipe(
                    Effect.map((value) => ({ ok: true, value }) as const),
                    Effect.catch((message) =>
                        Effect.succeed({ ok: false, message } as const)
                    )
                )
                if (!result.ok) {
                    return {
                        ok: false,
                        message: result.message,
                        version: null,
                    }
                }
                return {
                    ok: true,
                    message:
                        config.type === 'vault'
                            ? `Connected to ${secretsProviderKindLabel.vault}${result.value.version === null ? '' : ` ${result.value.version}`}`
                            : `Connected to ${secretsProviderKindLabel.infisical}`,
                    version: result.value.version,
                }
            })
        }

        resolve(
            config: SecretsProviderConfig,
            reference: ExternalSecretReference
        ): Effect.Effect<string | null, Error> {
            return Effect.gen({ self: this }, function* () {
                if (config.type === 'vault') {
                    if (reference.provider !== 'vault') {
                        return yield* Effect.fail(
                            new Error(
                                `a ${reference.provider} reference cannot be resolved by the saved ${secretsProviderKindLabel.vault} provider`
                            )
                        )
                    }
                    return yield* Effect.tryPromise({
                        try: (signal) =>
                            this.vaultClient(config).resolve(reference, signal),
                        catch: (cause) =>
                            cause instanceof Error
                                ? cause
                                : new Error(String(cause)),
                    })
                }
                if (reference.provider !== 'infisical') {
                    return yield* Effect.fail(
                        new Error(
                            `a ${reference.provider} reference cannot be resolved by the saved ${secretsProviderKindLabel.infisical} provider`
                        )
                    )
                }
                return yield* Effect.tryPromise({
                    try: (signal) =>
                        this.infisicalClient(config).resolve(reference, signal),
                    catch: (cause) =>
                        cause instanceof Error
                            ? cause
                            : new Error(String(cause)),
                })
            })
        }

        keys(
            config: SecretsProviderConfig,
            path: string
        ): Effect.Effect<string[], Error> {
            return Effect.gen({ self: this }, function* () {
                return yield* Effect.tryPromise({
                    try: (signal) =>
                        config.type === 'vault'
                            ? this.vaultClient(config).keys(
                                  path.replace(/^\/+/, ''),
                                  signal
                              )
                            : this.infisicalClient(config).keys(path, signal),
                    catch: (cause) =>
                        cause instanceof Error
                            ? cause
                            : new Error(String(cause)),
                })
            })
        }
    }
}
