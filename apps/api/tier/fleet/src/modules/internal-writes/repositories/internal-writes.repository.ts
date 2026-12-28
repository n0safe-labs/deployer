import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { FleetInternalReadsDeploymentRule } from '@deployer/fleet-contracts'
import { previewEnvironments } from '@deployer/schema/global/fleet/deployment'
import { githubDeploymentRules } from '@deployer/schema/global/fleet/github-provider'
import { registries } from '@deployer/schema/global/fleet/registries'
import {
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'

type DeploymentRuleSchedule = {
    readonly kind: 'deploy'
    readonly cron: string
    readonly timezone: string
    readonly catchUp: 'skip' | 'runOnce'
}

type DeploymentRulePathConditions = {
    readonly include?: string[] | undefined
    readonly exclude?: string[] | undefined
    readonly requireAll?: boolean | undefined
}

type DeploymentRuleWriteFields = {
    readonly name: string
    readonly description: string | null
    readonly priority?: number | undefined
    readonly isActive?: boolean | undefined
    readonly event:
        | 'push'
        | 'pull_request'
        | 'tag'
        | 'release'
        | 'schedule'
        | 'manual'
    readonly branchPattern: string | null
    readonly tagPattern: string | null
    readonly releasePattern: string | null
    readonly schedule: DeploymentRuleSchedule | null
    readonly pathConditions: DeploymentRulePathConditions | null
    readonly customCondition: string | null
    readonly action: 'deploy' | 'preview' | 'skip'
    readonly deploymentStrategy:
        | 'standard'
        | 'blue-green'
        | 'canary'
        | 'rolling'
        | 'custom'
        | null
    readonly customStrategyScript: string | null
    readonly bypassCache?: boolean | undefined
}

export type CreateDeploymentRuleInput = DeploymentRuleWriteFields & {
    readonly projectId: string
}
export type UpdateDeploymentRuleInput = {
    readonly projectId: string
    readonly ruleId: string
    readonly patch: Partial<DeploymentRuleWriteFields>
}
export type DeleteDeploymentRuleInput = {
    readonly projectId: string
    readonly ruleId: string
}
export type PreviewReattachDeploymentsInput = {
    readonly fromDeploymentId: string
    readonly toDeploymentId: string
}
export type PreviewTouchAccessInput = {
    readonly previewId?: string | undefined
    readonly host?: string | undefined
}
export type PreviewTouchAccessResult =
    | { readonly touched: false; readonly previewId: null }
    | { readonly touched: true; readonly previewId: string }
export type PreviewDeactivateByFullDomainInput = {
    readonly fullDomain: string
}
export type CreateRegistryCredentialInput = {
    readonly name: string
    readonly host: string
    readonly username: string
    readonly password: string
    readonly isActive: boolean
}
export type RegistryCredential = {
    readonly id: string
    readonly host: string
    readonly username: string
    readonly password: string
    readonly isActive: boolean
}
export type UpdateRegistryCredentialInput = {
    readonly id: string
    readonly patch: {
        readonly username?: string | undefined
        readonly password?: string | undefined
        readonly isActive?: boolean | undefined
    }
}

const toDeploymentRule = (
    row: typeof githubDeploymentRules.$inferSelect
): FleetInternalReadsDeploymentRule => ({
    ...row,
    event: row.event as FleetInternalReadsDeploymentRule['event'],
    action: row.action as FleetInternalReadsDeploymentRule['action'],
    deploymentStrategy:
        row.deploymentStrategy as FleetInternalReadsDeploymentRule['deploymentStrategy'],
    schedule: row.schedule as FleetInternalReadsDeploymentRule['schedule'],
    triggerState:
        row.triggerState as FleetInternalReadsDeploymentRule['triggerState'],
})

const credentialSelection = {
    id: registries.id,
    host: registries.host,
    username: registries.username,
    password: registries.password,
    isActive: registries.isActive,
}

const toCredential = (row: {
    id: string
    host: string
    username: string
    password: string
    isActive: boolean
}): RegistryCredential => ({
    id: row.id,
    host: row.host,
    username: row.username,
    password: row.password,
    isActive: row.isActive,
})

class InternalWritesRepositoryImpl {
    createDeploymentRule(input: CreateDeploymentRuleInput) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .insert(githubDeploymentRules)
                        .values({
                            projectId: input.projectId,
                            name: input.name,
                            description: input.description,
                            priority: input.priority ?? 0,
                            isActive: input.isActive ?? true,
                            event: input.event,
                            branchPattern: input.branchPattern,
                            tagPattern: input.tagPattern,
                            releasePattern: input.releasePattern,
                            schedule: input.schedule,
                            pathConditions: input.pathConditions,
                            customCondition: input.customCondition,
                            action: input.action,
                            deploymentStrategy: input.deploymentStrategy,
                            customStrategyScript: input.customStrategyScript,
                            bypassCache: input.bypassCache ?? false,
                        })
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'github_deployment_rules insert returned no row'
                                ),
                            })
                        )
                    }
                    return { rule: toDeploymentRule(row) }
                })
            )
        })
    }

    updateDeploymentRule(input: UpdateDeploymentRuleInput) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            const { patch } = input
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(githubDeploymentRules)
                        .set({
                            updatedAt: new Date(),
                            ...(patch.name === undefined
                                ? {}
                                : { name: patch.name }),
                            ...(patch.description === undefined
                                ? {}
                                : { description: patch.description }),
                            ...(patch.priority === undefined
                                ? {}
                                : { priority: patch.priority }),
                            ...(patch.isActive === undefined
                                ? {}
                                : { isActive: patch.isActive }),
                            ...(patch.event === undefined
                                ? {}
                                : { event: patch.event }),
                            ...(patch.branchPattern === undefined
                                ? {}
                                : { branchPattern: patch.branchPattern }),
                            ...(patch.tagPattern === undefined
                                ? {}
                                : { tagPattern: patch.tagPattern }),
                            ...(patch.releasePattern === undefined
                                ? {}
                                : { releasePattern: patch.releasePattern }),
                            ...(patch.schedule === undefined
                                ? {}
                                : { schedule: patch.schedule }),
                            ...(patch.pathConditions === undefined
                                ? {}
                                : { pathConditions: patch.pathConditions }),
                            ...(patch.customCondition === undefined
                                ? {}
                                : {
                                      customCondition: patch.customCondition,
                                  }),
                            ...(patch.action === undefined
                                ? {}
                                : { action: patch.action }),
                            ...(patch.deploymentStrategy === undefined
                                ? {}
                                : {
                                      deploymentStrategy:
                                          patch.deploymentStrategy,
                                  }),
                            ...(patch.customStrategyScript === undefined
                                ? {}
                                : {
                                      customStrategyScript:
                                          patch.customStrategyScript,
                                  }),
                            ...(patch.bypassCache === undefined
                                ? {}
                                : { bypassCache: patch.bypassCache }),
                        })
                        .where(
                            and(
                                eq(githubDeploymentRules.id, input.ruleId),
                                eq(
                                    githubDeploymentRules.projectId,
                                    input.projectId
                                )
                            )
                        )
                        .returning()
                    const row = rows[0]
                    return {
                        rule:
                            row === undefined ? null : toDeploymentRule(row),
                    }
                })
            )
        })
    }

    deleteDeploymentRule(input: DeleteDeploymentRuleInput) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .delete(githubDeploymentRules)
                        .where(
                            and(
                                eq(githubDeploymentRules.id, input.ruleId),
                                eq(
                                    githubDeploymentRules.projectId,
                                    input.projectId
                                )
                            )
                        )
                        .returning({ id: githubDeploymentRules.id })
                    return { deleted: rows.length > 0 }
                })
            )
        })
    }

    previewReattachDeployments(input: PreviewReattachDeploymentsInput) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(previewEnvironments)
                        .set({
                            deploymentId: input.toDeploymentId,
                            updatedAt: new Date(),
                        })
                        .where(
                            eq(
                                previewEnvironments.deploymentId,
                                input.fromDeploymentId
                            )
                        )
                        .returning({ id: previewEnvironments.id })
                    return { updated: rows.length }
                })
            )
        })
    }

    previewTouchAccess(
        input: PreviewTouchAccessInput
    ): Effect.Effect<PreviewTouchAccessResult, StorageFailure, FleetDb> {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const condition =
                        input.previewId !== undefined
                            ? eq(previewEnvironments.id, input.previewId)
                            : and(
                                  eq(previewEnvironments.isActive, true),
                                  eq(
                                      previewEnvironments.fullDomain,
                                      input.host ?? ''
                                  )
                              )
                    const rows = yield* db
                        .select({
                            id: previewEnvironments.id,
                            metadata: previewEnvironments.metadata,
                        })
                        .from(previewEnvironments)
                        .where(condition)
                        .limit(1)
                    const row = rows[0]
                    if (row === undefined) {
                        return {
                            touched: false,
                            previewId: null,
                        } satisfies PreviewTouchAccessResult
                    }
                    const existing = row.metadata ?? {}
                    const metadata = {
                        ...existing,
                        lastAccessedAt: new Date().toISOString(),
                        accessCount:
                            (typeof existing.accessCount === 'number'
                                ? existing.accessCount
                                : 0) + 1,
                    }
                    yield* db
                        .update(previewEnvironments)
                        .set({ metadata, updatedAt: new Date() })
                        .where(eq(previewEnvironments.id, row.id))
                    return {
                        touched: true,
                        previewId: row.id,
                    } satisfies PreviewTouchAccessResult
                })
            )
        })
    }

    previewDeactivateByFullDomain(input: PreviewDeactivateByFullDomainInput) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(previewEnvironments)
                        .set({ isActive: false, updatedAt: new Date() })
                        .where(
                            eq(previewEnvironments.fullDomain, input.fullDomain)
                        )
                        .returning({ id: previewEnvironments.id })
                    return { updated: rows.length }
                })
            )
        })
    }

    createRegistryCredential(input: CreateRegistryCredentialInput) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .insert(registries)
                        .values({
                            id: randomUUID(),
                            name: input.name,
                            host: input.host,
                            username: input.username,
                            password: input.password,
                            isActive: input.isActive,
                        })
                        .returning(credentialSelection)
                    const row = rows[0]
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'registries insert returned no row'
                                ),
                            })
                        )
                    }
                    return { credential: toCredential(row) }
                })
            )
        })
    }

    updateRegistryCredential(input: UpdateRegistryCredentialInput) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            const { patch } = input
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(registries)
                        .set({
                            updatedAt: new Date(),
                            ...(patch.username === undefined
                                ? {}
                                : { username: patch.username }),
                            ...(patch.password === undefined
                                ? {}
                                : { password: patch.password }),
                            ...(patch.isActive === undefined
                                ? {}
                                : { isActive: patch.isActive }),
                        })
                        .where(eq(registries.id, input.id))
                        .returning(credentialSelection)
                    const row = rows[0]
                    return {
                        credential:
                            row === undefined ? null : toCredential(row),
                    }
                })
            )
        })
    }
}

export type InternalWritesRepositoryShape = InternalWritesRepositoryImpl

export class InternalWritesRepository extends Context.Service<
    InternalWritesRepository,
    InternalWritesRepositoryShape
>()('fleet/InternalWritesRepository') {
    static readonly live = InternalWritesRepositoryImpl
}
