import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import {
    staleDeploymentJobConflict,
    type DeploymentJobAttempt,
    type DeploymentJobCancelInput,
    type DeploymentJobClaimInput,
    type DeploymentJobCompleteLedgerInput,
    type DeploymentJobExpireInput,
    type DeploymentJobFailLedgerInput,
    type DeploymentJobHeartbeatLedgerInput,
    type DeploymentJobLedgerShape,
} from '../deployment-job-ledger/deployment-job-ledger'

const LIVE_STATUSES: readonly DeploymentJobAttempt['status'][] = [
    'queued',
    'claimed',
    'running',
]

const HELD_STATUSES: readonly DeploymentJobAttempt['status'][] = [
    'claimed',
    'running',
]

/**
 * The attempt ledger over a map, for unit specs that exercise the lifecycle or a
 * future reader without a database. It follows the Postgres rules exactly:
 * one row per attempt key, a new claim closes a superseded live attempt, and a
 * terminal write is guarded by `(status, lock_token)` and fails with the same
 * typed `DeploymentJobConflict`.
 */
export class InMemoryDeploymentJobLedger implements DeploymentJobLedgerShape {
    private readonly attempts = new Map<string, DeploymentJobAttempt>()

    private held(
        queueJobId: string,
        lockToken: string
    ): DeploymentJobAttempt | undefined {
        return [...this.attempts.values()].find(
            (attempt) =>
                attempt.queueJobId === queueJobId &&
                attempt.lockToken === lockToken &&
                HELD_STATUSES.includes(attempt.status)
        )
    }

    claim(
        input: DeploymentJobClaimInput
    ): ReturnType<DeploymentJobLedgerShape['claim']> {
        return Effect.sync(() => {
            const attemptKey = `${input.idempotencyKey}:${String(input.attempt)}:${input.lockToken}`
            const existing = [...this.attempts.values()].find(
                (attempt) => attempt.attemptKey === attemptKey
            )
            if (existing !== undefined) return existing

            const now = new Date().toISOString()
            for (const [id, attempt] of this.attempts) {
                if (
                    attempt.queueJobId !== input.queueJobId ||
                    !HELD_STATUSES.includes(attempt.status)
                )
                    continue
                this.attempts.set(id, {
                    ...attempt,
                    status: 'expired',
                    outcome: 'expired',
                    error: 'A newer claim superseded this attempt before it was reaped',
                    completedAt: now,
                    updatedAt: now,
                })
            }

            const attempt: DeploymentJobAttempt = {
                id: randomUUID(),
                deploymentId: input.deploymentId,
                queueJobId: input.queueJobId,
                idempotencyKey: input.idempotencyKey,
                attemptKey,
                type: input.type,
                status: 'claimed',
                leaseOwner: input.leaseOwner,
                lockToken: input.lockToken,
                attempt: input.attempt,
                maxAttempts: input.maxAttempts,
                availableAt: input.availableAt,
                heartbeatAt: null,
                leaseExpiresAt: input.leaseExpiresAt ?? null,
                startedAt: now,
                completedAt: null,
                outcome: null,
                error: null,
                metadata: input.metadata ?? null,
                createdAt: now,
                updatedAt: now,
            }
            this.attempts.set(attempt.id, attempt)
            return attempt
        })
    }

    heartbeat(
        input: DeploymentJobHeartbeatLedgerInput
    ): ReturnType<DeploymentJobLedgerShape['heartbeat']> {
        return Effect.sync(() => {
            const attempt = this.held(input.queueJobId, input.lockToken)
            if (
                attempt === undefined ||
                attempt.leaseOwner !== input.leaseOwner
            )
                return null
            const now = input.heartbeatAt ?? new Date().toISOString()
            const updated: DeploymentJobAttempt = {
                ...attempt,
                status: 'running',
                heartbeatAt: now,
                leaseExpiresAt:
                    input.leaseExpiresAt === undefined
                        ? attempt.leaseExpiresAt
                        : input.leaseExpiresAt,
                updatedAt: now,
            }
            this.attempts.set(updated.id, updated)
            return updated
        })
    }

    complete(
        input: DeploymentJobCompleteLedgerInput
    ): ReturnType<DeploymentJobLedgerShape['complete']> {
        return Effect.suspend(() => {
            const attempt = this.held(input.queueJobId, input.lockToken)
            if (attempt === undefined)
                return Effect.fail(
                    staleDeploymentJobConflict(
                        input.queueJobId,
                        input.lockToken
                    )
                )
            const now = input.completedAt ?? new Date().toISOString()
            const updated: DeploymentJobAttempt = {
                ...attempt,
                status: 'succeeded',
                heartbeatAt: now,
                completedAt: now,
                outcome: input.outcome ?? 'succeeded',
                error: null,
                metadata:
                    input.result === undefined
                        ? attempt.metadata
                        : { ...(attempt.metadata ?? {}), result: input.result },
                updatedAt: now,
            }
            this.attempts.set(updated.id, updated)
            return Effect.succeed(updated)
        })
    }

    fail(
        input: DeploymentJobFailLedgerInput
    ): ReturnType<DeploymentJobLedgerShape['fail']> {
        return Effect.suspend(() => {
            const attempt = this.held(input.queueJobId, input.lockToken)
            if (attempt === undefined)
                return Effect.fail(
                    staleDeploymentJobConflict(
                        input.queueJobId,
                        input.lockToken
                    )
                )
            const now = input.completedAt ?? new Date().toISOString()
            const updated: DeploymentJobAttempt = {
                ...attempt,
                status: 'failed',
                heartbeatAt: now,
                completedAt: now,
                outcome: input.outcome ?? 'failed',
                error: input.error,
                updatedAt: now,
            }
            this.attempts.set(updated.id, updated)
            return Effect.succeed(updated)
        })
    }

    cancel(
        input: DeploymentJobCancelInput
    ): ReturnType<DeploymentJobLedgerShape['cancel']> {
        return Effect.sync(() => {
            if (
                input.queueJobId === undefined &&
                input.deploymentId === undefined
            )
                return 0
            const now = input.cancelledAt ?? new Date().toISOString()
            let cancelled = 0
            for (const [id, attempt] of this.attempts) {
                if (!LIVE_STATUSES.includes(attempt.status)) continue
                if (
                    input.queueJobId !== undefined &&
                    attempt.queueJobId !== input.queueJobId
                )
                    continue
                if (
                    input.deploymentId !== undefined &&
                    attempt.deploymentId !== input.deploymentId
                )
                    continue
                this.attempts.set(id, {
                    ...attempt,
                    status: 'cancelled',
                    outcome: 'cancelled',
                    error: input.reason,
                    completedAt: now,
                    updatedAt: now,
                })
                cancelled += 1
            }
            return cancelled
        })
    }

    expire(
        input: DeploymentJobExpireInput
    ): ReturnType<DeploymentJobLedgerShape['expire']> {
        return Effect.sync(() => {
            if (
                input.queueJobId === undefined &&
                input.deploymentId === undefined
            )
                return 0
            const at = input.at ?? new Date().toISOString()
            const atMs = new Date(at).getTime()
            let expired = 0
            for (const [id, attempt] of this.attempts) {
                if (!LIVE_STATUSES.includes(attempt.status)) continue
                if (attempt.leaseExpiresAt === null) continue
                if (new Date(attempt.leaseExpiresAt).getTime() > atMs) continue
                if (
                    input.queueJobId !== undefined &&
                    attempt.queueJobId !== input.queueJobId
                )
                    continue
                if (
                    input.deploymentId !== undefined &&
                    attempt.deploymentId !== input.deploymentId
                )
                    continue
                this.attempts.set(id, {
                    ...attempt,
                    status: 'expired',
                    outcome: 'expired',
                    error:
                        input.reason ??
                        'Execution lease expired; the worker is gone and the attempt is closed',
                    completedAt: at,
                    updatedAt: at,
                })
                expired += 1
            }
            return expired
        })
    }

    listForDeployment(
        deploymentId: string
    ): ReturnType<DeploymentJobLedgerShape['listForDeployment']> {
        return Effect.sync(() =>
            [...this.attempts.values()]
                .filter((attempt) => attempt.deploymentId === deploymentId)
                .sort(
                    (a, b) =>
                        a.createdAt.localeCompare(b.createdAt) ||
                        a.attempt - b.attempt
                )
        )
    }
}
