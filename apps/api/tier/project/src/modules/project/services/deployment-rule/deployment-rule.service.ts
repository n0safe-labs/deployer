import { Context, Effect } from 'effect'

import type {
    DeploymentRuleCreateInput,
    DeploymentRuleUpdateInput,
} from '@deployer/contracts-entities'

import {
    ProjectInvalid,
    ResourceNotFound,
} from '../../domain/project/project.errors'
import { DeploymentRuleStore } from '../../repositories/deployment-rule.repository'

import { assertProjectAccess } from '../project-access'

/** `regex:` patterns are compiled at match time, so a bad one must be refused on write. */
function assertValidPatterns(input: {
    branchPattern?: string | null | undefined
    tagPattern?: string | null | undefined
    releasePattern?: string | null | undefined
}) {
    for (const pattern of [
        input.branchPattern,
        input.tagPattern,
        input.releasePattern,
    ]) {
        if (!pattern?.startsWith('regex:')) continue
        try {
            new RegExp(pattern.slice('regex:'.length))
        } catch {
            return Effect.fail(
                new ProjectInvalid({
                    reason: `Invalid regular expression in pattern '${pattern}'`,
                })
            )
        }
    }
    return Effect.void
}

export class DeploymentRuleServiceImpl {
    list(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const store = yield* DeploymentRuleStore
            return { rules: yield* store.findByProject(projectId) }
        })
    }

    create(
        projectId: string,
        requesterId: string,
        input: DeploymentRuleCreateInput
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            yield* assertValidPatterns(input)
            const store = yield* DeploymentRuleStore
            return yield* store.create(projectId, input)
        })
    }

    update(
        projectId: string,
        ruleId: string,
        requesterId: string,
        input: DeploymentRuleUpdateInput | undefined
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            yield* assertValidPatterns(input ?? {})
            const store = yield* DeploymentRuleStore
            const updated = yield* store.update(projectId, ruleId, input ?? {})
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'DeploymentRule',
                        id: ruleId,
                    })
                )
            }
            return updated
        })
    }

    delete(projectId: string, ruleId: string, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            const store = yield* DeploymentRuleStore
            const deleted = yield* store.delete(projectId, ruleId)
            if (!deleted) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'DeploymentRule',
                        id: ruleId,
                    })
                )
            }
            return { success: true, message: 'Deployment rule deleted' }
        })
    }
}

/** Effect key = NestJS token. */
export type DeploymentRuleServiceShape = DeploymentRuleServiceImpl

export class DeploymentRuleService extends Context.Service<
    DeploymentRuleService,
    DeploymentRuleServiceShape
>()('project/DeploymentRuleService') {
    static readonly live: DeploymentRuleServiceShape =
        new DeploymentRuleServiceImpl()
}
