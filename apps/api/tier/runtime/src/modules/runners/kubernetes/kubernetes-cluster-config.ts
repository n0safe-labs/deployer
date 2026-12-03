/**
 * Where the Kubernetes runner finds its API and credentials.
 *
 * Two supported shapes:
 *  - in-cluster: the injected `KUBERNETES_SERVICE_HOST`/`PORT` plus the mounted
 *    service-account token and CA;
 *  - explicit: `KUBERNETES_API_URL` + `KUBERNETES_TOKEN` (and an optional
 *    `KUBERNETES_CA_FILE` for a private CA).
 *
 * The namespace follows the same precedence: the saved runner config, then
 * `KUBERNETES_NAMESPACE`, the service-account namespace file, then `default`.
 */
import { readFile } from 'node:fs/promises'

import { Effect } from 'effect'

import { parseRouteUrl } from '@deployer/contracts-entities/entities/ingress/index'

import { RuntimeInvalid } from '../../../core/runtime.errors'

const SERVICE_ACCOUNT_DIR = '/var/run/secrets/kubernetes.io/serviceaccount'
const SERVICE_ACCOUNT_TOKEN_PATH = `${SERVICE_ACCOUNT_DIR}/token`
const SERVICE_ACCOUNT_CA_PATH = `${SERVICE_ACCOUNT_DIR}/ca.crt`
const SERVICE_ACCOUNT_NAMESPACE_PATH = `${SERVICE_ACCOUNT_DIR}/namespace`

export type KubernetesEnvKey =
    | 'KUBERNETES_API_URL'
    | 'KUBERNETES_TOKEN'
    | 'KUBERNETES_CA_FILE'
    | 'KUBERNETES_NAMESPACE'
    | 'KUBERNETES_ROUTE_BASE_URL'
    | 'KUBERNETES_SERVICE_HOST'
    | 'KUBERNETES_SERVICE_PORT'

export type KubernetesEnvReader = {
    readonly get: (key: KubernetesEnvKey) => string | undefined
}

export type KubernetesClusterConfig = {
    readonly apiUrl: string
    readonly token: string
    readonly caCert: string | null
    readonly namespace: string
    readonly routeBaseUrl: string | null
}

function trimmed(value: string | undefined): string {
    return (value ?? '').trim()
}

function withoutTrailingSlash(value: string): string {
    return value.replace(/\/+$/, '')
}

async function readOptionalFile(path: string): Promise<string | null> {
    try {
        return await readFile(path, 'utf8')
    } catch {
        return null
    }
}

/** Validate an operator-provided absolute URL, or fail with the field name. */
function requireHttpUrl(
    value: string,
    field: string,
    operation: string
): Effect.Effect<string, RuntimeInvalid> {
    const parsed = parseRouteUrl(value)
    return parsed === null
        ? Effect.fail(
              new RuntimeInvalid({
                  reason: `${field} must be an absolute http/https URL without credentials (got '${value}') while ${operation}`,
              })
          )
        : Effect.succeed(parsed)
}

/**
 * Resolve the cluster connection or fail with a message naming what is missing.
 * Reading the mounted files is the only effect; everything else is precedence.
 */
export function resolveKubernetesClusterConfig(input: {
    readonly env: KubernetesEnvReader
    readonly namespace?: string | null
    readonly readFileImpl?: (path: string) => Promise<string | null>
}): Effect.Effect<KubernetesClusterConfig, RuntimeInvalid> {
    return Effect.gen(function* () {
        const read = input.readFileImpl ?? readOptionalFile
        const explicitApiUrl = trimmed(input.env.get('KUBERNETES_API_URL'))
        const serviceHost = trimmed(input.env.get('KUBERNETES_SERVICE_HOST'))
        const servicePort =
            trimmed(input.env.get('KUBERNETES_SERVICE_PORT')) || '443'
        const inClusterApiUrl =
            serviceHost === '' ? '' : `https://${serviceHost}:${servicePort}`
        const rawApiUrl =
            explicitApiUrl !== '' ? explicitApiUrl : inClusterApiUrl
        if (rawApiUrl === '') {
            return yield* Effect.fail(
                new RuntimeInvalid({
                    reason: 'No Kubernetes cluster configuration is present: set KUBERNETES_API_URL + KUBERNETES_TOKEN, or run with KUBERNETES_SERVICE_HOST/KUBERNETES_SERVICE_PORT and the mounted service-account token',
                })
            )
        }
        const apiUrl = yield* requireHttpUrl(
            rawApiUrl,
            explicitApiUrl !== ''
                ? 'KUBERNETES_API_URL'
                : 'KUBERNETES_SERVICE_HOST',
            'resolving the Kubernetes cluster'
        )

        const envToken = trimmed(input.env.get('KUBERNETES_TOKEN'))
        const token =
            envToken !== ''
                ? envToken
                : ((yield* Effect.tryPromise({
                      try: () => read(SERVICE_ACCOUNT_TOKEN_PATH),
                      catch: () => null,
                  }).pipe(Effect.orElseSucceed(() => null)))?.trim() ?? '')
        if (token === '') {
            return yield* Effect.fail(
                new RuntimeInvalid({
                    reason: `No Kubernetes credentials are present: set KUBERNETES_TOKEN, or mount the service-account token at ${SERVICE_ACCOUNT_TOKEN_PATH}`,
                })
            )
        }

        const envCaFile = trimmed(input.env.get('KUBERNETES_CA_FILE'))
        const caFile =
            envCaFile !== ''
                ? envCaFile
                : explicitApiUrl !== ''
                  ? ''
                  : SERVICE_ACCOUNT_CA_PATH
        const caCert =
            caFile === ''
                ? null
                : yield* Effect.tryPromise({
                      try: () => read(caFile),
                      catch: () => null,
                  }).pipe(Effect.orElseSucceed(() => null))

        const envNamespace = trimmed(input.env.get('KUBERNETES_NAMESPACE'))
        const configuredNamespace = trimmed(input.namespace ?? '')
        const fileNamespace =
            envNamespace === '' && configuredNamespace === ''
                ? ((yield* Effect.tryPromise({
                      try: () => read(SERVICE_ACCOUNT_NAMESPACE_PATH),
                      catch: () => null,
                  }).pipe(Effect.orElseSucceed(() => null)))?.trim() ?? '')
                : ''
        const namespace =
            configuredNamespace || envNamespace || fileNamespace || 'default'

        const rawRouteBaseUrl = trimmed(
            input.env.get('KUBERNETES_ROUTE_BASE_URL')
        )
        const routeBaseUrl =
            rawRouteBaseUrl === ''
                ? null
                : withoutTrailingSlash(
                      yield* requireHttpUrl(
                          rawRouteBaseUrl,
                          'KUBERNETES_ROUTE_BASE_URL',
                          'resolving the Kubernetes route URL'
                      )
                  )

        return {
            apiUrl: withoutTrailingSlash(apiUrl),
            token,
            caCert: caCert === null || caCert.trim() === '' ? null : caCert,
            namespace,
            routeBaseUrl,
        }
    })
}
