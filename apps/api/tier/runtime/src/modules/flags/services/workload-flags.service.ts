import { Context, Effect } from 'effect'

import type {
    RuntimeWorkloadFlagEvaluation,
    RuntimeWorkloadFlagsEvaluations,
} from '@deployer/runtime-contracts'
import {
    evaluateFeatureFlag,
    type FeatureFlagCandidate,
    type FeatureFlagEvaluation,
    type FeatureFlagEvaluationContext,
    type FeatureFlagValue,
} from '@deployer/schema/global/platform/feature-flag'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { RuntimeForbidden, RuntimeNotFound } from '../../../core/runtime.errors'
import { WorkloadFeatureFlagStore } from '../repositories/workload-feature-flag.store'

/**
 * Workload-facing read-only feature-flag evaluation.
 *
 * ── FALLBACK SELECTION WITHOUT A FALLBACK INPUT ─────────────────────────────
 * The workload endpoint asks "what does this flag evaluate to for me?" and has no
 * caller-supplied fallback. The pure schema evaluator requires one, and refuses a
 * kind mismatch instead of coercing. To keep ranking, kill switches, rollouts and
 * unknown/mismatch reasons entirely in the evaluator, each key is tried with one
 * fallback of every stored kind in order: `false`, `''`, `0`, `{}`. The first
 * result whose reason is not `kind_mismatch` is returned; if every trial says
 * `kind_mismatch` the first trial is returned. This yields an honest value:
 * `matched` carries the stored value, while `unknown`, `disabled` and
 * `rollout_excluded` carry the chosen fallback, with flagId/scopeKind from the
 * evaluator's winner. No ranking or coercion is duplicated here.
 *
 * ── WHAT COMES FROM THE TOKEN ───────────────────────────────────────────────
 * `projectId`, `serviceId` and `environment` come only from the verified workload
 * principal. Query input can only narrow keys and supply a rollout subjectId.
 * The organization is resolved from the project id, and project/service ownership
 * is re-checked against the database before any flag is read.
 */

const TRIAL_FALLBACKS: readonly FeatureFlagValue[] = [false, '', 0, {}]

export type EvaluateForWorkloadInput = {
    readonly projectId: string
    readonly serviceId: string
    readonly environment?: string
    readonly subjectId?: string
    /** Comma-separated keys; absent means every flag key in the organization. */
    readonly keys?: string
}

export type WorkloadFlagsServiceShape = {
    readonly evaluateForWorkload: (
        input: EvaluateForWorkloadInput
    ) => Effect.Effect<
        RuntimeWorkloadFlagsEvaluations,
        unknown,
        WorkloadFeatureFlagStore | DatabasePort
    >
}

function parseRequestedKeys(raw: string | undefined): string[] | null {
    if (raw === undefined) return null
    const seen = new Set<string>()
    const keys: string[] = []
    for (const part of raw.split(',')) {
        const key = part.trim()
        if (key.length === 0 || seen.has(key)) continue
        seen.add(key)
        keys.push(key)
    }
    return keys
}

function groupCandidates(
    candidates: readonly FeatureFlagCandidate[]
): Map<string, FeatureFlagCandidate[]> {
    const byKey = new Map<string, FeatureFlagCandidate[]>()
    for (const candidate of candidates) {
        const list = byKey.get(candidate.key)
        if (list === undefined) {
            byKey.set(candidate.key, [candidate])
        } else {
            list.push(candidate)
        }
    }
    return byKey
}

function evaluateWithFallback(
    candidates: readonly FeatureFlagCandidate[],
    context: FeatureFlagEvaluationContext,
    key: string
): FeatureFlagEvaluation<FeatureFlagValue> {
    let first: FeatureFlagEvaluation<FeatureFlagValue> | null = null
    for (const fallback of TRIAL_FALLBACKS) {
        const result = evaluateFeatureFlag(candidates, context, fallback, key)
        first ??= result
        if (result.reason !== 'kind_mismatch') return result
    }
    return first ?? evaluateFeatureFlag(candidates, context, false, key)
}

const toContractEvaluation = (
    key: string,
    evaluation: FeatureFlagEvaluation<FeatureFlagValue>
): RuntimeWorkloadFlagEvaluation => ({
    key,
    value: evaluation.value,
    kind: evaluation.kind,
    source: evaluation.source,
    reason: evaluation.reason,
    flagId: evaluation.flagId,
    scopeKind: evaluation.scopeKind,
})

export class WorkloadFlagsService extends Context.Service<
    WorkloadFlagsService,
    WorkloadFlagsServiceShape
>()('runtime/WorkloadFlagsService') {
    static readonly live = class WorkloadFlagsServiceImpl implements WorkloadFlagsServiceShape {
        evaluateForWorkload(
            input: EvaluateForWorkloadInput
        ): ReturnType<WorkloadFlagsServiceShape['evaluateForWorkload']> {
            return Effect.gen(function* () {
                if (input.projectId.trim() === '') {
                    return yield* Effect.fail(
                        new RuntimeForbidden({
                            reason: 'The workload token does not identify a project.',
                        })
                    )
                }
                const store = yield* WorkloadFeatureFlagStore
                const organizationId = yield* store.findProjectOrganization(
                    input.projectId
                )
                if (organizationId === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Project '${input.projectId}' not found`,
                        })
                    )
                }
                const belongs = yield* store.serviceBelongsToProject(
                    input.projectId,
                    input.serviceId
                )
                if (!belongs) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Service '${input.serviceId}' not found`,
                        })
                    )
                }

                const environment = input.environment?.trim() ?? ''
                const environmentId =
                    environment === ''
                        ? null
                        : yield* store.findEnvironmentId(
                              input.projectId,
                              environment
                          )

                const requested = parseRequestedKeys(input.keys)
                const keys =
                    requested ??
                    [...(yield* store.listFlagKeys(organizationId))].sort()
                const generatedAt = new Date().toISOString()
                if (keys.length === 0) {
                    return { evaluations: [], generatedAt }
                }

                const candidates = yield* store.findFlagCandidates(
                    organizationId,
                    requested ?? undefined
                )
                const byKey = groupCandidates(candidates)
                const context: FeatureFlagEvaluationContext = {
                    organizationId,
                    projectId: input.projectId,
                    serviceId: input.serviceId,
                    ...(environmentId === null ? {} : { environmentId }),
                    ...(input.subjectId === undefined
                        ? {}
                        : { subjectId: input.subjectId }),
                }
                const evaluations = keys.map((key) =>
                    toContractEvaluation(
                        key,
                        evaluateWithFallback(byKey.get(key) ?? [], context, key)
                    )
                )
                return { evaluations, generatedAt }
            })
        }
    }
}
