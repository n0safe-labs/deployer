/**
 * GitHub deployment rules (DEPLOY-097): the per-project CRUD the settings screen edits.
 *
 * The rules themselves are evaluated by `GithubDeploymentRuleService` before a webhook is
 * dispatched — this controller only persists them. Project scoping is the public caller's
 * concern (same declaration as `PreviewController`).
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { providersContract } from '@deployer/fleet-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { FleetInvalid, FleetNotFound } from '@/core/fleet.errors'
import { GithubDeploymentRules } from '@/core/ports/github-deployment-rules.port'

const PROJECT_SCOPE_REASON =
    'the rule queries are scoped by the project id the public caller was authorized for'

type RuleRow = {
    id: string
    projectId: string
    name: string
    description: string | null
    priority: number
    isActive: boolean
    event: string
    branchPattern: string | null
    tagPattern: string | null
    pathConditions: {
        include?: string[]
        exclude?: string[]
        requireAll?: boolean
    } | null
    action: string
    deploymentStrategy: string | null
    bypassCache: boolean
    createdAt: Date
    updatedAt: Date
}

/** Dates are serialized here so the procedure's output stays a plain schema. */
const toRuleDto = (row: RuleRow) => ({
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    description: row.description,
    priority: row.priority,
    isActive: row.isActive,
    event: row.event as 'push' | 'pull_request' | 'tag',
    branchPattern: row.branchPattern,
    tagPattern: row.tagPattern,
    pathConditions: row.pathConditions,
    action: row.action as 'deploy' | 'preview' | 'skip',
    deploymentStrategy: row.deploymentStrategy,
    bypassCache: row.bypassCache,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

@Controller()
export class GithubDeploymentRulesController {
    @Implement(providersContract.code.github.listDeploymentRules)
    listDeploymentRules() {
        return procedure(providersContract.code.github.listDeploymentRules)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const rules = yield* GithubDeploymentRules
                const rows = yield* rules.findByProjectId(
                    input.params.projectId
                )
                return {
                    rules: rows.map((row) => toRuleDto(row)),
                    total: rows.length,
                }
            })
    }

    @Implement(providersContract.code.github.createDeploymentRule)
    createDeploymentRule() {
        return procedure(providersContract.code.github.createDeploymentRule)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const rules = yield* GithubDeploymentRules
                const { projectId } = input.params
                const body = input.body
                const row = yield* rules.create({
                    projectId,
                    name: body.name,
                    description: body.description ?? null,
                    priority: body.priority ?? 0,
                    isActive: body.isActive ?? true,
                    event: body.event,
                    branchPattern: body.branchPattern ?? null,
                    tagPattern: body.tagPattern ?? null,
                    pathConditions: body.pathConditions ?? null,
                    action: body.action,
                    deploymentStrategy: body.deploymentStrategy ?? null,
                    bypassCache: body.bypassCache ?? false,
                })
                return toRuleDto(row)
            })
    }

    @Implement(providersContract.code.github.updateDeploymentRule)
    updateDeploymentRule() {
        return procedure(providersContract.code.github.updateDeploymentRule)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const body = input.body
                if (!body) {
                    return yield* new FleetInvalid({
                        reason: 'An update body is required.',
                    })
                }
                const rules = yield* GithubDeploymentRules
                const row = yield* rules.update(
                    input.params.projectId,
                    input.params.ruleId,
                    body
                )
                if (!row) {
                    return yield* new FleetNotFound({
                        reason: `No GitHub deployment rule '${input.params.ruleId}' in this project.`,
                    })
                }
                return toRuleDto(row)
            })
    }

    @Implement(providersContract.code.github.deleteDeploymentRule)
    deleteDeploymentRule() {
        return procedure(providersContract.code.github.deleteDeploymentRule)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const rules = yield* GithubDeploymentRules
                const success = yield* rules.delete(
                    input.params.projectId,
                    input.params.ruleId
                )
                if (!success) {
                    return yield* new FleetNotFound({
                        reason: `No GitHub deployment rule '${input.params.ruleId}' in this project.`,
                    })
                }
                return { success }
            })
    }
}
