/**
 * Where the Kubernetes runner finds its API and credentials.
 *
 * Two supported shapes:
 *  - in-cluster: the injected `KUBERNETES_SERVICE_HOST`/`PORT` plus the mounted
 *    service-account token and CA;
 *  - explicit: `KUBERNETES_API_URL` + `KUBERNETES_TOKEN` (and an optional
 *    `KUBERNETES_CA_FILE` for a private CA).
 *
 * A registry row (`kubernetes_clusters`) is the multi-cluster shape: its
 * connection wins on every field it sets, and the environment remains the
 * degraded single-cluster BYO path that fills routing/storage defaults. The
 * namespace follows the same precedence: the saved runner config, then the
 * registry row, then `KUBERNETES_NAMESPACE`, the service-account namespace file,
 * then `default`.
 */
import { readFile } from 'node:fs/promises'

import { Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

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
    | 'KUBERNETES_INGRESS_CLASS'
    | 'KUBERNETES_STORAGE_CLASS'
    | 'KUBERNETES_GATEWAY_NAME'
    | 'KUBERNETES_GATEWAY_NAMESPACE'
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
    /** Ingress class for a generated Ingress; absent means the cluster default. */
    readonly ingressClass?: string | null
    /** Gateway API parent name; absent means no HTTPRoute is generated. */
    readonly gatewayName?: string | null
    /** Gateway API parent namespace (required when `gatewayName` is set). */
    readonly gatewayNamespace?: string | null
    /** StorageClass for generated PVCs; absent means the cluster default. */
    readonly storageClass?: string | null
}

/** The non-connection routing/storage fields a cluster row may inherit from env. */
export type KubernetesClusterDefaults = {
    readonly routeBaseUrl: string | null
    readonly ingressClass: string | null
    readonly gatewayName: string | null
    readonly gatewayNamespace: string | null
    readonly storageClass: string | null
}

/** The mounted service-account credential, when the pod has one. */
export type KubernetesServiceAccountCredentials = {
    readonly token: string | null
    readonly caCert: string | null
}

function trimmed(value: string | undefined): string {
    return (value ?? '').trim()
}

function withoutTrailingSlash(value: string): string {
    return value.replace(/\/+$/, '')
}

function nullIfBlank(value: string | null | undefined): string | null {
    const normalized = trimmed(value ?? '')
    return normalized === '' ? null : normalized
}

async function readOptionalFile(path: string): Promise<string | null> {
    try {
        return await readFile(path, 'utf8')
    } catch {
        return null
    }
}

/** Validate an operator-provided absolute URL, or fail with the field name. */
export function requireKubernetesHttpUrl(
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
 * Read the mounted service-account token/CA. A missing file is `null`, never a
 * failure: the caller decides whether the credential is required.
 */
export function readMountedServiceAccountCredentials(input?: {
    readonly readFileImpl?: (path: string) => Promise<string | null>
}): Effect.Effect<KubernetesServiceAccountCredentials> {
    return Effect.gen(function* () {
        const read = input?.readFileImpl ?? readOptionalFile
        const [rawToken, rawCa] = yield* Effect.all([
            fromAbortable(
                async (signal) => {
                    signal.throwIfAborted()
                    const value = await read(SERVICE_ACCOUNT_TOKEN_PATH)
                    signal.throwIfAborted()
                    return value
                },
                () => null
            ).pipe(Effect.orElseSucceed(() => null)),
            fromAbortable(
                async (signal) => {
                    signal.throwIfAborted()
                    const value = await read(SERVICE_ACCOUNT_CA_PATH)
                    signal.throwIfAborted()
                    return value
                },
                () => null
            ).pipe(Effect.orElseSucceed(() => null)),
        ])
        const token = rawToken?.trim() ?? ''
        const caCert = rawCa?.trim() ?? ''
        return {
            token: token === '' ? null : token,
            caCert: caCert === '' ? null : caCert,
        }
    })
}

/**
 * The routing/storage defaults an operator may keep in env while the
 * connection itself comes from a registry row. The connection fields are NOT
 * read here: a registry row is the only source of API URL/token in that path.
 */
export function kubernetesClusterEnvDefaults(
    env: KubernetesEnvReader
): Effect.Effect<KubernetesClusterDefaults, RuntimeInvalid> {
    return Effect.gen(function* () {
        const rawRouteBaseUrl = trimmed(env.get('KUBERNETES_ROUTE_BASE_URL'))
        const routeBaseUrl =
            rawRouteBaseUrl === ''
                ? null
                : withoutTrailingSlash(
                      yield* requireKubernetesHttpUrl(
                          rawRouteBaseUrl,
                          'KUBERNETES_ROUTE_BASE_URL',
                          'resolving the Kubernetes route URL'
                      )
                  )
        const gatewayName = nullIfBlank(env.get('KUBERNETES_GATEWAY_NAME'))
        const gatewayNamespace = nullIfBlank(
            env.get('KUBERNETES_GATEWAY_NAMESPACE')
        )
        if ((gatewayName === null) !== (gatewayNamespace === null)) {
            return yield* Effect.fail(
                new RuntimeInvalid({
                    reason: 'KUBERNETES_GATEWAY_NAME and KUBERNETES_GATEWAY_NAMESPACE must be set together; a Gateway parent needs both a name and a namespace',
                })
            )
        }
        return {
            routeBaseUrl,
            ingressClass: nullIfBlank(env.get('KUBERNETES_INGRESS_CLASS')),
            gatewayName,
            gatewayNamespace,
            storageClass: nullIfBlank(env.get('KUBERNETES_STORAGE_CLASS')),
        }
    })
}

/**
 * Layer a registry-provided cluster over the environment defaults.
 *
 * The cluster wins every connection field it carries. The env fills ONLY the
 * routing/storage defaults the row leaves unset, which is what keeps the env
 * path a usable single-cluster fallback without ever overriding an explicit
 * registry choice.
 */
export function mergeKubernetesClusterConfig(
    defaults: KubernetesClusterDefaults,
    cluster: KubernetesClusterConfig
): KubernetesClusterConfig {
    return {
        apiUrl: cluster.apiUrl,
        token: cluster.token,
        caCert: cluster.caCert,
        namespace: cluster.namespace,
        routeBaseUrl: cluster.routeBaseUrl ?? defaults.routeBaseUrl,
        ingressClass: cluster.ingressClass ?? defaults.ingressClass,
        gatewayName: cluster.gatewayName ?? defaults.gatewayName,
        gatewayNamespace: cluster.gatewayNamespace ?? defaults.gatewayNamespace,
        storageClass: cluster.storageClass ?? defaults.storageClass,
    }
}

/**
 * Resolve the env-only cluster connection or fail with a message naming what is
 * missing. Reading the mounted files is the only effect; everything else is
 * precedence.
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
        const apiUrl = yield* requireKubernetesHttpUrl(
            rawApiUrl,
            explicitApiUrl !== ''
                ? 'KUBERNETES_API_URL'
                : 'KUBERNETES_SERVICE_HOST',
            'resolving the Kubernetes cluster'
        )

        const envToken = trimmed(input.env.get('KUBERNETES_TOKEN'))
        const mounted = yield* readMountedServiceAccountCredentials({
            readFileImpl: read,
        })
        const token = envToken !== '' ? envToken : (mounted.token ?? '')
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

        const defaults = yield* kubernetesClusterEnvDefaults(input.env)
        return {
            apiUrl: withoutTrailingSlash(apiUrl),
            token,
            caCert: caCert === null || caCert.trim() === '' ? null : caCert,
            namespace,
            routeBaseUrl: defaults.routeBaseUrl,
            ...(defaults.ingressClass === null
                ? {}
                : { ingressClass: defaults.ingressClass }),
            ...(defaults.gatewayName === null
                ? {}
                : { gatewayName: defaults.gatewayName }),
            ...(defaults.gatewayNamespace === null
                ? {}
                : { gatewayNamespace: defaults.gatewayNamespace }),
            ...(defaults.storageClass === null
                ? {}
                : { storageClass: defaults.storageClass }),
        }
    })
}
