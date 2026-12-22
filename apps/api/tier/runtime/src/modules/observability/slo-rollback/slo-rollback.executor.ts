import { Context, Effect } from 'effect'

import type { PlatformRole } from '@deployer/auth'

import { SloRollbackDeploymentPort } from './slo-rollback.ports'

export type SloRollbackReplayInput = {
    readonly fromDeploymentId: string
    readonly targetDeploymentId: string
    readonly reason: string
}

export type SloRollbackReplayResult =
    | {
          readonly ok: true
          readonly rollbackDeploymentId: string
      }
    | {
          readonly ok: false
          readonly status: 'rollback_refused' | 'rollback_failed'
          readonly reason: string
      }

export type SloRollbackExecutorShape = {
    /**
     * Replay the prior successful deployment through the existing runtime
     * rollback path. Never throws: a refusal or upstream failure is returned so
     * the caller persists the honest ledger outcome.
     */
    readonly replay: (
        input: SloRollbackReplayInput
    ) => Effect.Effect<
        SloRollbackReplayResult,
        never,
        SloRollbackDeploymentPort
    >
}

function causeText(cause: unknown): string {
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 1000)
    }
    if (typeof cause === 'object' && cause !== null) {
        const record = cause as {
            readonly message?: unknown
            readonly reason?: unknown
            readonly _tag?: unknown
        }
        if (typeof record.reason === 'string' && record.reason.length > 0) {
            return record.reason.slice(0, 1000)
        }
        if (typeof record.message === 'string' && record.message.length > 0) {
            return record.message.slice(0, 1000)
        }
        if (typeof record._tag === 'string') return record._tag
    }
    return String(cause).slice(0, 1000)
}

function isTypedRefusal(cause: unknown): boolean {
    if (typeof cause !== 'object' || cause === null) return false
    const record = cause as {
        readonly kind?: unknown
        readonly _tag?: unknown
    }
    if (
        record.kind === 'validation' ||
        record.kind === 'conflict' ||
        record.kind === 'not_found' ||
        record.kind === 'forbidden'
    ) {
        return true
    }
    return (
        record._tag === 'RuntimeConflict' ||
        record._tag === 'RuntimeNotFound' ||
        record._tag === 'RuntimeInvalid' ||
        record._tag === 'RuntimeForbidden' ||
        record._tag === 'DeploymentRefused'
    )
}

/**
 * Adapter over `DeploymentService.rollbackDeployment`.
 *
 * The caller is a system auto-rollback with no session, so userId is null and
 * the deployment access gate runs with platform operator authority (the same
 * pattern as runbook rollbacks). The target must be a prior successful
 * deployment; `rollbackDeployment` copies its sealed release manifest.
 */
export class SloRollbackExecutor extends Context.Service<
    SloRollbackExecutor,
    SloRollbackExecutorShape
>()('runtime/SloRollbackExecutor') {
    static readonly live = class SloRollbackExecutorImpl implements SloRollbackExecutorShape {
        replay(
            input: SloRollbackReplayInput
        ): ReturnType<SloRollbackExecutorShape['replay']> {
            return Effect.gen({ self: this }, function* () {
                const deployments = yield* SloRollbackDeploymentPort
                const outcome = yield* deployments
                    .rollbackDeployment(
                        input.fromDeploymentId,
                        input.targetDeploymentId,
                        null,
                        input.reason,
                        'operator' satisfies PlatformRole
                    )
                    .pipe(Effect.result)
                if (outcome._tag === 'Failure') {
                    return {
                        ok: false,
                        status: isTypedRefusal(outcome.failure)
                            ? 'rollback_refused'
                            : 'rollback_failed',
                        reason: causeText(outcome.failure),
                    }
                }
                return { ok: true, rollbackDeploymentId: outcome.success.id }
            })
        }
    }
}
