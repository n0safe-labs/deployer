import { Context, Effect } from 'effect'

import type {
    RuntimeAppPolicy,
    RuntimeAppPolicyCreate,
    RuntimeAppPolicyDeleteResult,
    RuntimeAppPolicyList,
    RuntimeAppPolicyListQuery,
    RuntimeAppPolicyUpdate,
} from '@deployer/bff-contracts/modules/runtime-app'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { RuntimeAppPolicyRepository } from '../repositories/runtime-app-policy.repository'
import {
    RuntimeAppPolicyInvalidError,
    RuntimeAppPolicyNotFoundError,
    RuntimeAppPolicyScopeTakenError,
    RuntimeAppPolicyStaleError,
} from '../runtime-app.errors'
import {
    resolveRuntimeAppPolicyScope,
    validateRuntimeAppPolicyFields,
    type RuntimeAppPolicyPatch,
} from '../runtime-app.model'

/**
 * The runtime capability policy editor.
 *
 * Scope coherence, feature/scope/procedure vocabulary and target ownership are
 * revalidated here against the values that will actually be stored. Every write
 * is optimistic-concurrency guarded by the policy revision; a stale write is a
 * typed conflict, never a silent overwrite.
 */
export type RuntimeAppPolicyServiceShape = {
    readonly list: (
        filter: RuntimeAppPolicyListQuery
    ) => Effect.Effect<
        RuntimeAppPolicyList,
        unknown,
        RuntimeAppPolicyRepository | DatabasePort
    >
    readonly create: (
        userId: string,
        input: RuntimeAppPolicyCreate
    ) => Effect.Effect<
        RuntimeAppPolicy,
        unknown,
        RuntimeAppPolicyRepository | DatabasePort
    >
    readonly update: (
        userId: string,
        id: string,
        input: RuntimeAppPolicyUpdate
    ) => Effect.Effect<
        RuntimeAppPolicy,
        unknown,
        RuntimeAppPolicyRepository | DatabasePort
    >
    readonly remove: (
        id: string,
        revision: number
    ) => Effect.Effect<
        RuntimeAppPolicyDeleteResult,
        unknown,
        RuntimeAppPolicyRepository | DatabasePort
    >
}

const invalid = (reason: string) => new RuntimeAppPolicyInvalidError({ reason })

class RuntimeAppPolicyServiceImpl implements RuntimeAppPolicyServiceShape {
    list(
        filter: RuntimeAppPolicyListQuery
    ): ReturnType<RuntimeAppPolicyServiceShape['list']> {
        return Effect.gen(function* () {
            const repository = yield* RuntimeAppPolicyRepository
            const records = yield* repository.list(filter)
            return { policies: [...records] }
        })
    }

    create(
        userId: string,
        input: RuntimeAppPolicyCreate
    ): ReturnType<RuntimeAppPolicyServiceShape['create']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const scope = resolveRuntimeAppPolicyScope(
                {
                    scopeKind: input.scopeKind,
                    projectId: input.projectId ?? null,
                    deploymentId: input.deploymentId ?? null,
                },
                organizationId
            )
            if (!scope.ok) return yield* invalid(scope.reason)

            const problems = validateRuntimeAppPolicyFields({
                allowedFeatures: input.allowedFeatures,
                deniedProcedures: input.deniedProcedures,
                allowedScopes: input.allowedScopes,
            })
            if (problems.length > 0) return yield* invalid(problems.join(' '))

            const repository = yield* RuntimeAppPolicyRepository

            if (scope.fields.scopeKind === 'project') {
                const projectId = scope.fields.projectId
                if (projectId === null) {
                    return yield* invalid(
                        'Choose the project this policy applies to.'
                    )
                }
                const owner =
                    yield* repository.findProjectOrganization(projectId)
                if (owner !== organizationId) {
                    return yield* invalid(
                        'The project does not belong to this organization.'
                    )
                }
            }

            if (scope.fields.scopeKind === 'deployment') {
                const deploymentId = scope.fields.deploymentId
                if (deploymentId === null) {
                    return yield* invalid(
                        'Choose the deployment this policy applies to.'
                    )
                }
                const owner =
                    yield* repository.findDeploymentOrganization(deploymentId)
                if (owner !== organizationId) {
                    return yield* invalid(
                        'The deployment does not belong to this organization.'
                    )
                }
            }

            const existing = yield* repository.findByScope(
                scope.fields.scopeKind,
                scope.fields.scopeRef
            )
            if (existing !== null) {
                return yield* new RuntimeAppPolicyScopeTakenError({
                    scopeKind: scope.fields.scopeKind,
                    scopeRef: scope.fields.scopeRef,
                })
            }

            return yield* repository.insert({
                scopeKind: scope.fields.scopeKind,
                scopeRef: scope.fields.scopeRef,
                projectId: scope.fields.projectId,
                deploymentId: scope.fields.deploymentId,
                allowedFeatures: input.allowedFeatures,
                deniedProcedures: input.deniedProcedures,
                allowedScopes: input.allowedScopes,
                updatedBy: userId,
            })
        })
    }

    update(
        userId: string,
        id: string,
        input: RuntimeAppPolicyUpdate
    ): ReturnType<RuntimeAppPolicyServiceShape['update']> {
        return Effect.gen(function* () {
            const repository = yield* RuntimeAppPolicyRepository
            const current = yield* repository.findById(id)
            if (current === null) {
                return yield* new RuntimeAppPolicyNotFoundError({
                    policyId: id,
                })
            }

            const problems = validateRuntimeAppPolicyFields(input)
            if (problems.length > 0) return yield* invalid(problems.join(' '))

            const patch: RuntimeAppPolicyPatch = {
                ...(input.allowedFeatures === undefined
                    ? {}
                    : { allowedFeatures: input.allowedFeatures }),
                ...(input.deniedProcedures === undefined
                    ? {}
                    : { deniedProcedures: input.deniedProcedures }),
                ...(input.allowedScopes === undefined
                    ? {}
                    : { allowedScopes: input.allowedScopes }),
                updatedBy: userId,
            }

            const updated = yield* repository.update(id, patch, input.revision)
            if (updated === null) {
                return yield* new RuntimeAppPolicyStaleError({
                    expectedRevision: input.revision,
                })
            }
            return updated
        })
    }

    remove(
        id: string,
        revision: number
    ): ReturnType<RuntimeAppPolicyServiceShape['remove']> {
        return Effect.gen(function* () {
            const repository = yield* RuntimeAppPolicyRepository
            const current = yield* repository.findById(id)
            if (current === null) {
                return yield* new RuntimeAppPolicyNotFoundError({
                    policyId: id,
                })
            }
            const deleted = yield* repository.remove(id, revision)
            if (!deleted) {
                return yield* new RuntimeAppPolicyStaleError({
                    expectedRevision: revision,
                })
            }
            return { deleted: true }
        })
    }
}

export class RuntimeAppPolicyService extends Context.Service<
    RuntimeAppPolicyService,
    RuntimeAppPolicyServiceShape
>()('bff/RuntimeAppPolicyService') {
    static readonly live = RuntimeAppPolicyServiceImpl
}
