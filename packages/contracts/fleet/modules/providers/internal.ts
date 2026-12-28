import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { fleetInternalReadsDeploymentRuleSchema } from '../internal-reads/internal'

/**
 * Peer-only deployment-rule import and internal writes.
 *
 * Fleet owns `github_deployment_rules`, `preview_environments`, `registries`
 * and the Traefik routing tables. Peer tiers write/read them through this
 * system-actor contract scoped to audience `fleet` instead of reaching into
 * fleet's database or project-owned tables directly.
 */
export const fleetDeploymentRuleImportSchema = z.object({
    name: z.string().min(1).max(200),
    description: z.string().max(2000).nullable(),
    priority: z.number().int().min(0),
    isActive: z.boolean(),
    event: z.enum([
        'push',
        'pull_request',
        'tag',
        'release',
        'schedule',
        'manual',
    ]),
    branchPattern: z.string().min(1).nullable(),
    tagPattern: z.string().min(1).nullable(),
    pathConditions: z
        .object({
            include: z.array(z.string()).optional(),
            exclude: z.array(z.string()).optional(),
            requireAll: z.boolean().optional(),
        })
        .nullable(),
    customCondition: z.string().nullable(),
    action: z.enum(['deploy', 'preview', 'skip']),
    deploymentStrategy: z
        .enum(['standard', 'blue-green', 'canary', 'rolling', 'custom'])
        .nullable(),
    customStrategyScript: z.string().nullable(),
    bypassCache: z.boolean(),
})

export const fleetDeploymentRuleImportInputSchema = z.object({
    projectId: z.uuid(),
    rules: z.array(fleetDeploymentRuleImportSchema).min(1).max(200),
})

export const fleetDeploymentRuleImportOutputSchema = z.object({
    imported: z.number().int().min(0),
})

// ── Deployment rule writes ─────────────────────────────────────────────────

export const fleetInternalDeploymentRuleScheduleSchema = z.object({
    kind: z.literal('deploy'),
    cron: z.string().min(1),
    timezone: z.string().min(1),
    catchUp: z.enum(['skip', 'runOnce']),
})

export const fleetInternalDeploymentRulePathConditionsSchema = z.object({
    include: z.array(z.string()).optional(),
    exclude: z.array(z.string()).optional(),
    requireAll: z.boolean().optional(),
})

export const fleetInternalDeploymentRuleWriteSchema = z.object({
    name: z.string().min(1).max(200),
    description: z.string().max(2000).nullable(),
    priority: z.number().int().min(0).optional(),
    isActive: z.boolean().optional(),
    event: z.enum([
        'push',
        'pull_request',
        'tag',
        'release',
        'schedule',
        'manual',
    ]),
    branchPattern: z.string().min(1).nullable(),
    tagPattern: z.string().min(1).nullable(),
    releasePattern: z.string().min(1).nullable(),
    schedule: fleetInternalDeploymentRuleScheduleSchema.nullable(),
    pathConditions:
        fleetInternalDeploymentRulePathConditionsSchema.nullable(),
    customCondition: z.string().nullable(),
    action: z.enum(['deploy', 'preview', 'skip']),
    deploymentStrategy: z
        .enum(['standard', 'blue-green', 'canary', 'rolling', 'custom'])
        .nullable(),
    customStrategyScript: z.string().nullable(),
    bypassCache: z.boolean().optional(),
})

export const fleetInternalCreateDeploymentRuleInputSchema =
    fleetInternalDeploymentRuleWriteSchema.extend({
        projectId: z.uuid(),
    })

export const fleetInternalCreateDeploymentRuleOutputSchema = z.object({
    rule: fleetInternalReadsDeploymentRuleSchema,
})

export const fleetInternalUpdateDeploymentRuleInputSchema = z.object({
    projectId: z.uuid(),
    ruleId: z.uuid(),
    patch: fleetInternalDeploymentRuleWriteSchema.partial(),
})

export const fleetInternalUpdateDeploymentRuleOutputSchema = z.object({
    rule: fleetInternalReadsDeploymentRuleSchema.nullable(),
})

export const fleetInternalDeleteDeploymentRuleInputSchema = z.object({
    projectId: z.uuid(),
    ruleId: z.uuid(),
})

export const fleetInternalDeleteDeploymentRuleOutputSchema = z.object({
    deleted: z.boolean(),
})

// ── Preview writes ─────────────────────────────────────────────────────────

export const fleetInternalPreviewReattachDeploymentsInputSchema = z.object({
    fromDeploymentId: z.uuid(),
    toDeploymentId: z.uuid(),
})

export const fleetInternalPreviewReattachDeploymentsOutputSchema = z.object({
    updated: z.number().int().min(0),
})

export const fleetInternalPreviewTouchAccessInputSchema = z
    .object({
        previewId: z.uuid().optional(),
        host: z.string().min(1).optional(),
    })
    .refine(
        (value) =>
            (value.previewId !== undefined) !== (value.host !== undefined),
        { message: 'Provide exactly one of previewId or host' }
    )

export const fleetInternalPreviewTouchAccessOutputSchema = z.object({
    touched: z.boolean(),
    previewId: z.uuid().nullable(),
})

export const fleetInternalPreviewDeactivateByFullDomainInputSchema = z.object(
    {
        fullDomain: z.string().min(1),
    }
)

export const fleetInternalPreviewDeactivateByFullDomainOutputSchema = z.object(
    {
        updated: z.number().int().min(0),
    }
)

// ── Registry credential writes ─────────────────────────────────────────────

export const fleetInternalRegistryCredentialSchema = z.object({
    id: z.uuid(),
    host: z.string(),
    username: z.string(),
    password: z.string(),
    isActive: z.boolean(),
})

export const fleetInternalCreateRegistryCredentialInputSchema = z.object({
    name: z.string().min(1),
    host: z.string().min(1),
    username: z.string().min(1),
    password: z.string().min(1),
    isActive: z.boolean(),
})

export const fleetInternalCreateRegistryCredentialOutputSchema = z.object({
    credential: fleetInternalRegistryCredentialSchema,
})

export const fleetInternalUpdateRegistryCredentialInputSchema = z.object({
    id: z.uuid(),
    patch: z.object({
        username: z.string().min(1).optional(),
        password: z.string().min(1).optional(),
        isActive: z.boolean().optional(),
    }),
})

export const fleetInternalUpdateRegistryCredentialOutputSchema = z.object({
    credential: fleetInternalRegistryCredentialSchema.nullable(),
})

// ── Ingress route sync ─────────────────────────────────────────────────────

export const fleetInternalIngressResolvedServiceUrlSchema = z.object({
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

export const fleetInternalIngressSyncServiceRoutesInputSchema = z.object({
    serviceId: z.uuid(),
    options: z
        .object({
            port: z.number().int().optional(),
            healthCheckPath: z.string().nullable().optional(),
        })
        .optional(),
})

export const fleetInternalIngressSyncServiceRoutesOutputSchema = z.object({
    success: z.boolean(),
    reason: z.string().optional(),
    urls: z.array(fleetInternalIngressResolvedServiceUrlSchema),
    primaryUrl: z.string().nullable(),
    configId: z.uuid().optional(),
})

export const fleetInternalIngressProvisionTlsCertificateInputSchema = z.object(
    {
        serviceId: z.uuid(),
    }
)

export const fleetInternalIngressProvisionTlsCertificateOutputSchema =
    z.object({
        provisioned: z.boolean(),
        host: z.string().nullable(),
        reason: z.string().optional(),
    })

export const fleetInternalIngressCreateServiceConfigurationInputSchema =
    z.object({
        serviceId: z.uuid(),
        domain: z.string(),
        subdomain: z.string(),
        port: z.number().int(),
        sslEnabled: z.boolean(),
        pathPrefix: z.string(),
        isActive: z.boolean().optional(),
    })

export const fleetInternalIngressCreateServiceConfigurationOutputSchema =
    z.object({
        created: z.boolean(),
    })

export const fleetInternalIngressSyncServiceConfigurationInputSchema = z.object(
    {
        serviceId: z.uuid(),
    }
)

export const fleetInternalIngressSyncServiceConfigurationOutputSchema =
    z.object({
        success: z.boolean(),
        configId: z.uuid().optional(),
        configName: z.string().optional(),
        action: z.string().optional(),
        message: z.string(),
    })

export const fleetInternalIngressHealthStatusRowSchema = z.object({
    configId: z.uuid(),
    serviceId: z.uuid(),
    domain: z.string(),
    totalTargets: z.number().int(),
    healthyTargets: z.number().int(),
    unhealthyTargets: z.number().int(),
    unknownTargets: z.number().int(),
})

export const fleetInternalIngressHealthStatusOutputSchema = z.object({
    rows: z.array(fleetInternalIngressHealthStatusRowSchema),
})

export const fleetInternalIngressDeleteServiceConfigsInputSchema = z.object({
    serviceId: z.uuid(),
})

export const fleetInternalIngressDeleteServiceConfigsOutputSchema = z.object({
    removed: z.array(z.string()),
})

const importDeploymentRulesOps = standard.zod(
    fleetDeploymentRuleImportOutputSchema,
    'fleetDeploymentRuleImport'
)

const createDeploymentRuleOps = standard.zod(
    fleetInternalCreateDeploymentRuleOutputSchema,
    'fleetInternalCreateDeploymentRule'
)
const updateDeploymentRuleOps = standard.zod(
    fleetInternalUpdateDeploymentRuleOutputSchema,
    'fleetInternalUpdateDeploymentRule'
)
const deleteDeploymentRuleOps = standard.zod(
    fleetInternalDeleteDeploymentRuleOutputSchema,
    'fleetInternalDeleteDeploymentRule'
)
const previewReattachDeploymentsOps = standard.zod(
    fleetInternalPreviewReattachDeploymentsOutputSchema,
    'fleetInternalPreviewReattachDeployments'
)
const previewTouchAccessOps = standard.zod(
    fleetInternalPreviewTouchAccessOutputSchema,
    'fleetInternalPreviewTouchAccess'
)
const previewDeactivateByFullDomainOps = standard.zod(
    fleetInternalPreviewDeactivateByFullDomainOutputSchema,
    'fleetInternalPreviewDeactivateByFullDomain'
)
const createRegistryCredentialOps = standard.zod(
    fleetInternalCreateRegistryCredentialOutputSchema,
    'fleetInternalCreateRegistryCredential'
)
const updateRegistryCredentialOps = standard.zod(
    fleetInternalUpdateRegistryCredentialOutputSchema,
    'fleetInternalUpdateRegistryCredential'
)
const ingressSyncServiceRoutesOps = standard.zod(
    fleetInternalIngressSyncServiceRoutesOutputSchema,
    'fleetInternalIngressSyncServiceRoutes'
)
const ingressProvisionTlsCertificateOps = standard.zod(
    fleetInternalIngressProvisionTlsCertificateOutputSchema,
    'fleetInternalIngressProvisionTlsCertificate'
)
const ingressCreateServiceConfigurationOps = standard.zod(
    fleetInternalIngressCreateServiceConfigurationOutputSchema,
    'fleetInternalIngressCreateServiceConfiguration'
)
const ingressSyncServiceConfigurationOps = standard.zod(
    fleetInternalIngressSyncServiceConfigurationOutputSchema,
    'fleetInternalIngressSyncServiceConfiguration'
)
const ingressHealthStatusOps = standard.zod(
    fleetInternalIngressHealthStatusOutputSchema,
    'fleetInternalIngressHealthStatus'
)
const ingressDeleteServiceConfigsOps = standard.zod(
    fleetInternalIngressDeleteServiceConfigsOutputSchema,
    'fleetInternalIngressDeleteServiceConfigs'
)

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const fleetInternalContract = oc
    .meta(openapi({ tags: ['Fleet (internal)'], prefix: '/internal/fleet' }))
    .router({
        importDeploymentRules: importDeploymentRulesOps
            .create()
            .path('/deployment-rules/import')
            .input((b) => b.body(fleetDeploymentRuleImportInputSchema))
            .output(fleetDeploymentRuleImportOutputSchema)
            .errors(errors)
            .build(),
        createDeploymentRule: createDeploymentRuleOps
            .create()
            .path('/deployment-rules')
            .input((b) =>
                b.body(fleetInternalCreateDeploymentRuleInputSchema)
            )
            .output(fleetInternalCreateDeploymentRuleOutputSchema)
            .errors(errors)
            .build(),
        updateDeploymentRule: updateDeploymentRuleOps
            .create()
            .path('/deployment-rules/update')
            .input((b) =>
                b.body(fleetInternalUpdateDeploymentRuleInputSchema)
            )
            .output(fleetInternalUpdateDeploymentRuleOutputSchema)
            .errors(errors)
            .build(),
        deleteDeploymentRule: deleteDeploymentRuleOps
            .create()
            .path('/deployment-rules/delete')
            .input((b) =>
                b.body(fleetInternalDeleteDeploymentRuleInputSchema)
            )
            .output(fleetInternalDeleteDeploymentRuleOutputSchema)
            .errors(errors)
            .build(),
        previewReattachDeployments: previewReattachDeploymentsOps
            .create()
            .path('/previews/reattach-deployments')
            .input((b) =>
                b.body(fleetInternalPreviewReattachDeploymentsInputSchema)
            )
            .output(fleetInternalPreviewReattachDeploymentsOutputSchema)
            .errors(errors)
            .build(),
        previewTouchAccess: previewTouchAccessOps
            .create()
            .path('/previews/touch-access')
            .input((b) => b.body(fleetInternalPreviewTouchAccessInputSchema))
            .output(fleetInternalPreviewTouchAccessOutputSchema)
            .errors(errors)
            .build(),
        previewDeactivateByFullDomain: previewDeactivateByFullDomainOps
            .create()
            .path('/previews/deactivate-by-full-domain')
            .input((b) =>
                b.body(
                    fleetInternalPreviewDeactivateByFullDomainInputSchema
                )
            )
            .output(fleetInternalPreviewDeactivateByFullDomainOutputSchema)
            .errors(errors)
            .build(),
        createRegistryCredential: createRegistryCredentialOps
            .create()
            .path('/registry-credentials')
            .input((b) =>
                b.body(fleetInternalCreateRegistryCredentialInputSchema)
            )
            .output(fleetInternalCreateRegistryCredentialOutputSchema)
            .errors(errors)
            .build(),
        updateRegistryCredential: updateRegistryCredentialOps
            .create()
            .path('/registry-credentials/update')
            .input((b) =>
                b.body(fleetInternalUpdateRegistryCredentialInputSchema)
            )
            .output(fleetInternalUpdateRegistryCredentialOutputSchema)
            .errors(errors)
            .build(),
        ingressSyncServiceRoutes: ingressSyncServiceRoutesOps
            .create()
            .path('/ingress/sync-service-routes')
            .input((b) =>
                b.body(fleetInternalIngressSyncServiceRoutesInputSchema)
            )
            .output(fleetInternalIngressSyncServiceRoutesOutputSchema)
            .errors(errors)
            .build(),
        ingressProvisionTlsCertificate: ingressProvisionTlsCertificateOps
            .create()
            .path('/ingress/provision-tls-certificate')
            .input((b) =>
                b.body(
                    fleetInternalIngressProvisionTlsCertificateInputSchema
                )
            )
            .output(fleetInternalIngressProvisionTlsCertificateOutputSchema)
            .errors(errors)
            .build(),
        ingressCreateServiceConfiguration: ingressCreateServiceConfigurationOps
            .create()
            .path('/ingress/create-service-configuration')
            .input((b) =>
                b.body(
                    fleetInternalIngressCreateServiceConfigurationInputSchema
                )
            )
            .output(
                fleetInternalIngressCreateServiceConfigurationOutputSchema
            )
            .errors(errors)
            .build(),
        ingressSyncServiceConfiguration: ingressSyncServiceConfigurationOps
            .create()
            .path('/ingress/sync-service-configuration')
            .input((b) =>
                b.body(
                    fleetInternalIngressSyncServiceConfigurationInputSchema
                )
            )
            .output(
                fleetInternalIngressSyncServiceConfigurationOutputSchema
            )
            .errors(errors)
            .build(),
        ingressHealthStatus: ingressHealthStatusOps
            .create()
            .path('/ingress/health-status')
            .input((b) => b.body(z.object({})))
            .output(fleetInternalIngressHealthStatusOutputSchema)
            .errors(errors)
            .build(),
        ingressDeleteServiceConfigs: ingressDeleteServiceConfigsOps
            .create()
            .path('/ingress/delete-service-configs')
            .input((b) =>
                b.body(fleetInternalIngressDeleteServiceConfigsInputSchema)
            )
            .output(fleetInternalIngressDeleteServiceConfigsOutputSchema)
            .errors(errors)
            .build(),
    })

export type FleetInternalContract = typeof fleetInternalContract
