import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Peer-only read surface over fleet-owned tables.
 *
 * Fleet owns these tables; other tiers read them through this system-actor
 * contract instead of reaching into fleet's database. Every result is a
 * bounded, field-filtered projection: credential fields appear only where a
 * runtime consumer needs them.
 */

const MAX_READ_ROWS = 500

const emptyInputSchema = z.object({})

export const fleetInternalReadsDeploymentRuleSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    priority: z.number().int(),
    isActive: z.boolean(),
    event: z.enum([
        'push',
        'pull_request',
        'tag',
        'release',
        'schedule',
        'manual',
    ]),
    branchPattern: z.string().nullable(),
    tagPattern: z.string().nullable(),
    releasePattern: z.string().nullable(),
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
    schedule: z
        .object({
            kind: z.literal('deploy'),
            cron: z.string(),
            timezone: z.string(),
            catchUp: z.enum(['skip', 'runOnce']),
        })
        .nullable(),
    triggerState: z
        .object({
            lastMatchedAt: z.string().nullable(),
            lastMatchedRef: z.string().nullable(),
            lastDeploymentId: z.string().nullable(),
            lastOutcome: z.enum(['deployed', 'skipped', 'failed']).nullable(),
        })
        .nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type FleetInternalReadsDeploymentRule = z.infer<
    typeof fleetInternalReadsDeploymentRuleSchema
>

export const fleetInternalReadsDeploymentRulesByProjectInputSchema = z.object({
    projectId: z.uuid(),
})

export const fleetInternalReadsDeploymentRulesByIdsInputSchema = z.object({
    ids: z.array(z.uuid()).max(MAX_READ_ROWS),
})

export const fleetInternalReadsDeploymentRulesOutputSchema = z.object({
    rules: z.array(fleetInternalReadsDeploymentRuleSchema).max(MAX_READ_ROWS),
})

export const fleetInternalReadsLanePublicationSchema = z.object({
    id: z.uuid(),
    envKind: z.string(),
    lane: z.string(),
    hash: z.string(),
    document: z.record(z.string(), z.unknown()),
    publishedAt: z.coerce.date(),
    active: z.boolean().optional(),
})

export const fleetInternalReadsActiveLanePublicationsOutputSchema = z.object({
    publications: z
        .array(fleetInternalReadsLanePublicationSchema)
        .max(MAX_READ_ROWS),
})

export const fleetInternalReadsNodePublicAddressOutputSchema = z.object({
    publicAddress: z.string().nullable(),
})

export const fleetInternalReadsPreviewMetadataSchema = z.object({
    pullRequestUrl: z.string().optional(),
    branchName: z.string().optional(),
    lastAccessedAt: z.string().optional(),
    accessCount: z.number().optional(),
    provisioningStatus: z.enum(['provisioning', 'ready', 'failed']).optional(),
    provisioningError: z.string().optional(),
})

export const fleetInternalReadsActivePreviewSchema = z.object({
    id: z.uuid(),
    deploymentId: z.uuid(),
    fullDomain: z.string(),
    subdomain: z.string(),
    isActive: z.boolean(),
    createdAt: z.coerce.date(),
    metadata: fleetInternalReadsPreviewMetadataSchema.nullable().optional(),
})

export const fleetInternalReadsActivePreviewsOutputSchema = z.object({
    previews: z.array(fleetInternalReadsActivePreviewSchema).max(MAX_READ_ROWS),
})

export const fleetInternalReadsPreviewsByDeploymentIdsInputSchema = z.object({
    deploymentIds: z.array(z.uuid()).max(MAX_READ_ROWS),
})

export const fleetInternalReadsServicePreviewSchema = z.object({
    id: z.uuid(),
    deploymentId: z.uuid(),
    fullDomain: z.string(),
    subdomain: z.string(),
    isActive: z.boolean(),
    sslEnabled: z.boolean(),
    webhookTriggered: z.boolean(),
    expiresAt: z.coerce.date().nullable(),
    metadata: fleetInternalReadsPreviewMetadataSchema.nullable().optional(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export const fleetInternalReadsPreviewsByDeploymentIdsOutputSchema = z.object({
    previews: z
        .array(fleetInternalReadsServicePreviewSchema)
        .max(MAX_READ_ROWS),
})

export const fleetInternalReadsResourceOwnershipInputSchema = z.object({
    resourceKind: z.string().min(1),
    resourceKeys: z.array(z.string().min(1)).max(MAX_READ_ROWS),
})

export const fleetInternalReadsResourceOwnershipRowSchema = z.object({
    resourceKey: z.string(),
    ownerNodeId: z.string(),
    resourceKind: z.string(),
})

export const fleetInternalReadsResourceOwnershipOutputSchema = z.object({
    rows: z
        .array(fleetInternalReadsResourceOwnershipRowSchema)
        .max(MAX_READ_ROWS),
})

export const fleetInternalReadsRegistryCredentialsInputSchema = z.object({
    host: z.string().min(1).max(500).optional(),
    activeOnly: z.boolean().optional(),
})

export const fleetInternalReadsRegistryCredentialSchema = z.object({
    id: z.uuid(),
    host: z.string(),
    username: z.string(),
    password: z.string(),
    isActive: z.boolean(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export const fleetInternalReadsRegistryCredentialsOutputSchema = z.object({
    rows: z
        .array(fleetInternalReadsRegistryCredentialSchema)
        .max(MAX_READ_ROWS),
})

export const fleetInternalReadsGithubAppsInputSchema = z.object({
    activeOnly: z.boolean().optional(),
    providerAppId: z.string().min(1).max(500).optional(),
})

export const fleetInternalReadsGithubAppSchema = z.object({
    id: z.uuid(),
    providerAppId: z.string(),
    appId: z.string(),
    privateKey: z.string(),
    clientId: z.string(),
    clientSecret: z.string(),
    webhookSecret: z.string(),
    installationId: z.string().nullable(),
    isActive: z.boolean(),
})

export const fleetInternalReadsGithubAppsOutputSchema = z.object({
    apps: z.array(fleetInternalReadsGithubAppSchema).max(MAX_READ_ROWS),
})

export const fleetInternalReadsIngressDynamicConfigOutputSchema = z.object({
    config: z.record(z.string(), z.unknown()),
})

export const fleetInternalReadsProviderAppsInputSchema = z.object({
    activeOnly: z.boolean().optional(),
})

export const fleetInternalReadsGitlabAppSchema = z.object({
    id: z.uuid(),
    url: z.string(),
    accessToken: z.string(),
    isActive: z.boolean(),
})

export const fleetInternalReadsGitlabAppsOutputSchema = z.object({
    apps: z.array(fleetInternalReadsGitlabAppSchema).max(MAX_READ_ROWS),
})

export const fleetInternalReadsGiteaAppSchema = z.object({
    id: z.uuid(),
    url: z.string(),
    username: z.string().nullable(),
    accessToken: z.string(),
    isActive: z.boolean(),
})

export const fleetInternalReadsGiteaAppsOutputSchema = z.object({
    apps: z.array(fleetInternalReadsGiteaAppSchema).max(MAX_READ_ROWS),
})

export const fleetInternalReadsBitbucketAppSchema = z.object({
    id: z.uuid(),
    workspace: z.string(),
    username: z.string().nullable(),
    authType: z.enum(['app_password', 'access_token']),
    accessToken: z.string(),
    isActive: z.boolean(),
})

export const fleetInternalReadsBitbucketAppsOutputSchema = z.object({
    apps: z.array(fleetInternalReadsBitbucketAppSchema).max(MAX_READ_ROWS),
})

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

const rulesByProjectOps = standard.zod(
    fleetInternalReadsDeploymentRulesOutputSchema,
    'fleetInternalReadsDeploymentRulesByProject'
)
const rulesByIdsOps = standard.zod(
    fleetInternalReadsDeploymentRulesOutputSchema,
    'fleetInternalReadsDeploymentRulesByIds'
)
const activeLanePublicationsOps = standard.zod(
    fleetInternalReadsActiveLanePublicationsOutputSchema,
    'fleetInternalReadsActiveLanePublications'
)
const nodePublicAddressOps = standard.zod(
    fleetInternalReadsNodePublicAddressOutputSchema,
    'fleetInternalReadsNodePublicAddress'
)
const activePreviewsOps = standard.zod(
    fleetInternalReadsActivePreviewsOutputSchema,
    'fleetInternalReadsActivePreviews'
)
const previewsByDeploymentIdsOps = standard.zod(
    fleetInternalReadsPreviewsByDeploymentIdsOutputSchema,
    'fleetInternalReadsPreviewsByDeploymentIds'
)
const resourceOwnershipOps = standard.zod(
    fleetInternalReadsResourceOwnershipOutputSchema,
    'fleetInternalReadsResourceOwnership'
)
const registryCredentialsOps = standard.zod(
    fleetInternalReadsRegistryCredentialsOutputSchema,
    'fleetInternalReadsRegistryCredentials'
)
const githubAppsOps = standard.zod(
    fleetInternalReadsGithubAppsOutputSchema,
    'fleetInternalReadsGithubApps'
)
const gitlabAppsOps = standard.zod(
    fleetInternalReadsGitlabAppsOutputSchema,
    'fleetInternalReadsGitlabApps'
)
const giteaAppsOps = standard.zod(
    fleetInternalReadsGiteaAppsOutputSchema,
    'fleetInternalReadsGiteaApps'
)
const bitbucketAppsOps = standard.zod(
    fleetInternalReadsBitbucketAppsOutputSchema,
    'fleetInternalReadsBitbucketApps'
)
const ingressDynamicConfigOps = standard.zod(
    fleetInternalReadsIngressDynamicConfigOutputSchema,
    'fleetInternalReadsIngressDynamicConfig'
)

export const fleetInternalReadsContract = oc
    .meta(
        openapi({
            tags: ['Fleet internal reads'],
            prefix: '/internal/fleet/reads',
        })
    )
    .router({
        deploymentRulesByProject: rulesByProjectOps
            .create()
            .path('/deployment-rules/by-project')
            .input((b) =>
                b.body(
                    fleetInternalReadsDeploymentRulesByProjectInputSchema
                )
            )
            .output(fleetInternalReadsDeploymentRulesOutputSchema)
            .errors(errors)
            .build(),
        deploymentRulesByIds: rulesByIdsOps
            .create()
            .path('/deployment-rules/by-ids')
            .input((b) =>
                b.body(fleetInternalReadsDeploymentRulesByIdsInputSchema)
            )
            .output(fleetInternalReadsDeploymentRulesOutputSchema)
            .errors(errors)
            .build(),
        activeLanePublications: activeLanePublicationsOps
            .create()
            .path('/lane-publications/active')
            .input((b) => b.body(emptyInputSchema))
            .output(fleetInternalReadsActiveLanePublicationsOutputSchema)
            .errors(errors)
            .build(),
        nodePublicAddress: nodePublicAddressOps
            .create()
            .path('/node-public-address')
            .input((b) => b.body(emptyInputSchema))
            .output(fleetInternalReadsNodePublicAddressOutputSchema)
            .errors(errors)
            .build(),
        activePreviews: activePreviewsOps
            .create()
            .path('/previews/active')
            .input((b) => b.body(emptyInputSchema))
            .output(fleetInternalReadsActivePreviewsOutputSchema)
            .errors(errors)
            .build(),
        previewsByDeploymentIds: previewsByDeploymentIdsOps
            .create()
            .path('/previews/by-deployment-ids')
            .input((b) =>
                b.body(
                    fleetInternalReadsPreviewsByDeploymentIdsInputSchema
                )
            )
            .output(fleetInternalReadsPreviewsByDeploymentIdsOutputSchema)
            .errors(errors)
            .build(),
        resourceOwnership: resourceOwnershipOps
            .create()
            .path('/resource-ownership')
            .input((b) =>
                b.body(fleetInternalReadsResourceOwnershipInputSchema)
            )
            .output(fleetInternalReadsResourceOwnershipOutputSchema)
            .errors(errors)
            .build(),
        registryCredentials: registryCredentialsOps
            .create()
            .path('/registry-credentials')
            .input((b) =>
                b.body(fleetInternalReadsRegistryCredentialsInputSchema)
            )
            .output(fleetInternalReadsRegistryCredentialsOutputSchema)
            .errors(errors)
            .build(),
        githubApps: githubAppsOps
            .create()
            .path('/github-apps')
            .input((b) => b.body(fleetInternalReadsGithubAppsInputSchema))
            .output(fleetInternalReadsGithubAppsOutputSchema)
            .errors(errors)
            .build(),
        gitlabApps: gitlabAppsOps
            .create()
            .path('/gitlab-apps')
            .input((b) => b.body(fleetInternalReadsProviderAppsInputSchema))
            .output(fleetInternalReadsGitlabAppsOutputSchema)
            .errors(errors)
            .build(),
        giteaApps: giteaAppsOps
            .create()
            .path('/gitea-apps')
            .input((b) => b.body(fleetInternalReadsProviderAppsInputSchema))
            .output(fleetInternalReadsGiteaAppsOutputSchema)
            .errors(errors)
            .build(),
        bitbucketApps: bitbucketAppsOps
            .create()
            .path('/bitbucket-apps')
            .input((b) => b.body(fleetInternalReadsProviderAppsInputSchema))
            .output(fleetInternalReadsBitbucketAppsOutputSchema)
            .errors(errors)
            .build(),
        ingressDynamicConfig: ingressDynamicConfigOps
            .create()
            .path('/ingress/dynamic-config')
            .input((b) => b.body(emptyInputSchema))
            .output(fleetInternalReadsIngressDynamicConfigOutputSchema)
            .errors(errors)
            .build(),
    })

export type FleetInternalReadsContract = typeof fleetInternalReadsContract
