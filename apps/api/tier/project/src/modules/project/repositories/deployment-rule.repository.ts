import { Context, Effect } from 'effect'

import type {
    DeploymentRule,
    DeploymentRuleCreateInput,
    DeploymentRuleUpdateInput,
} from '@deployer/contracts-entities'
import {
    GithubDeploymentRulesRepository,
    type GithubDeploymentRulesRepositoryShape,
} from '@deployer/shared/core/modules/git/github/repositories/github-deployment-rules.repository'

type DeploymentRuleRow = NonNullable<
    Effect.Success<ReturnType<GithubDeploymentRulesRepositoryShape['findById']>>
>

function transformDeploymentRule(row: DeploymentRuleRow): DeploymentRule {
    const conditions = row.pathConditions
    return {
        id: row.id,
        projectId: row.projectId,
        name: row.name,
        description: row.description,
        priority: row.priority,
        isActive: row.isActive,
        // The column is free text; every writer validates the contract enum
        // before insert, and the rule matcher only knows these values.
        event: row.event as DeploymentRule['event'],
        branchPattern: row.branchPattern,
        tagPattern: row.tagPattern,
        releasePattern: row.releasePattern ?? null,
        schedule: row.schedule ?? null,
        triggerState: row.triggerState ?? {
            lastMatchedAt: null,
            lastMatchedRef: null,
            lastDeploymentId: null,
            lastOutcome: null,
        },
        pathConditions: conditions
            ? {
                  include: conditions.include ?? [],
                  exclude: conditions.exclude ?? [],
                  requireAll: conditions.requireAll ?? false,
              }
            : null,
        customCondition: row.customCondition,
        action: row.action as DeploymentRule['action'],
        deploymentStrategy: row.deploymentStrategy,
        customStrategyScript: row.customStrategyScript,
        bypassCache: row.bypassCache,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/**
 * The project-facing view of `github_deployment_rules`.
 *
 * The table belongs to fleet and is already exposed by its shared repository,
 * so this store is the project service's SCOPED wrapper: every read, update and
 * delete proves the row belongs to the caller's project before using it.
 */
export class DeploymentRuleStoreImpl {
    findByProject(projectId: string) {
        return Effect.gen(function* () {
            const rules = yield* GithubDeploymentRulesRepository
            const rows = yield* rules.findByProjectId(projectId)
            return rows.map(transformDeploymentRule)
        })
    }

    findById(projectId: string, ruleId: string) {
        return Effect.gen(function* () {
            const rules = yield* GithubDeploymentRulesRepository
            const row = yield* rules.findById(ruleId)
            return row?.projectId === projectId
                ? transformDeploymentRule(row)
                : null
        })
    }

    create(projectId: string, data: DeploymentRuleCreateInput) {
        return Effect.gen(function* () {
            const rules = yield* GithubDeploymentRulesRepository
            const row = yield* rules.create({
                projectId,
                name: data.name,
                description: data.description ?? null,
                priority: data.priority ?? 0,
                isActive: data.isActive ?? true,
                event: data.event,
                branchPattern: data.branchPattern ?? null,
                tagPattern: data.tagPattern ?? null,
                releasePattern: data.releasePattern ?? null,
                schedule: data.schedule ?? null,
                pathConditions: data.pathConditions ?? null,
                customCondition: data.customCondition ?? null,
                action: data.action,
                deploymentStrategy: data.deploymentStrategy ?? null,
                customStrategyScript: data.customStrategyScript ?? null,
                bypassCache: data.bypassCache ?? false,
            })
            return transformDeploymentRule(row)
        })
    }

    update(projectId: string, ruleId: string, data: DeploymentRuleUpdateInput) {
        return Effect.gen(function* () {
            const rules = yield* GithubDeploymentRulesRepository
            const existing = yield* rules.findById(ruleId)
            if (existing?.projectId !== projectId) {
                return null
            }
            const updates = Object.fromEntries(
                Object.entries(data as Record<string, unknown>).filter(
                    ([, value]) => value !== undefined
                )
            )
            const row = yield* rules.update(projectId, ruleId, updates)
            return row ? transformDeploymentRule(row) : null
        })
    }

    delete(projectId: string, ruleId: string) {
        return Effect.gen(function* () {
            const rules = yield* GithubDeploymentRulesRepository
            const existing = yield* rules.findById(ruleId)
            if (existing?.projectId !== projectId) {
                return false
            }
            return yield* rules.delete(projectId, ruleId)
        })
    }
}

export type DeploymentRuleStoreShape = DeploymentRuleStoreImpl

/** Effect key = NestJS token. */
export class DeploymentRuleStore extends Context.Service<
    DeploymentRuleStore,
    DeploymentRuleStoreShape
>()('project/DeploymentRuleStore') {
    static readonly live: DeploymentRuleStoreShape =
        new DeploymentRuleStoreImpl()
}
