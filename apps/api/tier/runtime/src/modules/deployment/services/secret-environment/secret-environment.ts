import {
    awsSecretConfigFromEnv,
    awsSecretProvider,
    DEFAULT_VAULT_MOUNT,
    envSecretProvider,
    fileSecretProvider,
    gcpAccessTokenFromEnv,
    gcpSecretProvider,
    resolveSecretRefs,
    SECRET_REF_PREFIX,
    VAULT_ADDR_ENV,
    VAULT_TOKEN_ENV,
    vaultSecretProvider,
} from '@deployer/capabilities'
import type { SecretProvider } from '@deployer/capabilities'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import {
    externalSecretProviderFor,
    externalSecretReferenceText,
    parseExternalSecretReference,
    registeredExternalSecretProviders,
    type ExternalSecretProvider,
} from '../../../secrets-providers/external-secret-reference'

/**
 * Where `file` references are read from. A deployment can point it at a mounted secret store
 * without a code change; docker secrets are at `/run/secrets` by default.
 */
export const SECRET_FILE_ROOT_ENV = 'DEPLOYER_SECRET_FILE_ROOT'
export const DEFAULT_SECRET_FILE_ROOT = '/run/secrets'

/** Explicit classification of one environment key; unclassified keys are secrets. */
export type SecretValueClassification = 'secret' | 'non-secret' | 'sealed'

/**
 * A sealed reference keeps its reference text and is resolved only at deploy
 * time (never copied as a literal). Covers the registry, legacy and managed
 * provider grammars.
 */
export function isSealedSecretReference(value: string): boolean {
    const trimmed = value.trim()
    return (
        /^\$\{\{\s*secrets\.[A-Za-z0-9._-]+\s*\}\}$/.test(trimmed) ||
        trimmed.startsWith('secret://') ||
        trimmed.startsWith('vault://') ||
        trimmed.startsWith('infisical://')
    )
}

/**
 * Classification metadata for a map: keys only, never values. Explicit
 * classification wins; otherwise a sealed reference is `sealed` and everything
 * else defaults to `secret`.
 */
export function classifySecretEnvironment(
    values: Record<string, string>,
    classification?: Readonly<Record<string, SecretValueClassification>>
): Record<string, SecretValueClassification> {
    const out: Record<string, SecretValueClassification> = {}
    for (const [key, value] of Object.entries(values)) {
        const explicit = classification?.[key]
        out[key] =
            explicit === 'secret' ||
            explicit === 'non-secret' ||
            explicit === 'sealed'
                ? explicit
                : isSealedSecretReference(value)
                  ? 'sealed'
                  : 'secret'
    }
    return out
}

function isResolvableKey(
    key: string,
    classification?: Readonly<Record<string, SecretValueClassification>>
): boolean {
    return classification?.[key] !== 'non-secret'
}

/**
 * The GCP project `secret://gcp/<secret>` reads from. Unset means the GCP provider is not
 * registered at all, so an operator who does not use it pays nothing and an existing deployment
 * cannot start resolving `gcp` references by accident.
 *
 * The bearer token comes from `GOOGLE_OAUTH_ACCESS_TOKEN` (see `gcpAccessTokenFromEnv`); when it is
 * missing, a `gcp` reference is refused with a message naming that variable. No service-account
 * file is read.
 */
export const SECRET_GCP_PROJECT_ENV = 'DEPLOYER_GCP_PROJECT'

/**
 * The KV v2 mount `secret://vault/<path>` reads from. Defaults to `secret`; the address and token
 * are the standard `VAULT_ADDR` / `VAULT_TOKEN`. Vault is registered only when BOTH are set, so an
 * unrelated Vault token on the host does not make `vault` references resolvable.
 */
export const SECRET_VAULT_MOUNT_ENV = 'DEPLOYER_VAULT_MOUNT'

/**
 * The providers a deployment can reference today. `env` and `file` are always present; `gcp`,
 * `vault` and `aws` are added only when their credentials are configured. Adding a backend is one
 * more entry here — the resolution below and the runner path stay untouched.
 */
export function defaultSecretProviders(
    env: Record<string, string | undefined> = process.env
): SecretProvider[] {
    const configuredRoot = env[SECRET_FILE_ROOT_ENV]?.trim()
    const providers: SecretProvider[] = [
        envSecretProvider({ source: env }),
        fileSecretProvider({
            root:
                configuredRoot !== undefined && configuredRoot.length > 0
                    ? configuredRoot
                    : DEFAULT_SECRET_FILE_ROOT,
        }),
    ]

    const gcpProject = env[SECRET_GCP_PROJECT_ENV]?.trim()
    if (gcpProject !== undefined && gcpProject.length > 0) {
        providers.push(
            gcpSecretProvider({
                project: gcpProject,
                getAccessToken: gcpAccessTokenFromEnv(env),
            })
        )
    }

    const vaultAddress = env[VAULT_ADDR_ENV]?.trim()
    const vaultToken = env[VAULT_TOKEN_ENV]?.trim()
    if (
        vaultAddress !== undefined &&
        vaultAddress.length > 0 &&
        vaultToken !== undefined &&
        vaultToken.length > 0
    ) {
        const vaultMount = env[SECRET_VAULT_MOUNT_ENV]?.trim()
        providers.push(
            vaultSecretProvider({
                address: vaultAddress,
                token: vaultToken,
                mount:
                    vaultMount !== undefined && vaultMount.length > 0
                        ? vaultMount
                        : DEFAULT_VAULT_MOUNT,
            })
        )
    }

    // The config helper refuses a partial credential set; a deployment on a host with no AWS
    // configuration simply has no `aws` provider, which surfaces as `unknown-provider` on use.
    const aws = awsSecretConfigFromEnv(env)
    if (aws !== null) {
        providers.push(awsSecretProvider(aws))
    }

    return providers
}

/**
 * The deploy-time env assembly: every external reference is replaced by the
 * provider's secret, in memory, right before the runner receives the map.
 *
 * Two grammars are accepted:
 *   - `secret://<provider>/<key>[#<label>]` — the process/environment backends
 *     (env, file, gcp, aws, and the legacy VAULT_ADDR/VAULT_TOKEN path);
 *   - `vault://<mount>/<path>#<field>` and `infisical://<path>/<key>` — a
 *     provider configured in Settings → Secrets → Providers, resolved through
 *     the process-wide hand-off the providers module installs at boot.
 *
 * An unresolvable reference refuses the deployment with the env key, provider
 * and secret key named. It is never logged and never replaced by `''` — a
 * workload that starts with a blank token is worse than a deployment that says
 * which secret is missing.
 */
export async function resolveSecretEnvironment(
    values: Record<string, string>,
    providers: readonly SecretProvider[] = defaultSecretProviders(),
    externalProviders: readonly ExternalSecretProvider[] = registeredExternalSecretProviders(),
    options?: {
        readonly classification?: Readonly<
            Record<string, SecretValueClassification>
        >
    }
): Promise<Record<string, string>> {
    const classification = options?.classification
    const resolvableValues = Object.fromEntries(
        Object.entries(values).filter(([key]) =>
            isResolvableKey(key, classification)
        )
    )
    const hasLegacyReference = Object.values(resolvableValues).some((value) =>
        value.startsWith(SECRET_REF_PREFIX)
    )
    const hasExternalReference = Object.values(resolvableValues).some(
        (value) => parseExternalSecretReference(value) !== null
    )
    if (!hasLegacyReference && !hasExternalReference) return values

    let resolvedValues: Record<string, string> = { ...values }
    if (hasLegacyReference) {
        const resolution = await resolveSecretRefs(resolvableValues, providers)
        const [first] = resolution.issues
        if (first !== undefined) {
            const version =
                first.ref.version === null ? '' : `#${first.ref.version}`
            throw new RuntimeInvalid({
                reason:
                    `Environment variable '${first.key}' references ` +
                    `'${SECRET_REF_PREFIX}${first.ref.provider}/${first.ref.key}${version}', ` +
                    `which cannot be resolved: ${first.message}`,
            })
        }
        resolvedValues = { ...values, ...resolution.values }
    }

    for (const [key, value] of Object.entries(values)) {
        if (!isResolvableKey(key, classification)) continue
        const reference = parseExternalSecretReference(value)
        if (reference === null) continue
        const text = externalSecretReferenceText(reference)
        const provider = externalSecretProviderFor(
            reference.provider,
            externalProviders
        )
        if (provider === null) {
            throw new RuntimeInvalid({
                reason:
                    `Environment variable '${key}' references '${text}', which cannot be resolved: ` +
                    `no '${reference.provider}' provider is configured. Add it in Settings → Secrets → Providers.`,
            })
        }
        let secret: string | null
        try {
            secret = await provider.resolve(reference)
        } catch (error) {
            throw new RuntimeInvalid({
                reason:
                    `Environment variable '${key}' references '${text}', ` +
                    `which cannot be resolved: provider '${reference.provider}' failed: ${errorText(error)}`,
            })
        }
        if (secret === null) {
            throw new RuntimeInvalid({
                reason:
                    `Environment variable '${key}' references '${text}', ` +
                    `which cannot be resolved: provider '${reference.provider}' has no such key.`,
            })
        }
        resolvedValues[key] = secret
    }

    return resolvedValues
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}
