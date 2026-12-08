import {
    parseExternalSecretReference,
    type ExternalSecretReference,
    type SecretsProviderKind,
} from '@deployer/runtime-contracts/modules/secrets-providers'

/**
 * FEAT-143 — the process-wide seam between the deployment resolver and the
 * configured providers.
 *
 * `resolveSecretEnvironment` runs in a plain async path (the runner receives a
 * map, not an Effect), while the provider documents live behind the runtime
 * database. The providers module registers one resolver per kind at boot; this
 * module-level registry is the single hand-off, and it is deliberately tiny:
 * provider implementations stay classes, and a spec can swap the registry.
 *
 * Nothing here caches a secret. The registered resolver reads the saved
 * document on every reference and the HTTP clients hold only an auth token, so
 * rotating a credential takes effect on the next deploy without a restart.
 */

export type ResolveExternalSecret = (
    reference: ExternalSecretReference
) => Promise<string | null>

export type ExternalSecretProvider = {
    readonly provider: SecretsProviderKind
    readonly resolve: ResolveExternalSecret
}

let registered: readonly ExternalSecretProvider[] = []

/** Install the providers the deployment/build resolver may use. */
export function registerExternalSecretProviders(
    providers: readonly ExternalSecretProvider[]
): void {
    registered = [...providers]
}

export function registeredExternalSecretProviders(): readonly ExternalSecretProvider[] {
    return registered
}

export function externalSecretProviderFor(
    provider: SecretsProviderKind,
    providers: readonly ExternalSecretProvider[] = registered
): ExternalSecretProvider | null {
    return providers.find((entry) => entry.provider === provider) ?? null
}

/**
 * Render a reference for an error or a key preview. It never contains a value;
 * the caller prints the environment variable name beside it.
 */
export function externalSecretReferenceText(
    reference: ExternalSecretReference
): string {
    return reference.provider === 'vault'
        ? `vault://${reference.mount}/${reference.path}#${reference.key}`
        : reference.path === '/'
          ? `infisical://${reference.key}`
          : `infisical://${reference.path.replace(/^\/+|\/+$/g, '')}/${reference.key}`
}

export { parseExternalSecretReference }
