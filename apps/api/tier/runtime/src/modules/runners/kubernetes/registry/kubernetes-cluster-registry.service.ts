import { Context, Effect } from 'effect'

import type {
    KubernetesClusterAuthMode,
    KubernetesClusterInsert,
} from '@deployer/schema/global/runtime/kubernetes-cluster'
import { trimTrailingSlash } from '@deployer/shared-utils/strings'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import {
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { RunnerEnvPort } from '../../runners.ports'
import { KubernetesApiClient } from '../kubernetes-api-client/kubernetes-api-client'
import {
    kubernetesClusterEnvDefaults,
    mergeKubernetesClusterConfig,
    readMountedServiceAccountCredentials,
    type KubernetesClusterConfig,
    type KubernetesEnvReader,
} from '../kubernetes-cluster-config'

import { KubernetesClusterRepository } from './kubernetes-cluster.repository'


import type { KubernetesClusterView } from './kubernetes-cluster.repository'

/**
 * The multi-cluster Kubernetes registry (B05).
 *
 * A cluster row is a connection, not a claim: `status` is only the last probe
 * result, and every deploy that uses a row re-resolves it. Reads never carry
 * `token`/`ca_cert`; `resolve` is the internal call that opens them and returns
 * the runner's config, which a procedure must never expose.
 *
 * The environment stays the degraded single-cluster BYO path: a row wins every
 * field it sets, and env only fills routing/storage defaults the row leaves
 * unset. `auth_mode = 'service-account'` reads the mounted token/CA instead of
 * the sealed column.
 */
export type KubernetesClusterCreateInput = {
    readonly name: string
    readonly apiUrl: string
    readonly namespace?: string | null
    readonly authMode?: KubernetesClusterAuthMode | null
    readonly token?: string | null
    readonly caCert?: string | null
    readonly routeBaseUrl?: string | null
    readonly ingressClass?: string | null
    readonly gatewayName?: string | null
    readonly gatewayNamespace?: string | null
    readonly storageClass?: string | null
    readonly defaultCluster?: boolean
}

export type KubernetesClusterUpdateInput = {
    readonly name?: string
    readonly apiUrl?: string
    readonly namespace?: string | null
    readonly authMode?: KubernetesClusterAuthMode | null
    readonly token?: string | null
    readonly caCert?: string | null
    readonly routeBaseUrl?: string | null
    readonly ingressClass?: string | null
    readonly gatewayName?: string | null
    readonly gatewayNamespace?: string | null
    readonly storageClass?: string | null
    readonly defaultCluster?: boolean
}

export type KubernetesClusterRegistryRequirements =
    | KubernetesClusterRepository
    | RunnerEnvPort
    | RuntimeDb
    | RuntimeDatabasePort

export type KubernetesClusterRegistryShape = {
    readonly list: () => Effect.Effect<
        KubernetesClusterView[],
        RuntimeInvalid,
        KubernetesClusterRegistryRequirements
    >
    readonly create: (
        input: KubernetesClusterCreateInput
    ) => Effect.Effect<
        KubernetesClusterView,
        RuntimeInvalid,
        KubernetesClusterRegistryRequirements
    >
    readonly update: (
        id: string,
        input: KubernetesClusterUpdateInput
    ) => Effect.Effect<
        KubernetesClusterView,
        RuntimeInvalid | RuntimeNotFound,
        KubernetesClusterRegistryRequirements
    >
    readonly remove: (
        id: string
    ) => Effect.Effect<
        void,
        RuntimeInvalid | RuntimeNotFound,
        KubernetesClusterRegistryRequirements
    >
    /** The runner config, secrets included. Internal use only. */
    readonly resolve: (
        clusterId?: string
    ) => Effect.Effect<
        KubernetesClusterConfig,
        RuntimeInvalid | RuntimeNotFound,
        KubernetesClusterRegistryRequirements
    >
    /** GET `/version`, then record `ready`/`unreachable` and the timestamp. */
    readonly probe: (
        id: string
    ) => Effect.Effect<
        KubernetesClusterView,
        RuntimeInvalid | RuntimeNotFound,
        KubernetesClusterRegistryRequirements
    >
}

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const DNS_SUBDOMAIN = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/
const MAX_NAME_LENGTH = 253

function trimmed(value: string | null | undefined): string {
    return (value ?? '').trim()
}

function nullIfBlank(value: string | null | undefined): string | null {
    const normalized = trimmed(value)
    return normalized === '' ? null : normalized
}

function requireDnsLabel(value: string, field: string): string {
    if (value === '' || value.length > 63 || !DNS_LABEL.test(value)) {
        throw new RuntimeInvalid({
            reason: `${field} must be a DNS-1123 label (lowercase letters, digits and '-', at most 63 characters; got '${value}')`,
        })
    }
    return value
}

function requireOptionalDnsSubdomain(
    value: string | null | undefined,
    field: string
): string | null {
    const normalized = nullIfBlank(value)
    if (normalized === null) return null
    if (
        normalized.length > MAX_NAME_LENGTH ||
        !DNS_SUBDOMAIN.test(normalized)
    ) {
        throw new RuntimeInvalid({
            reason: `${field} must be a DNS-1123 subdomain (lowercase letters, digits, '.' and '-'; got '${normalized}')`,
        })
    }
    return normalized
}

const stripTrailingSlash = trimTrailingSlash

type NormalizedClusterInput = {
    readonly name: string
    readonly apiUrl: string
    readonly namespace: string
    readonly authMode: KubernetesClusterAuthMode
    readonly token: string | null
    readonly caCert: string | null
    readonly routeBaseUrl: string | null
    readonly ingressClass: string | null
    readonly gatewayName: string | null
    readonly gatewayNamespace: string | null
    readonly storageClass: string | null
    readonly defaultCluster: boolean
}

function normalizeClusterInput(
    input: KubernetesClusterCreateInput,
    options: { readonly requireToken: boolean }
): NormalizedClusterInput {
    const name = trimmed(input.name)
    if (name === '' || name.length > 100) {
        throw new RuntimeInvalid({
            reason: 'The cluster name must be a non-empty string of at most 100 characters',
        })
    }
    const rawApiUrl = trimmed(input.apiUrl)
    if (rawApiUrl === '') {
        throw new RuntimeInvalid({
            reason: 'The cluster API URL is required',
        })
    }
    const apiUrl = stripTrailingSlash(requireKubernetesUrl(rawApiUrl, 'apiUrl'))
    const rawNamespace = trimmed(input.namespace)
    const namespace =
        rawNamespace === ''
            ? 'default'
            : requireDnsLabel(rawNamespace, 'namespace')
    const authMode: string = input.authMode ?? 'token'
    if (authMode !== 'token' && authMode !== 'service-account') {
        throw new RuntimeInvalid({
            reason: `authMode must be 'token' or 'service-account' (got '${authMode}')`,
        })
    }
    const token = nullIfBlank(input.token)
    if (authMode === 'token' && options.requireToken && token === null) {
        throw new RuntimeInvalid({
            reason: "A token is required when authMode is 'token'; use 'service-account' for the mounted credential",
        })
    }
    const routeBaseUrl =
        input.routeBaseUrl === undefined
            ? null
            : nullIfBlank(input.routeBaseUrl) === null
              ? null
              : stripTrailingSlash(
                    requireKubernetesUrl(
                        trimmed(input.routeBaseUrl),
                        'routeBaseUrl'
                    )
                )
    const ingressClass = requireOptionalDnsSubdomain(
        input.ingressClass,
        'ingressClass'
    )
    const gatewayName = requireOptionalDnsSubdomain(
        input.gatewayName,
        'gatewayName'
    )
    const gatewayNamespace = requireOptionalDnsSubdomain(
        input.gatewayNamespace,
        'gatewayNamespace'
    )
    if ((gatewayName === null) !== (gatewayNamespace === null)) {
        throw new RuntimeInvalid({
            reason: 'gatewayName and gatewayNamespace must be set together; a Gateway parent needs both',
        })
    }
    const storageClass = requireOptionalDnsSubdomain(
        input.storageClass,
        'storageClass'
    )
    return {
        name,
        apiUrl,
        namespace,
        authMode,
        token,
        caCert: nullIfBlank(input.caCert),
        routeBaseUrl,
        ingressClass,
        gatewayName,
        gatewayNamespace,
        storageClass,
        defaultCluster: input.defaultCluster === true,
    }
}

function requireKubernetesUrl(value: string, field: string): string {
    // Pure form of the shared URL rule: absolute http/https, no credentials.
    const parsed = (() => {
        try {
            return new URL(value)
        } catch {
            return null
        }
    })()
    if (
        parsed === null ||
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        parsed.username !== '' ||
        parsed.password !== '' ||
        parsed.hostname === ''
    ) {
        throw new RuntimeInvalid({
            reason: `${field} must be an absolute http/https URL without credentials (got '${value}')`,
        })
    }
    return parsed.toString()
}

function probeMessage(cause: unknown): string {
    const message = cause instanceof Error ? cause.message : String(cause)
    return message.length > 500 ? `${message.slice(0, 497)}...` : message
}

class KubernetesClusterRegistryImpl implements KubernetesClusterRegistryShape {
    list(): ReturnType<KubernetesClusterRegistryShape['list']> {
        return Effect.gen(function* () {
            const repository = yield* KubernetesClusterRepository
            return yield* repository.list()
        })
    }

    create(
        input: KubernetesClusterCreateInput
    ): ReturnType<KubernetesClusterRegistryShape['create']> {
        return Effect.gen(function* () {
            const normalized = yield* Effect.try({
                try: () => normalizeClusterInput(input, { requireToken: true }),
                catch: (cause) =>
                    cause instanceof RuntimeInvalid
                        ? cause
                        : new RuntimeInvalid({ reason: String(cause) }),
            })
            const repository = yield* KubernetesClusterRepository
            if (normalized.defaultCluster) {
                yield* repository.clearDefault()
            }
            return yield* repository.insert({
                name: normalized.name,
                apiUrl: normalized.apiUrl,
                namespace: normalized.namespace,
                authMode: normalized.authMode,
                token: normalized.token,
                caCert: normalized.caCert,
                routeBaseUrl: normalized.routeBaseUrl,
                ingressClass: normalized.ingressClass,
                gatewayName: normalized.gatewayName,
                gatewayNamespace: normalized.gatewayNamespace,
                storageClass: normalized.storageClass,
                defaultCluster: normalized.defaultCluster,
            })
        })
    }

    update(
        id: string,
        input: KubernetesClusterUpdateInput
    ): ReturnType<KubernetesClusterRegistryShape['update']> {
        return Effect.gen(function* () {
            const repository = yield* KubernetesClusterRepository
            const existing = yield* repository.findById(id)
            if (existing === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Kubernetes cluster '${id}' does not exist`,
                    })
                )
            }
            const authMode = input.authMode ?? existing.authMode
            const tokenWasProvided = input.token !== undefined
            const normalizedToken = tokenWasProvided
                ? nullIfBlank(input.token)
                : undefined
            const keepsExistingToken =
                !tokenWasProvided &&
                existing.hasToken &&
                existing.authMode === 'token'
            const token = (() => {
                if (authMode === 'service-account') return null
                if (normalizedToken !== undefined) return normalizedToken
                if (keepsExistingToken) return undefined
                return null
            })()
            if (authMode === 'token' && token === null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: "A token is required when authMode is 'token'; leave the token field unchanged, set a new one, or switch to 'service-account'",
                    })
                )
            }
            const patch: Partial<
                Omit<KubernetesClusterInsert, 'id' | 'createdAt'>
            > = {
                ...(input.name === undefined
                    ? {}
                    : {
                          name: yield* Effect.try({
                              try: () => {
                                  const name = trimmed(input.name)
                                  if (name === '' || name.length > 100) {
                                      throw new RuntimeInvalid({
                                          reason: 'The cluster name must be a non-empty string of at most 100 characters',
                                      })
                                  }
                                  return name
                              },
                              catch: (cause) =>
                                  cause instanceof RuntimeInvalid
                                      ? cause
                                      : new RuntimeInvalid({
                                            reason: String(cause),
                                        }),
                          }),
                      }),
                ...(input.apiUrl === undefined
                    ? {}
                    : {
                          apiUrl: yield* Effect.try({
                              try: () =>
                                  stripTrailingSlash(
                                      requireKubernetesUrl(
                                          trimmed(input.apiUrl),
                                          'apiUrl'
                                      )
                                  ),
                              catch: (cause) =>
                                  cause instanceof RuntimeInvalid
                                      ? cause
                                      : new RuntimeInvalid({
                                            reason: String(cause),
                                        }),
                          }),
                      }),
                ...(input.namespace === undefined
                    ? {}
                    : {
                          namespace: yield* Effect.try({
                              try: () =>
                                  requireDnsLabel(
                                      trimmed(input.namespace),
                                      'namespace'
                                  ),
                              catch: (cause) =>
                                  cause instanceof RuntimeInvalid
                                      ? cause
                                      : new RuntimeInvalid({
                                            reason: String(cause),
                                        }),
                          }),
                      }),
                authMode,
                ...(token === undefined ? {} : { token }),
                ...(input.caCert === undefined
                    ? {}
                    : { caCert: nullIfBlank(input.caCert) }),
                ...(input.routeBaseUrl === undefined
                    ? {}
                    : {
                          routeBaseUrl:
                              nullIfBlank(input.routeBaseUrl) === null
                                  ? null
                                  : stripTrailingSlash(
                                        yield* Effect.try({
                                            try: () =>
                                                requireKubernetesUrl(
                                                    trimmed(
                                                        input.routeBaseUrl ?? ''
                                                    ),
                                                    'routeBaseUrl'
                                                ),
                                            catch: (cause) =>
                                                cause instanceof RuntimeInvalid
                                                    ? cause
                                                    : new RuntimeInvalid({
                                                          reason: String(cause),
                                                      }),
                                        })
                                    ),
                      }),
                ...(input.ingressClass === undefined
                    ? {}
                    : {
                          ingressClass: yield* Effect.try({
                              try: () =>
                                  requireOptionalDnsSubdomain(
                                      input.ingressClass,
                                      'ingressClass'
                                  ),
                              catch: (cause) =>
                                  cause instanceof RuntimeInvalid
                                      ? cause
                                      : new RuntimeInvalid({
                                            reason: String(cause),
                                        }),
                          }),
                      }),
                ...(input.gatewayName === undefined
                    ? {}
                    : {
                          gatewayName: yield* Effect.try({
                              try: () =>
                                  requireOptionalDnsSubdomain(
                                      input.gatewayName,
                                      'gatewayName'
                                  ),
                              catch: (cause) =>
                                  cause instanceof RuntimeInvalid
                                      ? cause
                                      : new RuntimeInvalid({
                                            reason: String(cause),
                                        }),
                          }),
                      }),
                ...(input.gatewayNamespace === undefined
                    ? {}
                    : {
                          gatewayNamespace: yield* Effect.try({
                              try: () =>
                                  requireOptionalDnsSubdomain(
                                      input.gatewayNamespace,
                                      'gatewayNamespace'
                                  ),
                              catch: (cause) =>
                                  cause instanceof RuntimeInvalid
                                      ? cause
                                      : new RuntimeInvalid({
                                            reason: String(cause),
                                        }),
                          }),
                      }),
                ...(input.storageClass === undefined
                    ? {}
                    : {
                          storageClass: yield* Effect.try({
                              try: () =>
                                  requireOptionalDnsSubdomain(
                                      input.storageClass,
                                      'storageClass'
                                  ),
                              catch: (cause) =>
                                  cause instanceof RuntimeInvalid
                                      ? cause
                                      : new RuntimeInvalid({
                                            reason: String(cause),
                                        }),
                          }),
                      }),
                ...(input.defaultCluster === undefined
                    ? {}
                    : { defaultCluster: input.defaultCluster }),
            }
            const nextGatewayName =
                patch.gatewayName === undefined
                    ? existing.gatewayName
                    : patch.gatewayName
            const nextGatewayNamespace =
                patch.gatewayNamespace === undefined
                    ? existing.gatewayNamespace
                    : patch.gatewayNamespace
            if (
                (nextGatewayName === null) !==
                (nextGatewayNamespace === null)
            ) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'gatewayName and gatewayNamespace must be set together; a Gateway parent needs both',
                    })
                )
            }
            if (patch.defaultCluster === true) {
                yield* repository.clearDefault(id)
            }
            const updated = yield* repository.update(id, patch)
            if (updated === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Kubernetes cluster '${id}' does not exist`,
                    })
                )
            }
            return updated
        })
    }

    remove(id: string): ReturnType<KubernetesClusterRegistryShape['remove']> {
        return Effect.gen(function* () {
            const repository = yield* KubernetesClusterRepository
            const removed = yield* repository.remove(id)
            if (!removed) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Kubernetes cluster '${id}' does not exist`,
                    })
                )
            }
        })
    }

    resolve(
        clusterId?: string
    ): ReturnType<KubernetesClusterRegistryShape['resolve']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* KubernetesClusterRepository
            const row =
                clusterId === undefined
                    ? yield* repository.findDefault()
                    : yield* repository.findById(clusterId)
            if (row === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason:
                            clusterId === undefined
                                ? 'No Kubernetes cluster is configured as the default and no clusterId was given'
                                : `Kubernetes cluster '${clusterId}' does not exist`,
                    })
                )
            }
            if (row.status === 'disabled') {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Kubernetes cluster '${row.name}' is disabled; enable it before deploying to it`,
                    })
                )
            }
            return yield* this.connectionConfig(row)
        })
    }

    probe(id: string): ReturnType<KubernetesClusterRegistryShape['probe']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* KubernetesClusterRepository
            const row = yield* repository.findById(id)
            if (row === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Kubernetes cluster '${id}' does not exist`,
                    })
                )
            }
            // Probing is also how an operator validates a `disabled` row before
            // enabling it, so resolve's disabled refusal is bypassed here.
            const config = yield* this.connectionConfig(row)
            const client = new KubernetesApiClient(config)
            const outcome = yield* client.getVersion().pipe(
                Effect.match({
                    onFailure: (error: unknown) => ({
                        ok: false as const,
                        error,
                    }),
                    onSuccess: (value) => ({ ok: true as const, value }),
                })
            )
            const lastCheckedAt = new Date()
            const updated = yield* repository.setProbeResult(id, {
                status:
                    row.status === 'disabled'
                        ? 'disabled'
                        : outcome.ok
                          ? 'ready'
                          : 'unreachable',
                lastError: outcome.ok ? null : probeMessage(outcome.error),
                lastCheckedAt,
            })
            if (updated === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Kubernetes cluster '${id}' does not exist`,
                    })
                )
            }
            return updated
        })
    }

    /** Build the connection from a row, merged over the env's routing defaults. */
    private connectionConfig(
        row: KubernetesClusterView
    ): Effect.Effect<
        KubernetesClusterConfig,
        RuntimeInvalid,
        KubernetesClusterRegistryRequirements
    > {
        return Effect.gen(function* () {
            const repository = yield* KubernetesClusterRepository
            const credentials = yield* repository.credentials(row.id)
            let token = credentials?.token ?? ''
            let caCert = credentials?.caCert ?? null
            if (row.authMode === 'service-account') {
                const mounted = yield* readMountedServiceAccountCredentials()
                token = mounted.token ?? ''
                caCert = caCert ?? mounted.caCert
            }
            if (token === '') {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason:
                            row.authMode === 'service-account'
                                ? `Kubernetes cluster '${row.name}' uses the service-account credential, but no mounted token exists at /var/run/secrets/kubernetes.io/serviceaccount/token`
                                : `Kubernetes cluster '${row.name}' has no token; set one before deploying to it`,
                    })
                )
            }
            const env = yield* RunnerEnvPort
            // The shared ApiEnv schema does not declare the Kubernetes routing keys
            // yet; the integration snippet adds them (B05 notes). Until then the
            // cast is the seam: the keys are read at runtime from the same env.
            const envReader = env as unknown as KubernetesEnvReader
            const defaults = yield* kubernetesClusterEnvDefaults(envReader)
            return mergeKubernetesClusterConfig(defaults, {
                apiUrl: row.apiUrl,
                token,
                caCert,
                namespace: row.namespace,
                routeBaseUrl: row.routeBaseUrl,
                ingressClass: row.ingressClass,
                gatewayName: row.gatewayName,
                gatewayNamespace: row.gatewayNamespace,
                storageClass: row.storageClass,
            })
        })
    }
}

export class KubernetesClusterRegistry extends Context.Service<
    KubernetesClusterRegistry,
    KubernetesClusterRegistryShape
>()('runtime/KubernetesClusterRegistry') {
    static readonly live = KubernetesClusterRegistryImpl
}
