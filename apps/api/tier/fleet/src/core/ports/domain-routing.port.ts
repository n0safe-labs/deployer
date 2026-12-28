import { Context, type Effect } from 'effect'

import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import type { TraefikRepository } from '@deployer/shared/core/modules/traefik/repositories/traefik.repository'

export type ResolvedServiceUrl = {
    mappingId: string
    /** hostname only, e.g. "api.example.com" or "example.com" */
    host: string
    /** base domain, e.g. "example.com" */
    domain: string
    /** subdomain label, e.g. "api", or null for root */
    subdomain: string | null
    /** URL path prefix, e.g. "/v1", or null */
    basePath: string | null
    /** full URL, e.g. "https://api.example.com/v1" */
    fullUrl: string
    isPrimary: boolean
    sslEnabled: boolean
    sslProvider: 'letsencrypt' | 'custom' | 'none'
}

/** Effect view of domain routing: what the preview lifecycle reads and writes. */
export type DomainRoutingShape = {
    /** Every reachable URL of a service, read from project's peer contract. */
    readonly resolveServiceUrls: (
        serviceId: string
    ) => Effect.Effect<ResolvedServiceUrl[], StorageFailure>
    /** Add a temporary preview route without touching the stable ones. `null` when there is nowhere to put it. */
    readonly addPreviewRoute: (
        serviceId: string,
        host: string,
        options?: { sslEnabled?: boolean }
    ) => Effect.Effect<
        { configId: string; routeId: string } | null,
        StorageFailure,
        TraefikRepository | DatabasePort
    >
    /** Deactivate a preview route; whether one was found. */
    readonly removePreviewRoute: (
        serviceId: string,
        host: string
    ) => Effect.Effect<
        boolean,
        StorageFailure,
        TraefikRepository | DatabasePort
    >
}

export class DomainRouting extends Context.Service<
    DomainRouting,
    DomainRoutingShape
>()('fleet/DomainRouting') {}
