import { randomBytes } from 'node:crypto'

import { Context, Effect } from 'effect'

import type {
    InfisicalSecretsProviderConfig,
    VaultSecretsProviderConfig,
} from '@deployer/runtime-contracts/modules/secrets-providers'
import {
    parseExternalSecretReference,
    secretsProviderKindLabel,
} from '@deployer/runtime-contracts/modules/secrets-providers'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import { createInfisicalClient } from '../../../secrets-providers/infisical.client'
import {
    nodeProviderHttpTransport,
    type ProviderHttpTransport,
} from '../../../secrets-providers/provider-http'
import { SecretsProviderStore } from '../../../secrets-providers/secrets-provider.store'
import { createVaultClient } from '../../../secrets-providers/vault.client'
import { rotationReason } from './rotation-target.types'

import type { RotationTarget } from '../rotation.rules'
import type {
    RotationAttemptContext,
    RotationTargetResult,
} from './rotation-target.types'

export type ProviderCredentialRotationContext = RotationAttemptContext & {
    readonly target: Extract<RotationTarget, { kind: 'provider_credential' }>
}

export type ProviderCredentialRotationTargetShape = {
    /**
     * Write a fresh credential value through the configured external provider
     * (Vault KV v2 POST or Infisical raw-secret PATCH). The provider is the
     * owner of the new value; the run log records only the version metadata,
     * never the value. Missing configuration or an unsupported reference is a
     * typed refusal naming the provider write dependency and the manual path.
     */
    readonly rotate: (
        context: ProviderCredentialRotationContext
    ) => Effect.Effect<
        RotationTargetResult,
        never,
        RuntimeDb | RuntimeDatabasePort
    >
}

export type ProviderCredentialRotationTargetOptions = {
    readonly store?: SecretStoreRead
    readonly transport?: ProviderHttpTransport
}

type SecretStoreRead = Pick<SecretsProviderStoreShapeForRead, 'read'>
type SecretsProviderStoreShapeForRead = {
    readonly read: (kind: 'vault' | 'infisical') => Effect.Effect<
        | { readonly state: 'absent' }
        | { readonly state: 'invalid'; readonly reason: string }
        | {
              readonly state: 'ready'
              readonly config:
                  VaultSecretsProviderConfig | InfisicalSecretsProviderConfig
          },
        never,
        RuntimeDb | RuntimeDatabasePort
    >
}

const MANUAL_PATH = (provider: string): string =>
    provider === 'vault'
        ? `rotate it manually in Vault (KV v2 data path or the Vault UI) and recreate the policy`
        : provider === 'infisical'
          ? `rotate it manually in Infisical (project secrets UI) and recreate the policy`
          : `rotate it manually in the ${provider} console and recreate the policy`

export class ProviderCredentialRotationTarget extends Context.Service<
    ProviderCredentialRotationTarget,
    ProviderCredentialRotationTargetShape
>()('runtime/ProviderCredentialRotationTarget') {
    static readonly live = class ProviderCredentialRotationTargetImpl implements ProviderCredentialRotationTargetShape {
        private readonly store: SecretStoreRead

        constructor(
            private readonly options: ProviderCredentialRotationTargetOptions = {}
        ) {
            this.store =
                options.store ??
                (new SecretsProviderStore.live() as unknown as SecretStoreRead)
        }

        rotate(
            context: ProviderCredentialRotationContext
        ): ReturnType<ProviderCredentialRotationTargetShape['rotate']> {
            const options = this.options
            const store = this.store
            return Effect.gen(function* () {
                const provider = context.target.provider
                const kind =
                    provider === 'vault' || provider === 'infisical'
                        ? provider
                        : null
                if (kind === null) {
                    return {
                        status: 'unsupported' as const,
                        reason: `provider credential "${provider}" has no write adapter in this platform; ${MANUAL_PATH(provider)}`,
                    }
                }
                const reference = parseExternalSecretReference(
                    context.target.credentialRef
                )
                if (reference === null || reference.provider !== kind) {
                    return {
                        status: 'unsupported' as const,
                        reason: `credentialRef "${context.target.credentialRef}" is not a ${kind} write reference; the ${kind} write dependency needs ${kind === 'vault' ? 'vault://<mount>/<path>#<field>' : 'infisical://<path>/<key>'}; ${MANUAL_PATH(kind)}`,
                    }
                }
                const read = yield* store.read(kind).pipe(
                    Effect.catch((cause) =>
                        Effect.succeed({
                            state: 'invalid' as const,
                            reason: rotationReason(cause),
                        })
                    )
                )
                if (read.state === 'absent') {
                    return {
                        status: 'failed' as const,
                        reason: `${secretsProviderKindLabel[kind]} write dependency is not configured; configure the ${secretsProviderKindLabel[kind]} provider in Settings → Secrets → Providers and retry, or ${MANUAL_PATH(kind)}`,
                    }
                }
                if (read.state === 'invalid') {
                    return {
                        status: 'failed' as const,
                        reason: `${secretsProviderKindLabel[kind]} write dependency configuration is unreadable: ${read.reason}; fix the provider configuration and retry, or ${MANUAL_PATH(kind)}`,
                    }
                }
                const config = read.config
                if (!config.enabled) {
                    return {
                        status: 'failed' as const,
                        reason: `${secretsProviderKindLabel[kind]} write dependency is disabled; enable the provider and retry, or ${MANUAL_PATH(kind)}`,
                    }
                }
                const newValue = randomBytes(32).toString('hex')
                if (kind === 'vault') {
                    if (
                        reference.provider !== 'vault' ||
                        config.type !== 'vault'
                    ) {
                        return {
                            status: 'failed' as const,
                            reason: `a ${reference.provider} reference cannot be written by the saved ${secretsProviderKindLabel[kind]} provider; ${MANUAL_PATH(kind)}`,
                        }
                    }
                    const vault = createVaultClient(
                        config as VaultSecretsProviderConfig,
                        options.transport ?? nodeProviderHttpTransport
                    )
                    const written = yield* Effect.tryPromise({
                        try: (signal) =>
                            vault.writeSecret(
                                reference.path,
                                {
                                    [reference.key]: newValue,
                                },
                                { signal }
                            ),
                        catch: (cause) => cause,
                    }).pipe(
                        Effect.map((value) => ({ ok: true as const, value })),
                        Effect.catch((cause) =>
                            Effect.succeed({
                                ok: false as const,
                                reason: rotationReason(cause),
                            })
                        )
                    )
                    if (!written.ok) {
                        return {
                            status: 'failed' as const,
                            reason: `vault write dependency failed: ${written.reason}; ${MANUAL_PATH('vault')}`,
                        }
                    }
                    const metadata = yield* Effect.tryPromise({
                        try: (signal) =>
                            vault.versionMetadata(reference.path, signal),
                        catch: (cause) => cause,
                    }).pipe(
                        Effect.map((value) => ({ ok: true as const, value })),
                        Effect.catch((cause) =>
                            Effect.succeed({
                                ok: false as const,
                                reason: rotationReason(cause),
                            })
                        )
                    )
                    return {
                        status: 'succeeded' as const,
                        detail: {
                            adapter: 'vault',
                            provider: 'vault',
                            mount: written.value.mount,
                            path: written.value.path,
                            field: reference.key,
                            version: written.value.version,
                            versionMetadata: metadata.ok
                                ? metadata.value
                                : { error: metadata.reason },
                            storage: 'vault-kv-v2',
                            redeployRequired: true,
                        },
                    }
                }
                if (
                    reference.provider !== 'infisical' ||
                    config.type !== 'infisical'
                ) {
                    return {
                        status: 'failed' as const,
                        reason: `a ${reference.provider} reference cannot be written by the saved ${secretsProviderKindLabel[kind]} provider; ${MANUAL_PATH(kind)}`,
                    }
                }
                const infisical = createInfisicalClient(
                    config as InfisicalSecretsProviderConfig,
                    options.transport ?? nodeProviderHttpTransport
                )
                const written = yield* Effect.tryPromise({
                    try: (signal) =>
                        infisical.writeSecret(reference, newValue, signal),
                    catch: (cause) => cause,
                }).pipe(
                    Effect.map((value) => ({ ok: true as const, value })),
                    Effect.catch((cause) =>
                        Effect.succeed({
                            ok: false as const,
                            reason: rotationReason(cause),
                        })
                    )
                )
                if (!written.ok) {
                    return {
                        status: 'failed' as const,
                        reason: `infisical write dependency failed: ${written.reason}; ${MANUAL_PATH('infisical')}`,
                    }
                }
                return {
                    status: 'succeeded' as const,
                    detail: {
                        adapter: 'infisical',
                        provider: 'infisical',
                        path: written.value.path,
                        key: written.value.key,
                        secretId: written.value.id,
                        version: written.value.version,
                        storage: 'infisical-raw-secret',
                        redeployRequired: true,
                    },
                }
            })
        }
    }
}
