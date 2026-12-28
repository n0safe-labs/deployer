import { and, desc, eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { bitbucketApps } from '@deployer/schema/global/fleet/bitbucket-provider'
import { resourceOwnershipIndex } from '@deployer/schema/global/fleet/cluster'
import { previewEnvironments } from '@deployer/schema/global/fleet/deployment'
import { giteaApps } from '@deployer/schema/global/fleet/gitea-provider'
import {
    githubApps,
    githubDeploymentRules,
} from '@deployer/schema/global/fleet/github-provider'
import { gitlabApps } from '@deployer/schema/global/fleet/gitlab-provider'
import { nodeNetworkConfig } from '@deployer/schema/global/fleet/node-network-config'
import { registries } from '@deployer/schema/global/fleet/registries'
import { ingressLanePublications } from '@deployer/schema/global/traefik/published-ingress'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

const MAX_READ_ROWS = 500

/** Every deployment-rule column the project CRUD/export path consumes. */
const deploymentRuleSelection = {
    id: githubDeploymentRules.id,
    projectId: githubDeploymentRules.projectId,
    name: githubDeploymentRules.name,
    description: githubDeploymentRules.description,
    priority: githubDeploymentRules.priority,
    isActive: githubDeploymentRules.isActive,
    event: githubDeploymentRules.event,
    branchPattern: githubDeploymentRules.branchPattern,
    tagPattern: githubDeploymentRules.tagPattern,
    releasePattern: githubDeploymentRules.releasePattern,
    schedule: githubDeploymentRules.schedule,
    triggerState: githubDeploymentRules.triggerState,
    pathConditions: githubDeploymentRules.pathConditions,
    customCondition: githubDeploymentRules.customCondition,
    action: githubDeploymentRules.action,
    deploymentStrategy: githubDeploymentRules.deploymentStrategy,
    customStrategyScript: githubDeploymentRules.customStrategyScript,
    bypassCache: githubDeploymentRules.bypassCache,
    createdAt: githubDeploymentRules.createdAt,
    updatedAt: githubDeploymentRules.updatedAt,
}

export class InternalReadsRepositoryImpl {
    deploymentRulesByProject(projectId: string) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select(deploymentRuleSelection)
                    .from(githubDeploymentRules)
                    .where(eq(githubDeploymentRules.projectId, projectId))
                    .orderBy(desc(githubDeploymentRules.priority))
                    .limit(MAX_READ_ROWS)
            )
        })
    }

    deploymentRulesByIds(ids: readonly string[]) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            if (ids.length === 0) return []
            return yield* storage(database, (db) =>
                db
                    .select(deploymentRuleSelection)
                    .from(githubDeploymentRules)
                    .where(inArray(githubDeploymentRules.id, [...ids]))
                    .orderBy(desc(githubDeploymentRules.priority))
                    .limit(MAX_READ_ROWS)
            )
        })
    }

    activeLanePublications() {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select({
                        id: ingressLanePublications.id,
                        envKind: ingressLanePublications.envKind,
                        lane: ingressLanePublications.lane,
                        hash: ingressLanePublications.hash,
                        document: ingressLanePublications.document,
                        publishedAt: ingressLanePublications.publishedAt,
                        active: ingressLanePublications.active,
                    })
                    .from(ingressLanePublications)
                    .where(eq(ingressLanePublications.active, true))
                    .orderBy(desc(ingressLanePublications.publishedAt))
                    .limit(MAX_READ_ROWS)
            )
        })
    }

    nodePublicAddress() {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            publicAddress: nodeNetworkConfig.publicAddress,
                        })
                        .from(nodeNetworkConfig)
                        .limit(1)
                    return rows[0]?.publicAddress ?? null
                })
            )
        })
    }

    activePreviews() {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select({
                        id: previewEnvironments.id,
                        deploymentId: previewEnvironments.deploymentId,
                        fullDomain: previewEnvironments.fullDomain,
                        subdomain: previewEnvironments.subdomain,
                        isActive: previewEnvironments.isActive,
                        createdAt: previewEnvironments.createdAt,
                        metadata: previewEnvironments.metadata,
                    })
                    .from(previewEnvironments)
                    .where(eq(previewEnvironments.isActive, true))
                    .orderBy(desc(previewEnvironments.createdAt))
                    .limit(MAX_READ_ROWS)
            )
        })
    }

    previewsByDeploymentIds(deploymentIds: readonly string[]) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            if (deploymentIds.length === 0) return []
            return yield* storage(database, (db) =>
                db
                    .select({
                        id: previewEnvironments.id,
                        deploymentId: previewEnvironments.deploymentId,
                        fullDomain: previewEnvironments.fullDomain,
                        subdomain: previewEnvironments.subdomain,
                        isActive: previewEnvironments.isActive,
                        sslEnabled: previewEnvironments.sslEnabled,
                        webhookTriggered: previewEnvironments.webhookTriggered,
                        expiresAt: previewEnvironments.expiresAt,
                        metadata: previewEnvironments.metadata,
                        createdAt: previewEnvironments.createdAt,
                        updatedAt: previewEnvironments.updatedAt,
                    })
                    .from(previewEnvironments)
                    .where(
                        inArray(previewEnvironments.deploymentId, [
                            ...deploymentIds,
                        ])
                    )
                    .orderBy(desc(previewEnvironments.createdAt))
                    .limit(MAX_READ_ROWS)
            )
        })
    }

    resourceOwnership(
        resourceKind: string,
        resourceKeys: readonly string[]
    ) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            if (resourceKeys.length === 0) return []
            return yield* storage(database, (db) =>
                db
                    .select({
                        resourceKey: resourceOwnershipIndex.resourceKey,
                        ownerNodeId: resourceOwnershipIndex.ownerNodeId,
                        resourceKind: resourceOwnershipIndex.resourceKind,
                    })
                    .from(resourceOwnershipIndex)
                    .where(
                        and(
                            eq(
                                resourceOwnershipIndex.resourceKind,
                                resourceKind
                            ),
                            inArray(resourceOwnershipIndex.resourceKey, [
                                ...resourceKeys,
                            ])
                        )
                    )
                    .limit(MAX_READ_ROWS)
            )
        })
    }

    registryCredentials(input: {
        readonly host?: string | undefined
        readonly activeOnly?: boolean | undefined
    }) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select({
                        id: registries.id,
                        host: registries.host,
                        username: registries.username,
                        password: registries.password,
                        isActive: registries.isActive,
                        createdAt: registries.createdAt,
                        updatedAt: registries.updatedAt,
                    })
                    .from(registries)
                    .where(
                        and(
                            input.host === undefined
                                ? undefined
                                : eq(registries.host, input.host),
                            input.activeOnly === true
                                ? eq(registries.isActive, true)
                                : undefined
                        )
                    )
                    .orderBy(registries.createdAt)
                    .limit(MAX_READ_ROWS)
            )
        })
    }

    githubApps(input: {
        readonly activeOnly?: boolean | undefined
        readonly providerAppId?: string | undefined
    }) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select({
                        id: githubApps.id,
                        appId: githubApps.appId,
                        privateKey: githubApps.privateKey,
                        clientId: githubApps.clientId,
                        clientSecret: githubApps.clientSecret,
                        webhookSecret: githubApps.webhookSecret,
                        installationId: githubApps.installationId,
                        isActive: githubApps.isActive,
                    })
                    .from(githubApps)
                    .where(
                        and(
                            input.providerAppId === undefined
                                ? undefined
                                : eq(githubApps.id, input.providerAppId),
                            input.activeOnly === true
                                ? eq(githubApps.isActive, true)
                                : undefined
                        )
                    )
                    .orderBy(githubApps.createdAt)
                    .limit(MAX_READ_ROWS)
            )
        })
    }

    gitlabApps(input: { readonly activeOnly?: boolean | undefined }) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select({
                        id: gitlabApps.id,
                        url: gitlabApps.url,
                        accessToken: gitlabApps.accessToken,
                        isActive: gitlabApps.isActive,
                    })
                    .from(gitlabApps)
                    .where(
                        input.activeOnly === true
                            ? eq(gitlabApps.isActive, true)
                            : undefined
                    )
                    .orderBy(gitlabApps.createdAt)
                    .limit(MAX_READ_ROWS)
            )
        })
    }

    giteaApps(input: { readonly activeOnly?: boolean | undefined }) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select({
                        id: giteaApps.id,
                        url: giteaApps.url,
                        username: giteaApps.username,
                        accessToken: giteaApps.accessToken,
                        isActive: giteaApps.isActive,
                    })
                    .from(giteaApps)
                    .where(
                        input.activeOnly === true
                            ? eq(giteaApps.isActive, true)
                            : undefined
                    )
                    .orderBy(giteaApps.createdAt)
                    .limit(MAX_READ_ROWS)
            )
        })
    }

    bitbucketApps(input: { readonly activeOnly?: boolean | undefined }) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select({
                        id: bitbucketApps.id,
                        workspace: bitbucketApps.workspace,
                        username: bitbucketApps.username,
                        authType: bitbucketApps.authType,
                        accessToken: bitbucketApps.accessToken,
                        isActive: bitbucketApps.isActive,
                    })
                    .from(bitbucketApps)
                    .where(
                        input.activeOnly === true
                            ? eq(bitbucketApps.isActive, true)
                            : undefined
                    )
                    .orderBy(bitbucketApps.createdAt)
                    .limit(MAX_READ_ROWS)
            )
        })
    }
}

export type InternalReadsRepositoryShape = InternalReadsRepositoryImpl

export class InternalReadsRepository extends Context.Service<
    InternalReadsRepository,
    InternalReadsRepositoryShape
>()('fleet/InternalReadsRepository') {
    static readonly live = InternalReadsRepositoryImpl
}
