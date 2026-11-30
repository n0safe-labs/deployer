import {
    envSecretProvider,
    fileSecretProvider,
    gcpAccessTokenFromEnv,
    gcpSecretProvider,
    resolveSecretRefs,
    SECRET_REF_PREFIX,
} from '@deployer/capabilities'
import type { SecretProvider } from '@deployer/capabilities'

import { RuntimeInvalid } from '../../../core/runtime.errors'

/**
 * Where `file` references are read from. A deployment can point it at a mounted secret store
 * without a code change; docker secrets are at `/run/secrets` by default.
 */
export const SECRET_FILE_ROOT_ENV = 'DEPLOYER_SECRET_FILE_ROOT'
export const DEFAULT_SECRET_FILE_ROOT = '/run/secrets'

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
 * The providers a deployment can reference today. `env` and `file` are always present; `gcp` is
 * added only when its project is configured. Adding Vault/AWS is one more entry here — the
 * resolution below and the runner path stay untouched.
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

    return providers
}

/**
 * The deploy-time env assembly: every `secret://<provider>/<key>[#<version>]` value is replaced by
 * the provider's secret, in memory, right before the runner receives the map.
 *
 * An unresolvable reference refuses the deployment with the env key, provider and secret key named.
 * It is never logged and never replaced by `''` — a workload that starts with a blank token is
 * worse than a deployment that says which secret is missing.
 */
export async function resolveSecretEnvironment(
    values: Record<string, string>,
    providers: readonly SecretProvider[] = defaultSecretProviders()
): Promise<Record<string, string>> {
    const hasReference = Object.values(values).some((value) =>
        value.startsWith(SECRET_REF_PREFIX)
    )
    if (!hasReference) return values

    const resolution = await resolveSecretRefs(values, providers)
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

    return resolution.values
}
