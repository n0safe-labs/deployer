import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { route } from '@deployer/orpc-utils/builder'

/**
 * Peer procedures runtime calls on project/fleet.
 *
 * Declared locally because runtime imports only its own contract package; the
 * wire paths and schemas mirror the owning contracts
 * (`packages/contracts/project/modules/service/internal.ts`,
 * `packages/contracts/fleet/modules/providers/internal.ts`).
 */

const ingressResolvedServiceUrlSchema = z.object({
    mappingId: z.uuid(),
    host: z.string(),
    domain: z.string(),
    subdomain: z.string().nullable(),
    basePath: z.string().nullable(),
    fullUrl: z.string(),
    isPrimary: z.boolean(),
    sslEnabled: z.boolean(),
    sslProvider: z.enum(['letsencrypt', 'custom', 'none']),
})

export const projectPeerWritesContract = oc.router({
    promotePreviewMapping: route({
        method: 'POST',
        path: '/internal/project/previews/promote-mapping',
    })
        .input((b) =>
            b.body(
                z.object({
                    serviceId: z.uuid(),
                    previewName: z.string(),
                })
            )
        )
        .output(
            z.object({
                promoted: z.boolean(),
                host: z.string().nullable(),
                reason: z.string().optional(),
                mappingId: z.uuid().optional(),
            })
        )
        .build(),
})

export const fleetPeerWritesContract = oc.router({
    previewReattachDeployments: route({
        method: 'POST',
        path: '/internal/fleet/previews/reattach-deployments',
    })
        .input((b) =>
            b.body(
                z.object({
                    fromDeploymentId: z.uuid(),
                    toDeploymentId: z.uuid(),
                })
            )
        )
        .output(
            z.object({
                updated: z.number().int().min(0),
            })
        )
        .build(),
    previewTouchAccess: route({
        method: 'POST',
        path: '/internal/fleet/previews/touch-access',
    })
        .input((b) =>
            b.body(
                z
                    .object({
                        previewId: z.uuid().optional(),
                        host: z.string().min(1).optional(),
                    })
                    .refine(
                        (value) =>
                            (value.previewId !== undefined) !==
                            (value.host !== undefined),
                        { message: 'Provide exactly one of previewId or host' }
                    )
            )
        )
        .output(
            z.object({
                touched: z.boolean(),
                previewId: z.uuid().nullable(),
            })
        )
        .build(),
    ingressSyncServiceRoutes: route({
        method: 'POST',
        path: '/internal/fleet/ingress/sync-service-routes',
    })
        .input((b) =>
            b.body(
                z.object({
                    serviceId: z.uuid(),
                    options: z
                        .object({
                            port: z.number().int().optional(),
                            healthCheckPath: z.string().nullable().optional(),
                        })
                        .optional(),
                })
            )
        )
        .output(
            z.object({
                success: z.boolean(),
                reason: z.string().optional(),
                urls: z.array(ingressResolvedServiceUrlSchema),
                primaryUrl: z.string().nullable(),
                configId: z.uuid().optional(),
            })
        )
        .build(),
    ingressProvisionTlsCertificate: route({
        method: 'POST',
        path: '/internal/fleet/ingress/provision-tls-certificate',
    })
        .input((b) => b.body(z.object({ serviceId: z.uuid() })))
        .output(
            z.object({
                provisioned: z.boolean(),
                host: z.string().nullable(),
                reason: z.string().optional(),
            })
        )
        .build(),
    ingressCreateServiceConfiguration: route({
        method: 'POST',
        path: '/internal/fleet/ingress/create-service-configuration',
    })
        .input((b) =>
            b.body(
                z.object({
                    serviceId: z.uuid(),
                    domain: z.string(),
                    subdomain: z.string(),
                    port: z.number().int(),
                    sslEnabled: z.boolean(),
                    pathPrefix: z.string(),
                    isActive: z.boolean().optional(),
                })
            )
        )
        .output(z.object({ created: z.boolean() }))
        .build(),
    ingressSyncServiceConfiguration: route({
        method: 'POST',
        path: '/internal/fleet/ingress/sync-service-configuration',
    })
        .input((b) => b.body(z.object({ serviceId: z.uuid() })))
        .output(
            z.object({
                success: z.boolean(),
                configId: z.uuid().optional(),
                configName: z.string().optional(),
                action: z.string().optional(),
                message: z.string(),
            })
        )
        .build(),
    ingressHealthStatus: route({
        method: 'POST',
        path: '/internal/fleet/ingress/health-status',
    })
        .input((b) => b.body(z.object({})))
        .output(
            z.object({
                rows: z.array(
                    z.object({
                        configId: z.uuid(),
                        serviceId: z.uuid(),
                        domain: z.string(),
                        totalTargets: z.number().int(),
                        healthyTargets: z.number().int(),
                        unhealthyTargets: z.number().int(),
                        unknownTargets: z.number().int(),
                    })
                ),
            })
        )
        .build(),
    ingressDeleteServiceConfigs: route({
        method: 'POST',
        path: '/internal/fleet/ingress/delete-service-configs',
    })
        .input((b) => b.body(z.object({ serviceId: z.uuid() })))
        .output(z.object({ removed: z.array(z.string()) }))
        .build(),
})
