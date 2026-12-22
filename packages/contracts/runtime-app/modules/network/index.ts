import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export {
    NETWORK_FEATURE,
    NETWORK_FEATURE_SCOPES,
    NETWORK_MANAGE_SCOPE,
    NETWORK_PROCEDURE_REGISTRY_ADDITIONS,
    NETWORK_READ_SCOPE,
} from './registry'

const runtimeAppHostnameRegex =
    /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

const runtimeAppHostnameSchema = z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(runtimeAppHostnameRegex, 'host must be a lowercase DNS name')
    .refine(
        (host) => !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host),
        'host must not be an IP address'
    )

export const runtimeAppUrlTlsSchema = z.object({
    enabled: z.boolean(),
    status: z.enum([
        'valid',
        'expiring',
        'expired',
        'missing',
        'pending',
        'unknown',
    ]),
    provider: z.string().nullable(),
    issuer: z.string().nullable(),
    sans: z.array(z.string()),
    notBefore: z.iso.datetime().nullable(),
    notAfter: z.iso.datetime().nullable(),
    lastCheckedAt: z.iso.datetime().nullable(),
    source: z.enum(['assignment', 'domain_probe', 'route', 'none', 'unknown']),
    reason: z.string().nullable(),
})

export type RuntimeAppUrlTls = z.infer<typeof runtimeAppUrlTlsSchema>

export const runtimeAppUrlSchema = z.object({
    id: z.string(),
    scheme: z.enum(['https', 'http']),
    host: z.string(),
    path: z.string(),
    url: z.string(),
    targetPort: z.number().int().nullable(),
    visibility: z.enum(['public', 'private', 'unknown']),
    lane: z.string().nullable(),
    source: z.enum(['ingress_route', 'service_domain_mapping', 'external_url']),
    status: z.enum(['active', 'pending', 'disabled', 'unknown']),
    verification: z.object({
        status: z.enum(['verified', 'pending', 'unverified', 'unknown']),
        method: z.string().nullable(),
        checkedAt: z.iso.datetime().nullable(),
        verifiedAt: z.iso.datetime().nullable(),
        reason: z.string().nullable(),
    }),
    ownership: z.object({
        routeId: z.string().nullable(),
        projectDomainId: z.string().nullable(),
        mappingId: z.string().nullable(),
        hostnameRequestId: z.string().nullable(),
    }),
    tls: runtimeAppUrlTlsSchema,
})

export type RuntimeAppUrl = z.infer<typeof runtimeAppUrlSchema>

export const runtimeAppUrlSourceSchema = z.object({
    source: z.enum(['ingress', 'domains', 'tls', 'bindings']),
    status: z.enum(['available', 'empty', 'unavailable']),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
    reason: z.string().nullable(),
})

export type RuntimeAppUrlSource = z.infer<typeof runtimeAppUrlSourceSchema>

export const runtimeAppUrlsSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    organizationId: z.string(),
    urls: z.array(runtimeAppUrlSchema),
    sources: z.array(runtimeAppUrlSourceSchema),
    generatedAt: z.iso.datetime(),
})

export type RuntimeAppUrls = z.infer<typeof runtimeAppUrlsSchema>

export const runtimeAppHostnameRequestStatusSchema = z.enum([
    'pending_verification',
    'verified',
    'verified_unrouted',
    'failed',
    'refused',
    'removed',
])

export type RuntimeAppHostnameRequestStatus = z.infer<
    typeof runtimeAppHostnameRequestStatusSchema
>

export const runtimeAppHostnameRequestSchema = z.object({
    id: z.uuid(),
    host: z.string(),
    pathPrefix: z.string(),
    scheme: z.enum(['https', 'http']),
    status: runtimeAppHostnameRequestStatusSchema,
    verification: z.object({
        method: z.literal('txt_record'),
        recordName: z.string(),
        recordValue: z.string().nullable(),
        verifiedAt: z.iso.datetime().nullable(),
        lastCheckedAt: z.iso.datetime().nullable(),
    }),
    routing: z.object({
        status: z.enum(['unrouted', 'routing_refused', 'routed', 'removed']),
        provider: z.string().nullable(),
        ref: z.string().nullable(),
        refusal: z
            .object({
                code: z.string(),
                dependency: z.string(),
                manualPath: z.string(),
                message: z.string(),
            })
            .nullable(),
    }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeAppHostnameRequest = z.infer<
    typeof runtimeAppHostnameRequestSchema
>

export const runtimeAppHostnameAddInputSchema = z
    .object({
        host: runtimeAppHostnameSchema,
        pathPrefix: z
            .string()
            .trim()
            .min(1)
            .max(255)
            .regex(
                /^\/(?:[^\s?#]*)$/,
                'pathPrefix must be an absolute path without query or fragment'
            )
            .default('/'),
        scheme: z.enum(['https', 'http']).default('https'),
    })
    .strict()

export type RuntimeAppHostnameAddInput = z.input<
    typeof runtimeAppHostnameAddInputSchema
>

export const runtimeAppHostnameAddSchema = z.object({
    request: runtimeAppHostnameRequestSchema,
    recordName: z.string(),
    recordValue: z.string(),
    instructions: z.string(),
    routingDependency: z.string(),
    routingManualPath: z.string(),
})

export type RuntimeAppHostnameAdd = z.infer<typeof runtimeAppHostnameAddSchema>

export const runtimeAppHostnameVerifySchema = z.object({
    request: runtimeAppHostnameRequestSchema,
    verification: z.object({
        ok: z.boolean(),
        reason: z.string().nullable(),
        checkedAt: z.iso.datetime(),
        recordName: z.string(),
        recordValue: z.string().nullable(),
    }),
})

export type RuntimeAppHostnameVerify = z.infer<
    typeof runtimeAppHostnameVerifySchema
>

export const runtimeAppHostnameParamsSchema = z.object({
    requestId: z.uuid(),
})

export type RuntimeAppHostnameParams = z.infer<
    typeof runtimeAppHostnameParamsSchema
>

export const runtimeAppHostnameRemoveSchema = z.object({
    removed: z.literal(true),
})

export type RuntimeAppHostnameRemove = z.infer<
    typeof runtimeAppHostnameRemoveSchema
>

export const runtimeAppPortPublicationStatusSchema = z.enum([
    'allocated',
    'exposed',
    'refused',
    'released',
    'expired',
])

export type RuntimeAppPortPublicationStatus = z.infer<
    typeof runtimeAppPortPublicationStatusSchema
>

export const runtimeAppPortPublicationSchema = z.object({
    id: z.uuid(),
    leaseId: z.uuid(),
    targetPort: z.number().int(),
    publicPort: z.number().int(),
    publicHost: z.string(),
    protocol: z.enum(['tcp', 'udp']),
    publicUrl: z.string().nullable(),
    status: runtimeAppPortPublicationStatusSchema,
    processId: z.uuid().nullable(),
    sidecarId: z.uuid().nullable(),
    ingress: z.object({
        provider: z.string().nullable(),
        routeId: z.string().nullable(),
        routeName: z.string().nullable(),
    }),
    refusal: z
        .object({
            code: z.string(),
            dependency: z.string(),
            manualPath: z.string(),
            message: z.string(),
        })
        .nullable(),
    expiresAt: z.iso.datetime().nullable(),
    releasedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeAppPortPublication = z.infer<
    typeof runtimeAppPortPublicationSchema
>

export const runtimeAppPortsListSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    publications: z.array(runtimeAppPortPublicationSchema),
    quota: z.object({
        maxActive: z.number().int(),
        active: z.number().int(),
    }),
    generatedAt: z.iso.datetime(),
})

export type RuntimeAppPortsList = z.infer<typeof runtimeAppPortsListSchema>

export const runtimeAppPortAllocateInputSchema = z
    .object({
        targetPort: z.number().int().min(1).max(65535),
        protocol: z.enum(['tcp', 'udp']).default('tcp'),
        processId: z.uuid().optional(),
        sidecarId: z.uuid().optional(),
        publicHost: z.string().min(1).max(253).optional(),
        ttlSeconds: z.number().int().min(60).max(86400).default(3600),
    })
    .strict()

export type RuntimeAppPortAllocateInput = z.input<
    typeof runtimeAppPortAllocateInputSchema
>

export const runtimeAppPortPublicationParamsSchema = z.object({
    publicationId: z.uuid(),
})

export type RuntimeAppPortPublicationParams = z.infer<
    typeof runtimeAppPortPublicationParamsSchema
>

export const runtimeAppPortExposeInputSchema = z
    .object({
        publicHost: z.string().min(1).max(253).optional(),
    })
    .strict()

export type RuntimeAppPortExposeInput = z.input<
    typeof runtimeAppPortExposeInputSchema
>

export const runtimeNetworkUrlsListContract = standard
    .zod(runtimeAppUrlsSchema, 'runtimeAppUrls')
    .list()
    .path('/v1/network/urls')
    .input((b) => b.query(z.object({})))
    .output(runtimeAppUrlsSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeNetworkHostnameAddContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/network/hostnames',
})
    .input((b) => b.body(runtimeAppHostnameAddInputSchema))
    .output(runtimeAppHostnameAddSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeNetworkHostnameVerifyContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/network/hostnames/{requestId}/verify',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeAppHostnameParamsSchema))
    .output(runtimeAppHostnameVerifySchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeNetworkHostnameRemoveContract = new RouteBuilder({
    method: 'DELETE',
    path: '/v1/network/hostnames/{requestId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeAppHostnameParamsSchema))
    .output(runtimeAppHostnameRemoveSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeNetworkPortsListContract = standard
    .zod(runtimeAppPortsListSchema, 'runtimeAppPortsList')
    .list()
    .path('/v1/network/ports')
    .input((b) => b.query(z.object({})))
    .output(runtimeAppPortsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeNetworkPortAllocateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/network/ports',
})
    .input((b) => b.body(runtimeAppPortAllocateInputSchema))
    .output(runtimeAppPortPublicationSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeNetworkPortExposeContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/network/ports/{publicationId}/expose',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeAppPortPublicationParamsSchema)
            .body(runtimeAppPortExposeInputSchema)
    )
    .output(runtimeAppPortPublicationSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeNetworkPortReleaseContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/network/ports/{publicationId}/release',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeAppPortPublicationParamsSchema))
    .output(runtimeAppPortPublicationSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeNetworkContract = oc.router({
    urls: oc.router({
        list: runtimeNetworkUrlsListContract,
    }),
    hostnames: oc.router({
        add: runtimeNetworkHostnameAddContract,
        verify: runtimeNetworkHostnameVerifyContract,
        remove: runtimeNetworkHostnameRemoveContract,
    }),
    ports: oc.router({
        list: runtimeNetworkPortsListContract,
        allocate: runtimeNetworkPortAllocateContract,
        expose: runtimeNetworkPortExposeContract,
        release: runtimeNetworkPortReleaseContract,
    }),
})

export type RuntimeNetworkContract = typeof runtimeNetworkContract

export const domainAppNetworkUrlsListContract = standard
    .zod(runtimeAppUrlsSchema, 'domainAppNetworkUrls')
    .list()
    .path('/app/v1/runtime/network/urls')
    .input((b) => b.query(z.object({})))
    .output(runtimeAppUrlsSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppNetworkHostnameAddContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/network/hostnames',
})
    .input((b) => b.body(runtimeAppHostnameAddInputSchema))
    .output(runtimeAppHostnameAddSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppNetworkHostnameVerifyContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/network/hostnames/{requestId}/verify',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeAppHostnameParamsSchema))
    .output(runtimeAppHostnameVerifySchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppNetworkHostnameRemoveContract = new RouteBuilder({
    method: 'DELETE',
    path: '/app/v1/runtime/network/hostnames/{requestId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeAppHostnameParamsSchema))
    .output(runtimeAppHostnameRemoveSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppNetworkPortsListContract = standard
    .zod(runtimeAppPortsListSchema, 'domainAppNetworkPortsList')
    .list()
    .path('/app/v1/runtime/network/ports')
    .input((b) => b.query(z.object({})))
    .output(runtimeAppPortsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppNetworkPortAllocateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/network/ports',
})
    .input((b) => b.body(runtimeAppPortAllocateInputSchema))
    .output(runtimeAppPortPublicationSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppNetworkPortExposeContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/network/ports/{publicationId}/expose',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeAppPortPublicationParamsSchema)
            .body(runtimeAppPortExposeInputSchema)
    )
    .output(runtimeAppPortPublicationSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppNetworkPortReleaseContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/network/ports/{publicationId}/release',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeAppPortPublicationParamsSchema))
    .output(runtimeAppPortPublicationSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
