/**
 * A minimal Kubernetes API client for the runtime runner.
 *
 * It deliberately speaks the four calls the runner needs — server-side apply
 * (Deployment/Service), read rollout status, list and delete labeled resources —
 * over `fetch`, so no client library or kubeconfig is required and the exact
 * payloads are testable with a fake fetch.
 */
import { Effect } from 'effect'

import { RuntimeInvalid } from '../../../core/runtime.errors'

import type { KubernetesClusterConfig } from './kubernetes-cluster-config'

/** Bun's fetch accepts a `tls` init for a private cluster CA. */
type KubernetesRequestInit = RequestInit & {
    readonly tls?: { readonly ca?: string }
}

export type KubernetesFetch = (
    input: string,
    init?: KubernetesRequestInit
) => Promise<Response>

export type KubernetesApiClientOptions = KubernetesClusterConfig & {
    readonly fetchImpl?: KubernetesFetch
}

type KubernetesResourceKind = 'deployments' | 'services'

const RESOURCE_PATHS: Record<KubernetesResourceKind, string> = {
    deployments: 'apis/apps/v1',
    services: 'api/v1',
}

function metadataName(manifest: Record<string, unknown>): string {
    const metadata = manifest.metadata
    const name =
        typeof metadata === 'object' && metadata !== null
            ? (metadata as Record<string, unknown>).name
            : undefined
    if (typeof name !== 'string' || name.trim() === '') {
        throw new RuntimeInvalid({
            reason: 'A Kubernetes manifest has no metadata.name',
        })
    }
    return name.trim()
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function responseDetail(body: string): string {
    const trimmed = body.trim()
    return trimmed.length === 0 ? '' : `: ${trimmed.slice(0, 500)}`
}

export class KubernetesApiClient {
    private readonly apiUrl: string
    private readonly token: string
    private readonly caCert: string | null
    private readonly fetchImpl: KubernetesFetch

    constructor(options: KubernetesApiClientOptions) {
        this.apiUrl = options.apiUrl.replace(/\/+$/, '')
        this.token = options.token
        this.caCert = options.caCert
        this.fetchImpl = options.fetchImpl ?? fetch
    }

    private request(
        method: 'GET' | 'PATCH' | 'DELETE',
        path: string,
        options: {
            readonly body?: Record<string, unknown>
            readonly contentType?: string
            readonly allowNotFound?: boolean
        } = {}
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        const init: KubernetesRequestInit = {
            method,
            headers: {
                Accept: 'application/json',
                Authorization: `Bearer ${this.token}`,
                ...(options.body === undefined
                    ? {}
                    : {
                          'Content-Type':
                              options.contentType ?? 'application/json',
                      }),
            },
            ...(options.body === undefined
                ? {}
                : { body: JSON.stringify(options.body) }),
            ...(this.caCert === null ? {} : { tls: { ca: this.caCert } }),
        }
        const url = `${this.apiUrl}${path}`
        return Effect.tryPromise({
            try: async () => {
                const response = await this.fetchImpl(url, init)
                const text = await response.text()
                if (!response.ok) {
                    if (
                        options.allowNotFound === true &&
                        response.status === 404
                    ) {
                        return null
                    }
                    throw new RuntimeInvalid({
                        reason: `Kubernetes API ${method} ${path} failed with HTTP ${String(response.status)}${responseDetail(text)}`,
                    })
                }
                if (text.trim() === '') return null
                try {
                    const parsed: unknown = JSON.parse(text)
                    return typeof parsed === 'object' && parsed !== null
                        ? (parsed as Record<string, unknown>)
                        : null
                } catch {
                    throw new RuntimeInvalid({
                        reason: `Kubernetes API ${method} ${path} returned invalid JSON`,
                    })
                }
            },
            catch: (error) =>
                error instanceof RuntimeInvalid
                    ? error
                    : new RuntimeInvalid({
                          reason: `Kubernetes API ${method} ${path} failed: ${errorMessage(error)}`,
                      }),
        })
    }

    private resourcePath(
        kind: KubernetesResourceKind,
        namespace: string,
        name?: string
    ): string {
        const collection = `/${RESOURCE_PATHS[kind]}/namespaces/${encodeURIComponent(namespace)}/${kind}`
        return name === undefined
            ? collection
            : `${collection}/${encodeURIComponent(name)}`
    }

    /** Server-side apply: create or update in one idempotent call. */
    applyResource(
        kind: KubernetesResourceKind,
        namespace: string,
        manifest: Record<string, unknown>
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        return Effect.gen({ self: this }, function* () {
            const name = yield* Effect.try({
                try: () => metadataName(manifest),
                catch: (cause) =>
                    cause instanceof RuntimeInvalid
                        ? cause
                        : new RuntimeInvalid({
                              reason: 'A Kubernetes manifest has no metadata.name',
                          }),
            })
            return yield* this.request(
                'PATCH',
                `${this.resourcePath(kind, namespace, name)}?fieldManager=deployer&force=true`,
                {
                    body: manifest,
                    contentType: 'application/apply-patch+yaml',
                }
            )
        })
    }

    getResource(
        kind: KubernetesResourceKind,
        namespace: string,
        name: string
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        return this.request('GET', this.resourcePath(kind, namespace, name), {
            allowNotFound: true,
        })
    }

    listResources(
        kind: KubernetesResourceKind,
        namespace: string,
        labelSelector: string
    ): Effect.Effect<Record<string, unknown>[], RuntimeInvalid> {
        return this.request(
            'GET',
            `${this.resourcePath(kind, namespace)}?labelSelector=${encodeURIComponent(labelSelector)}`
        ).pipe(
            Effect.map((body) => {
                const items = body?.items
                return Array.isArray(items)
                    ? items.filter(
                          (item): item is Record<string, unknown> =>
                              typeof item === 'object' && item !== null
                      )
                    : []
            })
        )
    }

    /** Deletion is idempotent: a resource already gone is not an error. */
    deleteResource(
        kind: KubernetesResourceKind,
        namespace: string,
        name: string
    ): Effect.Effect<void, RuntimeInvalid> {
        return this.request(
            'DELETE',
            `${this.resourcePath(kind, namespace, name)}?propagationPolicy=Background`,
            { allowNotFound: true }
        ).pipe(Effect.asVoid)
    }
}
