import { Context, Effect } from 'effect'

import type {
    FeatureFlag,
    FeatureFlagEvaluation,
    FeatureFlagEvaluationContext,
    FeatureFlagEvents,
    FeatureFlagList,
    FeatureFlagListQuery,
    FeatureFlagValue,
} from '@deployer/bff-contracts/modules/flags'
import { evaluateFeatureFlag } from '@deployer/nest-schema/global/platform/feature-flag'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    eventActionFor,
    resolveScope,
    toFeatureFlag,
    toFeatureFlagCandidate,
    toFeatureFlagEvent,
    validateFeatureFlagFields,
    type FeatureFlagCreateInput,
    type FeatureFlagRecord,
    type FeatureFlagUpdateInput,
} from '../feature-flag.model'
import {
    FeatureFlagInvalidError,
    FeatureFlagKeyTakenError,
    FeatureFlagNotFoundError,
    FeatureFlagStaleError,
} from '../flags.errors'
import { FeatureFlagRepository } from '../repositories/feature-flag.repository'

/**
 * The feature-flag editor and evaluator.
 *
 * ── WHY THE SCOPE AND KIND ARE REVALIDATED HERE ─────────────────────────────
 * The contract validates the body it sees; the update body is partial, so only
 * the merged row can be checked. `resolveScope` + `validateFeatureFlagFields`
 * run on the values that will actually be stored, which is what makes the
 * database CHECK a backstop rather than the first honest error.
 *
 * ── WHY `evaluate` READS DISABLED ROWS ──────────────────────────────────────
 * A disabled row at the winning scope is a kill switch. Filtering it out before
 * the evaluator would let a lower-scope row silently resume serving, which is the
 * opposite of what an operator pressed. The repository reads every enabled and
 * disabled row for the key; the pure evaluator decides.
 *
 * ── WHY `events` DOES NOT REQUIRE THE FLAG ──────────────────────────────────
 * The audit is evidence of a flag that existed. After a delete the flag row is
 * gone but its history must still answer; an unknown id is an empty list, not a
 * 404 that hides the difference.
 */

export type FeatureFlagDeleteInput = {
    readonly rowVersion: number
    readonly note?: string
}

export type FeatureFlagServiceShape = {
    readonly list: (
        filter: FeatureFlagListQuery
    ) => Effect.Effect<
        FeatureFlagList,
        unknown,
        FeatureFlagRepository | DatabasePort
    >
    readonly get: (
        id: string
    ) => Effect.Effect<
        FeatureFlag,
        unknown,
        FeatureFlagRepository | DatabasePort
    >
    readonly create: (
        userId: string,
        input: FeatureFlagCreateInput
    ) => Effect.Effect<
        FeatureFlag,
        unknown,
        FeatureFlagRepository | DatabasePort
    >
    readonly update: (
        userId: string,
        id: string,
        input: FeatureFlagUpdateInput
    ) => Effect.Effect<
        FeatureFlag,
        unknown,
        FeatureFlagRepository | DatabasePort
    >
    readonly remove: (
        userId: string,
        id: string,
        input: FeatureFlagDeleteInput
    ) => Effect.Effect<
        { readonly deleted: true },
        unknown,
        FeatureFlagRepository | DatabasePort
    >
    readonly evaluate: (
        key: string,
        context: FeatureFlagEvaluationContext,
        fallback: FeatureFlagValue
    ) => Effect.Effect<
        FeatureFlagEvaluation,
        unknown,
        FeatureFlagRepository | DatabasePort
    >
    readonly events: (
        flagId: string
    ) => Effect.Effect<
        FeatureFlagEvents,
        unknown,
        FeatureFlagRepository | DatabasePort
    >
}

const invalid = (reason: string) => new FeatureFlagInvalidError({ reason })

class FeatureFlagServiceImpl implements FeatureFlagServiceShape {
    list(
        filter: FeatureFlagListQuery
    ): ReturnType<FeatureFlagServiceShape['list']> {
        return Effect.gen(function* () {
            const repository = yield* FeatureFlagRepository
            const records = yield* repository.list(filter)
            return {
                items: records.map(toFeatureFlag),
                generatedAt: new Date().toISOString(),
            }
        })
    }

    get(id: string): ReturnType<FeatureFlagServiceShape['get']> {
        return Effect.gen(function* () {
            const repository = yield* FeatureFlagRepository
            const record = yield* repository.findById(id)
            if (record === null) {
                return yield* new FeatureFlagNotFoundError({ flagId: id })
            }
            return toFeatureFlag(record)
        })
    }

    create(
        userId: string,
        input: FeatureFlagCreateInput
    ): ReturnType<FeatureFlagServiceShape['create']> {
        return Effect.gen(function* () {
            const scope = resolveScope({
                scopeKind: input.scopeKind,
                projectId: input.projectId ?? null,
                environmentId: input.environmentId ?? null,
                serviceId: input.serviceId ?? null,
            })
            if (!scope.ok) return yield* invalid(scope.reason)

            const description = input.description ?? ''
            const priority = input.priority ?? 0
            const rolloutPercentage = input.rolloutPercentage ?? 100
            const problems = validateFeatureFlagFields({
                key: input.key,
                name: input.name,
                description,
                kind: input.kind,
                value: input.value,
                priority,
                rolloutPercentage,
            })
            if (problems.length > 0) return yield* invalid(problems.join(' '))

            const repository = yield* FeatureFlagRepository
            const existing = yield* repository.findByScope(
                input.key,
                scope.fields.scopeKind,
                scope.fields.scopeRef
            )
            if (existing !== null) {
                return yield* new FeatureFlagKeyTakenError({
                    key: input.key,
                    scopeKind: scope.fields.scopeKind,
                    scopeRef: scope.fields.scopeRef,
                })
            }

            const record = yield* repository.insert(
                {
                    key: input.key,
                    name: input.name,
                    description,
                    kind: input.kind,
                    value: input.value,
                    enabled: input.enabled ?? true,
                    scopeKind: scope.fields.scopeKind,
                    scopeRef: scope.fields.scopeRef,
                    projectId: scope.fields.projectId,
                    environmentId: scope.fields.environmentId,
                    serviceId: scope.fields.serviceId,
                    priority,
                    rolloutPercentage,
                    createdBy: userId,
                },
                {
                    action: 'created',
                    actorId: userId,
                    note: input.note ?? '',
                }
            )
            return toFeatureFlag(record)
        })
    }

    update(
        userId: string,
        id: string,
        input: FeatureFlagUpdateInput
    ): ReturnType<FeatureFlagServiceShape['update']> {
        return Effect.gen(function* () {
            const repository = yield* FeatureFlagRepository
            const current = yield* repository.findById(id)
            if (current === null) {
                return yield* new FeatureFlagNotFoundError({ flagId: id })
            }

            const scopeKind = input.scopeKind ?? current.scopeKind
            const projectId =
                input.projectId !== undefined
                    ? input.projectId
                    : scopeKind === 'project'
                      ? current.projectId
                      : null
            const environmentId =
                input.environmentId !== undefined
                    ? input.environmentId
                    : scopeKind === 'environment'
                      ? current.environmentId
                      : null
            const serviceId =
                input.serviceId !== undefined
                    ? input.serviceId
                    : scopeKind === 'service'
                      ? current.serviceId
                      : null
            const scope = resolveScope({
                scopeKind,
                projectId,
                environmentId,
                serviceId,
            })
            if (!scope.ok) return yield* invalid(scope.reason)

            const next: FeatureFlagRecord = {
                ...current,
                name: input.name ?? current.name,
                description: input.description ?? current.description,
                kind: input.kind ?? current.kind,
                value: input.value ?? current.value,
                enabled: input.enabled ?? current.enabled,
                scopeKind: scope.fields.scopeKind,
                scopeRef: scope.fields.scopeRef,
                projectId: scope.fields.projectId,
                environmentId: scope.fields.environmentId,
                serviceId: scope.fields.serviceId,
                priority: input.priority ?? current.priority,
                rolloutPercentage:
                    input.rolloutPercentage ?? current.rolloutPercentage,
            }

            const problems = validateFeatureFlagFields({
                key: current.key,
                name: next.name,
                description: next.description,
                kind: next.kind,
                value: next.value,
                priority: next.priority,
                rolloutPercentage: next.rolloutPercentage,
            })
            if (problems.length > 0) return yield* invalid(problems.join(' '))

            if (
                next.scopeKind !== current.scopeKind ||
                next.scopeRef !== current.scopeRef
            ) {
                const existing = yield* repository.findByScope(
                    current.key,
                    next.scopeKind,
                    next.scopeRef
                )
                if (existing !== null && existing.id !== id) {
                    return yield* new FeatureFlagKeyTakenError({
                        key: current.key,
                        scopeKind: next.scopeKind,
                        scopeRef: next.scopeRef,
                    })
                }
            }

            const updated = yield* repository.update(
                id,
                {
                    name: next.name,
                    description: next.description,
                    kind: next.kind,
                    value: next.value,
                    enabled: next.enabled,
                    scopeKind: next.scopeKind,
                    scopeRef: next.scopeRef,
                    projectId: next.projectId,
                    environmentId: next.environmentId,
                    serviceId: next.serviceId,
                    priority: next.priority,
                    rolloutPercentage: next.rolloutPercentage,
                    updatedBy: userId,
                },
                input.rowVersion,
                {
                    action: eventActionFor(current, next),
                    actorId: userId,
                    note: input.note ?? '',
                }
            )
            if (updated === null) {
                return yield* new FeatureFlagStaleError({
                    expectedRowVersion: input.rowVersion,
                })
            }
            return toFeatureFlag(updated)
        })
    }

    remove(
        userId: string,
        id: string,
        input: FeatureFlagDeleteInput
    ): ReturnType<FeatureFlagServiceShape['remove']> {
        return Effect.gen(function* () {
            const repository = yield* FeatureFlagRepository
            const current = yield* repository.findById(id)
            if (current === null) {
                return yield* new FeatureFlagNotFoundError({ flagId: id })
            }
            const deleted = yield* repository.remove(id, input.rowVersion, {
                action: 'deleted',
                actorId: userId,
                note: input.note ?? '',
            })
            if (!deleted) {
                return yield* new FeatureFlagStaleError({
                    expectedRowVersion: input.rowVersion,
                })
            }
            return { deleted: true }
        })
    }

    evaluate(
        key: string,
        context: FeatureFlagEvaluationContext,
        fallback: FeatureFlagValue
    ): ReturnType<FeatureFlagServiceShape['evaluate']> {
        return Effect.gen(function* () {
            const repository = yield* FeatureFlagRepository
            const records = yield* repository.findByKey(key)
            return evaluateFeatureFlag(
                records.map(toFeatureFlagCandidate),
                {
                    organizationId: currentOrganizationId(),
                    ...(context.projectId === undefined
                        ? {}
                        : { projectId: context.projectId }),
                    ...(context.environmentId === undefined
                        ? {}
                        : { environmentId: context.environmentId }),
                    ...(context.serviceId === undefined
                        ? {}
                        : { serviceId: context.serviceId }),
                    ...(context.subjectId === undefined
                        ? {}
                        : { subjectId: context.subjectId }),
                },
                fallback,
                key
            )
        })
    }

    events(flagId: string): ReturnType<FeatureFlagServiceShape['events']> {
        return Effect.gen(function* () {
            const repository = yield* FeatureFlagRepository
            const records = yield* repository.listEvents(flagId)
            return {
                events: records.map(toFeatureFlagEvent),
                generatedAt: new Date().toISOString(),
            }
        })
    }
}

export class FeatureFlagService extends Context.Service<
    FeatureFlagService,
    FeatureFlagServiceShape
>()('bff/FeatureFlagService') {
    static readonly live = FeatureFlagServiceImpl
}
