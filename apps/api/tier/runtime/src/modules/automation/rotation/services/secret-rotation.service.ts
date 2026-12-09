import { Context, Effect } from 'effect'

import type {
    SecretLease as SecretLeaseView,
    SecretRotationHealth,
    SecretRotationPolicy as SecretRotationPolicyView,
    SecretRotationPolicyCreate,
    SecretRotationPolicyUpdate,
    SecretRotationRun as SecretRotationRunView,
} from '@deployer/runtime-contracts/modules/secret-rotation'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import {
    nextRotationAt,
    parseRotationTarget,
    unsupportedKindReason,
} from '../rotation.rules'
import {
    SecretRotationRepository,
    type SecretLease,
    type SecretRotationPolicy,
    type SecretRotationRun,
} from '../repositories/secret-rotation.repository'

import {
    SecretRotationEngine,
    type SecretRotationEngineDeps,
} from './secret-rotation-engine.service'

export type SecretRotationServiceDeps =
    | SecretRotationEngine
    | SecretRotationEngineDeps
    | SecretRotationRepository
    | RuntimeDb
    | RuntimeDatabasePort

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

const toPolicyView = (
    policy: SecretRotationPolicy
): SecretRotationPolicyView => ({
    id: policy.id,
    organizationId: policy.organizationId,
    name: policy.name,
    targetKind: policy.targetKind,
    targetRef: policy.targetRef,
    intervalSeconds: policy.intervalSeconds,
    leaseTtlSeconds: policy.leaseTtlSeconds,
    status: policy.status,
    enabled: policy.enabled,
    lastRotatedAt: iso(policy.lastRotatedAt),
    nextRotationAt: iso(policy.nextRotationAt),
    lastOutcome: policy.lastOutcome,
    unsupportedReason: policy.unsupportedReason,
    createdBy: policy.createdBy,
    createdAt: policy.createdAt.toISOString(),
    updatedAt: policy.updatedAt.toISOString(),
    rowVersion: policy.rowVersion,
})

const toLeaseView = (lease: SecretLease): SecretLeaseView => ({
    id: lease.id,
    policyId: lease.policyId,
    organizationId: lease.organizationId,
    targetKind: lease.targetKind,
    status: lease.status,
    issuedAt: lease.issuedAt.toISOString(),
    expiresAt: lease.expiresAt.toISOString(),
    rotatedAt: iso(lease.rotatedAt),
    revokedAt: iso(lease.revokedAt),
    lastError: lease.lastError,
    hasCredential: lease.hasCredential,
    revealedAt: iso(lease.revealedAt),
    createdAt: lease.createdAt.toISOString(),
})

const toRunView = (run: SecretRotationRun): SecretRotationRunView => ({
    id: run.id,
    policyId: run.policyId,
    leaseId: run.leaseId,
    status: run.status,
    attempt: run.attempt,
    startedAt: run.startedAt.toISOString(),
    finishedAt: iso(run.finishedAt),
    error: run.error,
    detail: run.detail,
    createdAt: run.createdAt.toISOString(),
})

export type SecretRotationServiceShape = {
    readonly listPolicies: (input: {
        readonly targetKind?:
            | 'environment_variable'
            | 'managed_database_user'
            | 'api_key'
            | 'provider_credential'
        readonly status?: 'active' | 'paused' | 'unsupported'
        readonly limit: number
        readonly offset: number
    }) => Effect.Effect<
        { readonly data: SecretRotationPolicyView[]; readonly total: number },
        RuntimeConflict,
        SecretRotationServiceDeps
    >
    readonly getPolicy: (
        id: string
    ) => Effect.Effect<
        SecretRotationPolicyView,
        RuntimeNotFound | RuntimeConflict,
        SecretRotationRepository | RuntimeDb | RuntimeDatabasePort
    >
    readonly createPolicy: (
        input: SecretRotationPolicyCreate,
        actorId: string | null,
        now: Date
    ) => Effect.Effect<
        SecretRotationPolicyView,
        RuntimeInvalid | RuntimeConflict,
        SecretRotationRepository | RuntimeDb | RuntimeDatabasePort
    >
    readonly updatePolicy: (
        id: string,
        input: SecretRotationPolicyUpdate,
        now: Date
    ) => Effect.Effect<
        SecretRotationPolicyView,
        RuntimeNotFound | RuntimeConflict | RuntimeInvalid,
        SecretRotationRepository | RuntimeDb | RuntimeDatabasePort
    >
    readonly deletePolicy: (
        id: string,
        now: Date
    ) => Effect.Effect<
        { readonly deleted: true },
        RuntimeNotFound | RuntimeConflict,
        SecretRotationRepository | RuntimeDb | RuntimeDatabasePort
    >
    readonly rotateNow: (
        id: string,
        actorId: string | null,
        now: Date
    ) => Effect.Effect<
        SecretRotationRunView,
        RuntimeNotFound | RuntimeConflict,
        SecretRotationServiceDeps
    >
    readonly listRuns: (
        id: string,
        limit: number
    ) => Effect.Effect<
        { readonly data: SecretRotationRunView[] },
        RuntimeNotFound | RuntimeConflict,
        SecretRotationRepository | RuntimeDb | RuntimeDatabasePort
    >
    readonly listLeases: (
        id: string,
        limit: number
    ) => Effect.Effect<
        { readonly data: SecretLeaseView[] },
        RuntimeNotFound | RuntimeConflict,
        SecretRotationRepository | RuntimeDb | RuntimeDatabasePort
    >
    readonly health: (
        now: Date
    ) => Effect.Effect<SecretRotationHealth, never, SecretRotationServiceDeps>
    /** One-time reveal; the caller must be a platform admin. */
    readonly revealLease: (
        leaseId: string,
        actorId: string,
        now: Date
    ) => Effect.Effect<
        {
            readonly leaseId: string
            readonly credential: string
            readonly revealedAt: string
        },
        RuntimeNotFound | RuntimeConflict | RuntimeInvalid,
        SecretRotationRepository | RuntimeDb | RuntimeDatabasePort
    >
}

/**
 * Policy management and the rotation surface.
 *
 * The service owns the RULES a run does not: target validation, the optimistic
 * version check, pause/re-enable, the unsupported terminal state, and the
 * one-time reveal. It never touches Drizzle (the repository does) and never
 * logs a credential.
 */
export class SecretRotationService extends Context.Service<
    SecretRotationService,
    SecretRotationServiceShape
>()('runtime/SecretRotationService') {
    static readonly live = class SecretRotationServiceImpl implements SecretRotationServiceShape {
        listPolicies(
            input: Parameters<SecretRotationServiceShape['listPolicies']>[0]
        ): ReturnType<SecretRotationServiceShape['listPolicies']> {
            return Effect.gen(function* () {
                const repository = yield* SecretRotationRepository
                const page = yield* repository.listPolicies(input)
                return {
                    data: page.data.map(toPolicyView),
                    total: page.total,
                }
            })
        }

        getPolicy(
            id: string
        ): ReturnType<SecretRotationServiceShape['getPolicy']> {
            return Effect.gen(function* () {
                const repository = yield* SecretRotationRepository
                const policy = yield* repository.findPolicyById(id)
                if (policy === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Rotation policy "${id}" was not found`,
                        })
                    )
                }
                return toPolicyView(policy)
            })
        }

        createPolicy(
            input: SecretRotationPolicyCreate,
            actorId: string | null,
            now: Date
        ): ReturnType<SecretRotationServiceShape['createPolicy']> {
            return Effect.gen(function* () {
                const repository = yield* SecretRotationRepository
                const parsed = parseRotationTarget(
                    input.targetKind,
                    input.targetRef
                )
                if (!parsed.ok) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({ reason: parsed.reason })
                    )
                }
                const unsupported = unsupportedKindReason(input.targetKind)
                const organizationId = currentOrganizationId()
                const enabled = input.enabled ?? true
                const policy = yield* repository.createPolicy({
                    organizationId,
                    name: input.name,
                    targetKind: input.targetKind,
                    targetRef: input.targetRef,
                    intervalSeconds: input.intervalSeconds,
                    leaseTtlSeconds: input.leaseTtlSeconds ?? 0,
                    status:
                        unsupported === null
                            ? enabled
                                ? 'active'
                                : 'paused'
                            : 'unsupported',
                    enabled,
                    // An unsupported policy is never due: clearing the column is
                    // what keeps it out of the retry loop.
                    nextRotationAt:
                        unsupported === null
                            ? nextRotationAt(now, input.intervalSeconds)
                            : null,
                    unsupportedReason: unsupported,
                    createdBy: actorId,
                })

                if (unsupported !== null) {
                    // The ledger answers "why is this not rotating?" from the
                    // first moment, not only after an operator clicks run-now.
                    const created = yield* repository.startRun({
                        policyId: policy.id,
                        attempt: 1,
                        detail: {
                            trigger: 'policy_created',
                            targetKind: policy.targetKind,
                        },
                    })
                    yield* repository.finishRun(created.id, {
                        status: 'unsupported',
                        error: unsupported,
                        detail: { retry: false, notified: false },
                    })
                }

                return toPolicyView(policy)
            })
        }

        updatePolicy(
            id: string,
            input: SecretRotationPolicyUpdate,
            now: Date
        ): ReturnType<SecretRotationServiceShape['updatePolicy']> {
            return Effect.gen(function* () {
                const repository = yield* SecretRotationRepository
                const current = yield* repository.findPolicyById(id)
                if (current === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Rotation policy "${id}" was not found`,
                        })
                    )
                }
                if (current.rowVersion !== input.rowVersion) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `Rotation policy "${id}" changed since it was read (expected version ${String(current.rowVersion)})`,
                        })
                    )
                }

                const intervalChanged =
                    input.intervalSeconds !== undefined &&
                    input.intervalSeconds !== current.intervalSeconds
                const enabling = input.enabled === true && !current.enabled

                // An unsupported policy never comes back by flipping `enabled`:
                // its adapter still does not exist. Only a new policy does.
                const status =
                    current.status === 'unsupported'
                        ? 'unsupported'
                        : input.enabled === false
                          ? 'paused'
                          : input.enabled === true
                            ? 'active'
                            : current.status

                const next =
                    current.status === 'unsupported'
                        ? null
                        : intervalChanged || enabling
                          ? nextRotationAt(
                                now,
                                input.intervalSeconds ?? current.intervalSeconds
                            )
                          : undefined

                const updated = yield* repository.updatePolicy(
                    id,
                    input.rowVersion,
                    {
                        ...(input.name === undefined
                            ? {}
                            : { name: input.name }),
                        ...(input.intervalSeconds === undefined
                            ? {}
                            : { intervalSeconds: input.intervalSeconds }),
                        ...(input.leaseTtlSeconds === undefined
                            ? {}
                            : { leaseTtlSeconds: input.leaseTtlSeconds }),
                        ...(input.enabled === undefined
                            ? {}
                            : { enabled: input.enabled }),
                        ...(status === current.status ? {} : { status }),
                        ...(next === undefined ? {} : { nextRotationAt: next }),
                    }
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `Rotation policy "${id}" changed while it was being written`,
                        })
                    )
                }
                return toPolicyView(updated)
            })
        }

        deletePolicy(
            id: string,
            now: Date
        ): ReturnType<SecretRotationServiceShape['deletePolicy']> {
            return Effect.gen(function* () {
                const repository = yield* SecretRotationRepository
                const current = yield* repository.findPolicyById(id)
                if (current === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Rotation policy "${id}" was not found`,
                        })
                    )
                }
                // Revoke before the row disappears: a live credential must stop
                // being treated as current at the same moment the policy does.
                yield* repository.revokeLeasesForPolicy(id, now)
                const removed = yield* repository.deletePolicy(id)
                if (removed === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `Rotation policy "${id}" was removed by another writer`,
                        })
                    )
                }
                return { deleted: true as const }
            })
        }

        rotateNow(
            id: string,
            actorId: string | null,
            now: Date
        ): ReturnType<SecretRotationServiceShape['rotateNow']> {
            return Effect.gen({ self: this }, function* () {
                const engine = yield* SecretRotationEngine
                yield* this.getPolicy(id)
                const run = yield* engine.rotatePolicy(id, {
                    trigger: 'manual',
                    now,
                    actorId,
                })
                if (run === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `Rotation policy "${id}" is not runnable (disabled or not active)`,
                        })
                    )
                }
                return toRunView(run)
            })
        }

        listRuns(
            id: string,
            limit: number
        ): ReturnType<SecretRotationServiceShape['listRuns']> {
            return Effect.gen(function* () {
                const repository = yield* SecretRotationRepository
                const policy = yield* repository.findPolicyById(id)
                if (policy === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Rotation policy "${id}" was not found`,
                        })
                    )
                }
                const runs = yield* repository.listRuns(id, limit)
                return { data: runs.map(toRunView) }
            })
        }

        listLeases(
            id: string,
            limit: number
        ): ReturnType<SecretRotationServiceShape['listLeases']> {
            return Effect.gen(function* () {
                const repository = yield* SecretRotationRepository
                const policy = yield* repository.findPolicyById(id)
                if (policy === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Rotation policy "${id}" was not found`,
                        })
                    )
                }
                const leases = yield* repository.listLeases(id, limit)
                return { data: leases.map(toLeaseView) }
            })
        }

        health(now: Date): ReturnType<SecretRotationServiceShape['health']> {
            return Effect.gen(function* () {
                const engine = yield* SecretRotationEngine
                const view = yield* engine.health(now)
                return {
                    status: view.decision.status,
                    reason: view.decision.reason,
                    leaseOwner: view.state?.leaseOwner ?? null,
                    leaseExpiresAt: iso(view.state?.leaseExpiresAt ?? null),
                    lastTickAt: iso(view.state?.lastTickAt ?? null),
                    lastSuccessAt: iso(view.state?.lastSuccessAt ?? null),
                    lastError: view.state?.lastError ?? null,
                    graceSeconds: view.graceSeconds,
                    overduePolicies: view.overduePolicies,
                    stalePolicies: view.stalePolicies,
                }
            })
        }

        revealLease(
            leaseId: string,
            actorId: string,
            now: Date
        ): ReturnType<SecretRotationServiceShape['revealLease']> {
            return Effect.gen(function* () {
                const repository = yield* SecretRotationRepository
                const lease = yield* repository.findLeaseById(leaseId)
                if (lease === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Rotation lease "${leaseId}" was not found`,
                        })
                    )
                }
                if (lease.revealedAt !== null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'This lease credential was already revealed; a second reveal is refused',
                        })
                    )
                }
                if (!lease.hasCredential) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'This lease carries no one-time credential; the owner stores its value',
                        })
                    )
                }

                const revealed = yield* repository.revealLease(leaseId, now)
                if (!revealed.ok) {
                    if (revealed.reason === 'already_revealed') {
                        return yield* Effect.fail(
                            new RuntimeConflict({
                                reason: 'This lease credential was already revealed; a second reveal is refused',
                            })
                        )
                    }
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Rotation lease "${leaseId}" has no credential to reveal`,
                        })
                    )
                }

                // The audit row is a run-row event, not a rotation attempt: it
                // stays in the same ledger without inventing a second table.
                yield* repository
                    .recordLeaseEvent({
                        policyId: lease.policyId,
                        leaseId,
                        detail: {
                            event: 'credential_revealed',
                            actorId,
                            revealedAt: revealed.revealedAt.toISOString(),
                        },
                    })
                    .pipe(Effect.ignore)

                return {
                    leaseId,
                    credential: revealed.credential,
                    revealedAt: revealed.revealedAt.toISOString(),
                }
            })
        }
    }
}
