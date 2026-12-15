import { Context, Effect } from 'effect'

import type {
    SecretLease,
    SecretRotationHealth,
    SecretRotationPolicy,
    SecretRotationPolicyCreate,
    SecretRotationPolicyStatus,
    SecretRotationPolicyUpdate,
    SecretRotationReveal,
    SecretRotationRun,
    SecretRotationTargetKind,
} from '@deployer/bff-contracts/modules/secret-rotation/secret-rotation'
import { stepUpContract } from '@deployer/identity-contracts'
import { secretRotationContract as runtimeSecretRotationContract } from '@deployer/runtime-contracts/modules/secret-rotation'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import {
    PlatformAuditService,
    type PlatformAuditActor,
} from '../../platform-audit/services/platform-audit.service'
import { SecretRotationClientsPort } from '../secret-rotation.clients.port'
import {
    SecretRotationStepUpRequired,
    SecretRotationStepUpUnavailable,
} from '../secret-rotation.errors'

export type SecretRotationListQuery = {
    readonly targetKind?: SecretRotationTargetKind
    readonly status?: SecretRotationPolicyStatus
    readonly limit: number
    readonly offset: number
}

type AuditDeps = PlatformAuditService | PlatformAuditRepository | DatabasePort

export type SecretRotationServiceDeps = SecretRotationClientsPort | AuditDeps

function runtimeClient() {
    return Effect.gen(function* () {
        const clients = yield* SecretRotationClientsPort
        return clients.effectFor('runtime', runtimeSecretRotationContract)
    })
}

function recordPolicyAudit(
    actor: PlatformAuditActor,
    input: {
        readonly action:
            | 'secret_rotation.policy.created'
            | 'secret_rotation.policy.updated'
            | 'secret_rotation.policy.deleted'
            | 'secret_rotation.policy.rotated'
        readonly resourceId: string
        readonly summary: string
        readonly metadata: ReturnType<typeof requestAuditMetadata>
    }
): Effect.Effect<void, never, AuditDeps> {
    return Effect.gen(function* () {
        const audit = yield* PlatformAuditService
        yield* audit.recordQuietly({
            actorUserId: actor.userId,
            actorLabel: actor.label,
            action: input.action,
            resourceType: 'secret_rotation_policy',
            resourceId: input.resourceId,
            projectId: null,
            serviceId: null,
            summary: input.summary,
            metadata: input.metadata,
        })
    })
}

function recordRevealAudit(
    actor: PlatformAuditActor,
    leaseId: string
): Effect.Effect<void, never, AuditDeps> {
    return Effect.gen(function* () {
        const audit = yield* PlatformAuditService
        yield* audit.recordQuietly({
            actorUserId: actor.userId,
            actorLabel: actor.label,
            action: 'secret_rotation.lease.revealed',
            resourceType: 'secret_lease',
            resourceId: leaseId,
            projectId: null,
            serviceId: null,
            summary: 'Revealed the one-time credential of a secret lease',
            metadata: requestAuditMetadata(
                'POST',
                `/secret-rotation/leases/${leaseId}/reveal`,
                200
            ),
        })
    })
}

export type SecretRotationServiceShape = {
    readonly list: (
        query: SecretRotationListQuery
    ) => Effect.Effect<
        { readonly data: SecretRotationPolicy[]; readonly total: number },
        unknown,
        SecretRotationClientsPort
    >
    readonly create: (
        actor: PlatformAuditActor,
        input: SecretRotationPolicyCreate
    ) => Effect.Effect<SecretRotationPolicy, unknown, SecretRotationServiceDeps>
    readonly get: (
        policyId: string
    ) => Effect.Effect<SecretRotationPolicy, unknown, SecretRotationClientsPort>
    readonly update: (
        actor: PlatformAuditActor,
        policyId: string,
        input: SecretRotationPolicyUpdate
    ) => Effect.Effect<SecretRotationPolicy, unknown, SecretRotationServiceDeps>
    readonly remove: (
        actor: PlatformAuditActor,
        policyId: string
    ) => Effect.Effect<
        { readonly deleted: true },
        unknown,
        SecretRotationServiceDeps
    >
    readonly rotateNow: (
        actor: PlatformAuditActor,
        policyId: string
    ) => Effect.Effect<SecretRotationRun, unknown, SecretRotationServiceDeps>
    readonly runs: (
        policyId: string,
        limit: number
    ) => Effect.Effect<
        { readonly data: SecretRotationRun[] },
        unknown,
        SecretRotationClientsPort
    >
    readonly leases: (
        policyId: string,
        limit: number
    ) => Effect.Effect<
        { readonly data: SecretLease[] },
        unknown,
        SecretRotationClientsPort
    >
    readonly health: () => Effect.Effect<
        SecretRotationHealth,
        unknown,
        SecretRotationClientsPort
    >
    readonly reveal: (
        actor: PlatformAuditActor,
        leaseId: string
    ) => Effect.Effect<SecretRotationReveal, unknown, SecretRotationServiceDeps>
}

/**
 * The console's secret-rotation screen, forwarded to the runtime.
 *
 * The runtime owns every rotation rule, the scheduler lease, the run ledger and
 * the sealed one-time credential. The BFF forwards exact inputs and results,
 * gates a reveal on a critical (passkey) step-up, and records named audit events
 * without ever naming a credential, secret or raw `targetRef` value.
 */
class SecretRotationServiceImpl implements SecretRotationServiceShape {
    list(
        query: SecretRotationListQuery
    ): ReturnType<SecretRotationServiceShape['list']> {
        return Effect.gen(function* () {
            const runtime = yield* runtimeClient()
            return yield* runtime.policies.list({ query })
        })
    }

    create(
        actor: PlatformAuditActor,
        input: SecretRotationPolicyCreate
    ): ReturnType<SecretRotationServiceShape['create']> {
        return Effect.gen(function* () {
            const runtime = yield* runtimeClient()
            const policy = yield* runtime.policies.create(input)
            yield* recordPolicyAudit(actor, {
                action: 'secret_rotation.policy.created',
                resourceId: policy.id,
                summary: `Created secret rotation policy ${policy.name} (${policy.targetKind})`,
                metadata: requestAuditMetadata(
                    'POST',
                    '/secret-rotation/policies',
                    200,
                    [
                        'name',
                        'targetKind',
                        'intervalSeconds',
                        'leaseTtlSeconds',
                        'enabled',
                    ]
                ),
            })
            return policy
        })
    }

    get(policyId: string): ReturnType<SecretRotationServiceShape['get']> {
        return Effect.gen(function* () {
            const runtime = yield* runtimeClient()
            return yield* runtime.policies.get({ params: { policyId } })
        })
    }

    update(
        actor: PlatformAuditActor,
        policyId: string,
        input: SecretRotationPolicyUpdate
    ): ReturnType<SecretRotationServiceShape['update']> {
        return Effect.gen(function* () {
            const runtime = yield* runtimeClient()
            const policy = yield* runtime.policies.update({
                params: { policyId },
                body: input,
            })
            yield* recordPolicyAudit(actor, {
                action: 'secret_rotation.policy.updated',
                resourceId: policy.id,
                summary: `Updated secret rotation policy ${policy.name} (${policy.targetKind})`,
                metadata: requestAuditMetadata(
                    'PATCH',
                    `/secret-rotation/policies/${policyId}`,
                    200,
                    Object.keys(input)
                ),
            })
            return policy
        })
    }

    remove(
        actor: PlatformAuditActor,
        policyId: string
    ): ReturnType<SecretRotationServiceShape['remove']> {
        return Effect.gen(function* () {
            const runtime = yield* runtimeClient()
            const result = yield* runtime.policies.delete({
                params: { policyId },
            })
            yield* recordPolicyAudit(actor, {
                action: 'secret_rotation.policy.deleted',
                resourceId: policyId,
                summary: 'Deleted a secret rotation policy',
                metadata: requestAuditMetadata(
                    'DELETE',
                    `/secret-rotation/policies/${policyId}`,
                    200
                ),
            })
            return result
        })
    }

    rotateNow(
        actor: PlatformAuditActor,
        policyId: string
    ): ReturnType<SecretRotationServiceShape['rotateNow']> {
        return Effect.gen(function* () {
            const runtime = yield* runtimeClient()
            const run = yield* runtime.policies.rotateNow({
                params: { policyId },
                body: {},
            })
            yield* recordPolicyAudit(actor, {
                action: 'secret_rotation.policy.rotated',
                resourceId: policyId,
                summary: `Triggered secret rotation run ${run.id} (${run.status})`,
                metadata: requestAuditMetadata(
                    'POST',
                    `/secret-rotation/policies/${policyId}/rotate-now`,
                    200,
                    ['runId', 'status']
                ),
            })
            return run
        })
    }

    runs(
        policyId: string,
        limit: number
    ): ReturnType<SecretRotationServiceShape['runs']> {
        return Effect.gen(function* () {
            const runtime = yield* runtimeClient()
            return yield* runtime.policies.runs({
                params: { policyId },
                query: { limit },
            })
        })
    }

    leases(
        policyId: string,
        limit: number
    ): ReturnType<SecretRotationServiceShape['leases']> {
        return Effect.gen(function* () {
            const runtime = yield* runtimeClient()
            return yield* runtime.policies.leases({
                params: { policyId },
                query: { limit },
            })
        })
    }

    health(): ReturnType<SecretRotationServiceShape['health']> {
        return Effect.gen(function* () {
            const runtime = yield* runtimeClient()
            return yield* runtime.health({})
        })
    }

    /**
     * The one-time reveal. The credential passes straight through to the caller
     * and is never logged, copied into an audit field or cached here.
     *
     * A reveal cannot skip its gate when identity is down: a failed status call
     * is the typed `SecretRotationStepUpUnavailable`, and only `critical`
     * (passkey) proof reaches the runtime.
     */
    reveal(
        actor: PlatformAuditActor,
        leaseId: string
    ): ReturnType<SecretRotationServiceShape['reveal']> {
        return Effect.gen(function* () {
            const clients = yield* SecretRotationClientsPort
            const stepUp = yield* clients
                .effectFor('identity', stepUpContract)
                .status({})
                .pipe(
                    Effect.catchCause(() =>
                        Effect.fail(new SecretRotationStepUpUnavailable({}))
                    )
                )
            if (!stepUp.critical) {
                return yield* new SecretRotationStepUpRequired({})
            }
            const runtime = yield* runtimeClient()
            const revealed = yield* runtime.leases.reveal({
                params: { leaseId },
                body: {},
            })
            yield* recordRevealAudit(actor, leaseId)
            return revealed
        })
    }
}

export class SecretRotationService extends Context.Service<
    SecretRotationService,
    SecretRotationServiceShape
>()('bff/SecretRotationService') {
    static readonly live = SecretRotationServiceImpl
}
