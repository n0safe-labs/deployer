import { randomUUID } from 'node:crypto'

import { Context, Effect, Option } from 'effect'

import type {
    RuntimeSecretBind,
    RuntimeSecretBindInput,
    RuntimeSecretRevoke,
    RuntimeSecretRevokeInput,
    RuntimeSecretWrite,
    RuntimeSecretWriteInput,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03Error,
    RuntimeAppG03ForbiddenError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import { resolveSecretGrantPolicy } from './runtime-app.secrets.rules'
import {
    RUNTIME_APP_SECRET_BINDING_QUOTA_PER_DEPLOYMENT,
    RUNTIME_APP_SECRET_WRITE_QUOTA_PER_SERVICE,
    validateAppSecretName,
    validateBindInput,
    validateWriteInput,
} from './runtime-app.secret-write.rules'
import {
    RuntimeStepUpProofVerifierPort,
    type RuntimeStepUpProofAction,
} from './runtime-app.secret-write.ports'
import {
    RuntimeSecretWriteRepository,
    type RuntimeSecretWriteRepositoryShape,
} from './runtime-app.secret-write.repository'

export type RuntimeSecretWriteServiceOptions = {
    readonly now?: () => Date
}

export type RuntimeSecretWriteServiceShape = {
    readonly write: (
        claims: WorkloadAssertionClaims,
        input: RuntimeSecretWriteInput
    ) => Effect.Effect<
        RuntimeSecretWrite,
        RuntimeAppG03ServiceError,
        RuntimeSecretWriteRepository
    >
    readonly bind: (
        claims: WorkloadAssertionClaims,
        input: RuntimeSecretBindInput
    ) => Effect.Effect<
        RuntimeSecretBind,
        RuntimeAppG03ServiceError,
        RuntimeSecretWriteRepository
    >
    readonly revoke: (
        claims: WorkloadAssertionClaims,
        input: RuntimeSecretRevokeInput
    ) => Effect.Effect<
        RuntimeSecretRevoke,
        RuntimeAppG03ServiceError,
        RuntimeSecretWriteRepository
    >
}

const PLATFORM_RESERVED_MANUAL_PATH = 'Operator settings → Secrets'
const STEP_UP_DEPENDENCY = 'workload-step-up'

function stepUpManualPath(action: RuntimeStepUpProofAction): string {
    return `Issue a workload step-up proof for the ${action} action and retry`
}

function toIso(value: Date | string): string {
    return (value instanceof Date ? value : new Date(value)).toISOString()
}

function store<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03ServiceError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) => {
            if (cause instanceof RuntimeAppG03Error) return cause
            return new RuntimeAppG03UnavailableError('store_unavailable')
        },
    })
}

function auditEvent(
    claims: WorkloadAssertionClaims,
    now: Date,
    input: {
        readonly action: 'secrets.write' | 'secrets.bind' | 'secrets.revoke'
        readonly resourceId: string
        readonly outcome: 'allowed' | 'denied' | 'failed'
        readonly reason?: string | null
        readonly metadata?: Record<string, unknown> | null
    }
): RuntimeAppAuditEventInsert {
    return {
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        action: input.action,
        resourceType: 'secret',
        resourceId: input.resourceId,
        outcome: input.outcome,
        reason: input.reason ?? null,
        requestId: claims.requestId,
        traceparent: claims.traceparent,
        leaseId: null,
        metadata: input.metadata ?? null,
        createdAt: now,
    }
}

type FailureAuditDescriptor = {
    readonly action: 'secrets.write' | 'secrets.bind' | 'secrets.revoke'
    readonly resourceId: string
    readonly metadata?: Record<string, unknown> | null
}

function failureAuditOutcome(
    error: RuntimeAppG03ServiceError
): 'denied' | 'failed' {
    return error instanceof RuntimeAppG03ForbiddenError ||
        error instanceof RuntimeAppG03QuotaExceededError
        ? 'denied'
        : 'failed'
}

/** Record a metadata-only failure audit row without masking the primary error. */
function withFailureAudit<A>(
    repository: RuntimeSecretWriteRepositoryShape,
    claims: WorkloadAssertionClaims,
    now: Date,
    describe: (error: RuntimeAppG03ServiceError) => FailureAuditDescriptor,
    effect: Effect.Effect<A, RuntimeAppG03ServiceError>
): Effect.Effect<A, RuntimeAppG03ServiceError> {
    return effect.pipe(
        Effect.catch((error) =>
            Effect.gen(function* () {
                const descriptor = describe(error)
                yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await repository.recordAudit(
                            auditEvent(claims, now, {
                                action: descriptor.action,
                                resourceId: descriptor.resourceId,
                                outcome: failureAuditOutcome(error),
                                reason: error.reason,
                                metadata: descriptor.metadata ?? null,
                            })
                        )
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () => undefined,
                }).pipe(Effect.catch(() => Effect.succeed(undefined)))
                return yield* Effect.fail(error)
            })
        )
    )
}

function secretNameOf(input: { readonly name?: unknown }): string {
    return typeof input.name === 'string' ? input.name : ''
}

function reservedNameError(): RuntimeAppG03PreconditionError {
    return new RuntimeAppG03PreconditionError(
        'reserved_secret_name',
        'That secret name is reserved for platform-managed secrets',
        {
            dependency: 'platform-secrets',
            manualPath: PLATFORM_RESERVED_MANUAL_PATH,
        }
    )
}

function stepUpRequiredError(
    action: RuntimeStepUpProofAction,
    extra: Record<string, unknown> = {}
): RuntimeAppG03PreconditionError {
    return new RuntimeAppG03PreconditionError(
        'step_up_required',
        action === 'secret.write'
            ? 'A valid step-up proof is required to write this secret'
            : 'A valid step-up proof is required to bind this secret',
        {
            dependency: STEP_UP_DEPENDENCY,
            manualPath: stepUpManualPath(action),
            ...extra,
        }
    )
}

function grantRefusal(
    decision: ReturnType<typeof resolveSecretGrantPolicy>
): RuntimeAppG03ForbiddenError | null {
    if (decision.deniedReason === 'grant_revoked') {
        return new RuntimeAppG03ForbiddenError(
            'grant_revoked',
            'The secret grant for this reference is revoked'
        )
    }
    if (decision.deniedReason === 'grant_expired') {
        return new RuntimeAppG03ForbiddenError(
            'grant_expired',
            'The secret grant for this reference is expired'
        )
    }
    if (!decision.allowWrite) {
        return new RuntimeAppG03ForbiddenError(
            'grant_denied',
            'Workload grant does not allow writing this secret'
        )
    }
    return null
}

function validateNameOrFail(name: string):
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly error:
              RuntimeAppG03InvalidArgumentError | RuntimeAppG03PreconditionError
      } {
    const validation = validateAppSecretName(name)
    if (validation.ok) return { ok: true }
    if (validation.reason === 'reserved_secret_name') {
        return { ok: false, error: reservedNameError() }
    }
    return {
        ok: false,
        error: new RuntimeAppG03InvalidArgumentError(
            'invalid_secret_name',
            'Secret name must match ^[A-Za-z][A-Za-z0-9._-]{0,127}$'
        ),
    }
}

/**
 * H03 app-owned secret write/bind/revoke service. Values enter only the
 * sealed `valueCiphertext` column; responses, audit metadata and errors never
 * include secret material.
 */
export class RuntimeSecretWriteService extends Context.Service<
    RuntimeSecretWriteService,
    RuntimeSecretWriteServiceShape
>()('runtime/RuntimeSecretWriteService') {
    static readonly live = class RuntimeSecretWriteServiceImpl implements RuntimeSecretWriteServiceShape {
        private readonly now: () => Date

        constructor(options: RuntimeSecretWriteServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
        }

        private checkGrants(
            repository: RuntimeSecretWriteRepositoryShape,
            claims: WorkloadAssertionClaims,
            ref: string,
            now: Date
        ): Effect.Effect<
            ReturnType<typeof resolveSecretGrantPolicy>,
            RuntimeAppG03ServiceError
        > {
            return Effect.gen(function* () {
                const grants = yield* store(() =>
                    repository.writeGrants(claims, ref)
                )
                const decision = resolveSecretGrantPolicy(
                    grants,
                    claims,
                    ref,
                    now
                )
                const refusal = grantRefusal(decision)
                if (refusal !== null) return yield* Effect.fail(refusal)
                return decision
            })
        }

        private requireStepUpProof(
            claims: WorkloadAssertionClaims,
            action: RuntimeStepUpProofAction,
            ref: string,
            proofInput: string | undefined
        ): Effect.Effect<void, RuntimeAppG03ServiceError> {
            return Effect.gen(function* () {
                const proof = proofInput?.trim() ?? ''
                if (proof.length === 0) {
                    return yield* Effect.fail(stepUpRequiredError(action))
                }
                const verifier = yield* Effect.serviceOption(
                    RuntimeStepUpProofVerifierPort
                )
                if (Option.isNone(verifier)) {
                    return yield* Effect.fail(
                        stepUpRequiredError(action, { verifier: 'unavailable' })
                    )
                }
                const verified = yield* verifier.value
                    .verify(claims, { proof, action, resourceRef: ref })
                    .pipe(
                        Effect.catch(() =>
                            Effect.succeed({
                                ok: false as const,
                                reason: 'verifier_unavailable',
                            })
                        )
                    )
                if (!verified.ok) {
                    return yield* Effect.fail(
                        stepUpRequiredError(action, {
                            verifierReason: verified.reason,
                        })
                    )
                }
            })
        }

        write(
            claims: WorkloadAssertionClaims,
            input: RuntimeSecretWriteInput
        ): ReturnType<RuntimeSecretWriteServiceShape['write']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeSecretWriteRepository
                const now = this.now()
                const name = secretNameOf(input)
                return yield* withFailureAudit(
                    repository,
                    claims,
                    now,
                    () => ({
                        action: 'secrets.write',
                        resourceId: `app-secret:${name}`,
                        metadata: { name },
                    }),
                    Effect.gen({ self: this }, function* () {
                        const validation = validateWriteInput(input)
                        if (!validation.ok) {
                            return yield* Effect.fail(
                                validation.reason === 'reserved_secret_name'
                                    ? reservedNameError()
                                    : new RuntimeAppG03InvalidArgumentError(
                                          validation.reason,
                                          validation.reason ===
                                              'invalid_secret_value'
                                              ? 'Secret value must be non-empty UTF-8 and at most 65536 bytes'
                                              : 'Secret name must match ^[A-Za-z][A-Za-z0-9._-]{0,127}$'
                                      )
                            )
                        }
                        const ref = validation.ref
                        const decision = yield* this.checkGrants(
                            repository,
                            claims,
                            ref,
                            now
                        )
                        // Step-up proofs bind the canonical app-secret:<name> ref.
                        if (decision.stepUpRequired) {
                            yield* this.requireStepUpProof(
                                claims,
                                'secret.write',
                                ref,
                                input.stepUpProof
                            )
                        }
                        const reserved = yield* store(() =>
                            repository.platformSecretConflict(
                                claims,
                                input.name
                            )
                        )
                        if (reserved) {
                            return yield* Effect.fail(
                                new RuntimeAppG03ConflictError(
                                    'name_reserved',
                                    'A platform secret with this key already exists in this scope'
                                )
                            )
                        }
                        const existing = yield* store(() =>
                            repository.findOwnedSecret(claims, input.name)
                        )
                        let saved: {
                            readonly id: string
                            readonly version: number
                            readonly sizeBytes: number
                            readonly createdAt: Date
                            readonly rotatedAt: Date | null
                        }
                        if (existing !== null) {
                            if (
                                input.expectedVersion !== undefined &&
                                input.expectedVersion !== existing.version
                            ) {
                                return yield* Effect.fail(
                                    new RuntimeAppG03ConflictError(
                                        'version_conflict',
                                        'Secret version changed; retry with the latest version'
                                    )
                                )
                            }
                            if (existing.status !== 'active') {
                                const activeCount = yield* store(() =>
                                    repository.countActiveOwnedSecrets(claims)
                                )
                                if (
                                    activeCount >=
                                    RUNTIME_APP_SECRET_WRITE_QUOTA_PER_SERVICE
                                ) {
                                    return yield* Effect.fail(
                                        new RuntimeAppG03QuotaExceededError(
                                            'quota_exceeded',
                                            'Active app-owned secret quota reached for this service',
                                            {
                                                limit: RUNTIME_APP_SECRET_WRITE_QUOTA_PER_SERVICE,
                                            }
                                        )
                                    )
                                }
                            }
                            const expectedVersion =
                                input.expectedVersion ?? existing.version
                            const updated = yield* store(() =>
                                repository.updateOwnedSecret({
                                    id: existing.id,
                                    organizationId: claims.organizationId,
                                    expectedVersion,
                                    value: input.value,
                                    sizeBytes: validation.sizeBytes,
                                    now,
                                })
                            )
                            if (updated === null) {
                                return yield* Effect.fail(
                                    new RuntimeAppG03ConflictError(
                                        'version_conflict',
                                        'Secret version changed; retry with the latest version'
                                    )
                                )
                            }
                            saved = {
                                id: updated.id,
                                version: updated.version,
                                sizeBytes: updated.sizeBytes,
                                createdAt: updated.createdAt,
                                rotatedAt: updated.rotatedAt,
                            }
                        } else {
                            if (
                                input.expectedVersion !== undefined &&
                                input.expectedVersion !== 1
                            ) {
                                return yield* Effect.fail(
                                    new RuntimeAppG03ConflictError(
                                        'version_conflict',
                                        'Secret does not exist at the expected version'
                                    )
                                )
                            }
                            const activeCount = yield* store(() =>
                                repository.countActiveOwnedSecrets(claims)
                            )
                            if (
                                activeCount >=
                                RUNTIME_APP_SECRET_WRITE_QUOTA_PER_SERVICE
                            ) {
                                return yield* Effect.fail(
                                    new RuntimeAppG03QuotaExceededError(
                                        'quota_exceeded',
                                        'Active app-owned secret quota reached for this service',
                                        {
                                            limit: RUNTIME_APP_SECRET_WRITE_QUOTA_PER_SERVICE,
                                        }
                                    )
                                )
                            }
                            const inserted = yield* store(() =>
                                repository.insertOwnedSecret({
                                    organizationId: claims.organizationId,
                                    projectId: claims.projectId,
                                    environmentId: claims.environmentId,
                                    environment: claims.environment,
                                    serviceId: claims.serviceId,
                                    name: input.name,
                                    valueCiphertext: input.value,
                                    sizeBytes: validation.sizeBytes,
                                    version: 1,
                                    status: 'active',
                                    rowVersion: 1,
                                    createdBy: claims.sub,
                                    rotatedAt: null,
                                    revokedAt: null,
                                    createdAt: now,
                                    updatedAt: now,
                                })
                            )
                            saved = {
                                id: inserted.id,
                                version: inserted.version,
                                sizeBytes: inserted.sizeBytes,
                                createdAt: inserted.createdAt,
                                rotatedAt: inserted.rotatedAt,
                            }
                        }
                        yield* store(() =>
                            repository.recordAudit(
                                auditEvent(claims, now, {
                                    action: 'secrets.write',
                                    resourceId: ref,
                                    outcome: 'allowed',
                                    metadata: {
                                        name: input.name,
                                        version: saved.version,
                                        sizeBytes: saved.sizeBytes,
                                    },
                                })
                            )
                        )
                        return {
                            ref,
                            name: input.name,
                            version: saved.version,
                            sizeBytes: saved.sizeBytes,
                            status: 'active' as const,
                            createdAt: toIso(saved.createdAt),
                            rotatedAt:
                                saved.rotatedAt === null
                                    ? null
                                    : toIso(saved.rotatedAt),
                        }
                    })
                )
            })
        }

        bind(
            claims: WorkloadAssertionClaims,
            input: RuntimeSecretBindInput
        ): ReturnType<RuntimeSecretWriteServiceShape['bind']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeSecretWriteRepository
                const now = this.now()
                const name = secretNameOf(input)
                return yield* withFailureAudit(
                    repository,
                    claims,
                    now,
                    () => ({
                        action: 'secrets.bind',
                        resourceId: `app-secret:${name}`,
                        metadata: { name },
                    }),
                    Effect.gen({ self: this }, function* () {
                        const validation = validateBindInput(input)
                        if (!validation.ok) {
                            return yield* Effect.fail(
                                validation.reason === 'reserved_secret_name'
                                    ? reservedNameError()
                                    : validation.reason ===
                                        'invalid_expires_seconds'
                                      ? new RuntimeAppG03InvalidArgumentError(
                                            'invalid_expires_seconds',
                                            'expiresSeconds must be between 60 and 2592000'
                                        )
                                      : new RuntimeAppG03InvalidArgumentError(
                                            'invalid_secret_name',
                                            'Secret name must match ^[A-Za-z][A-Za-z0-9._-]{0,127}$'
                                        )
                            )
                        }
                        const ref = validation.ref
                        const secret = yield* store(() =>
                            repository.findOwnedSecret(claims, input.name)
                        )
                        if (secret === null || secret.status !== 'active') {
                            return yield* Effect.fail(
                                new RuntimeAppG03NotFoundError(
                                    'secret_not_found',
                                    'Owned secret was not found in this workload scope'
                                )
                            )
                        }
                        const decision = yield* this.checkGrants(
                            repository,
                            claims,
                            ref,
                            now
                        )
                        if (decision.stepUpRequired) {
                            yield* this.requireStepUpProof(
                                claims,
                                'secret.bind',
                                ref,
                                input.stepUpProof
                            )
                        }
                        const activeBindings = yield* store(() =>
                            repository.countActiveBindings({
                                claims,
                                now,
                                excludeSecretRef: ref,
                            })
                        )
                        if (
                            activeBindings >=
                            RUNTIME_APP_SECRET_BINDING_QUOTA_PER_DEPLOYMENT
                        ) {
                            return yield* Effect.fail(
                                new RuntimeAppG03QuotaExceededError(
                                    'quota_exceeded',
                                    'Active secret binding quota reached for this deployment',
                                    {
                                        limit: RUNTIME_APP_SECRET_BINDING_QUOTA_PER_DEPLOYMENT,
                                        scope: 'deployment',
                                    }
                                )
                            )
                        }
                        const expiresAt = new Date(
                            now.getTime() + validation.expiresSeconds * 1000
                        )
                        const prior = yield* store(() =>
                            repository.activeBindingForDeployment({
                                claims,
                                secretRef: ref,
                            })
                        )
                        if (prior !== null) {
                            yield* store(() =>
                                repository.revokeOwnedBinding({
                                    id: prior.id,
                                    organizationId: claims.organizationId,
                                    now,
                                })
                            )
                            yield* store(() =>
                                repository.revokeActiveOwnedLeases({
                                    claims,
                                    secretRef: ref,
                                    now,
                                    bindingId: prior.id,
                                })
                            )
                        }
                        const binding = yield* store(() =>
                            repository.insertOwnedBinding({
                                organizationId: claims.organizationId,
                                projectId: claims.projectId,
                                environmentId: claims.environmentId,
                                environment: claims.environment,
                                serviceId: claims.serviceId,
                                deploymentId: claims.deploymentId,
                                workloadId: claims.sub,
                                secretId: secret.id,
                                secretRef: ref,
                                name: validation.bindingName,
                                status: 'active',
                                expiresAt,
                                createdBy: claims.sub,
                                revokedAt: null,
                                createdAt: now,
                                updatedAt: now,
                            })
                        )
                        const leaseId = randomUUID()
                        yield* store(() =>
                            repository.insertLease({
                                id: leaseId,
                                organizationId: claims.organizationId,
                                projectId: claims.projectId,
                                environmentId: claims.environmentId,
                                environment: claims.environment,
                                serviceId: claims.serviceId,
                                deploymentId: claims.deploymentId,
                                workloadId: claims.sub,
                                secretRef: ref,
                                secretKind: 'app_owned',
                                secretVersion: secret.version,
                                bindingId: binding.id,
                                action: 'read',
                                status: 'active',
                                issuedAt: now,
                                expiresAt,
                                revokedAt: null,
                                usedAt: null,
                                reason: null,
                                metadata: null,
                                createdAt: now,
                            })
                        )
                        yield* store(() =>
                            repository.recordAudit(
                                auditEvent(claims, now, {
                                    action: 'secrets.bind',
                                    resourceId: ref,
                                    outcome: 'allowed',
                                    metadata: {
                                        name: secret.name,
                                        bindingId: binding.id,
                                        bindingName: binding.name,
                                        secretVersion: secret.version,
                                        expiresAt: toIso(expiresAt),
                                    },
                                })
                            )
                        )
                        return {
                            binding: {
                                bindingId: binding.id,
                                ref,
                                name: secret.name,
                                bindingName: binding.name,
                                secretVersion: secret.version,
                                status: 'active' as const,
                                expiresAt: toIso(expiresAt),
                                lease: {
                                    id: leaseId,
                                    action: 'read' as const,
                                    status: 'active' as const,
                                    issuedAt: toIso(now),
                                    expiresAt: toIso(expiresAt),
                                    revokedAt: null,
                                    usedAt: null,
                                },
                            },
                        }
                    })
                )
            })
        }

        revoke(
            claims: WorkloadAssertionClaims,
            input: RuntimeSecretRevokeInput
        ): ReturnType<RuntimeSecretWriteServiceShape['revoke']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeSecretWriteRepository
                const now = this.now()
                const name = secretNameOf(input)
                return yield* withFailureAudit(
                    repository,
                    claims,
                    now,
                    () => ({
                        action: 'secrets.revoke',
                        resourceId: `app-secret:${name}`,
                        metadata: {
                            name,
                            bindingId: input.bindingId ?? null,
                        },
                    }),
                    Effect.gen({ self: this }, function* () {
                        const validated = validateNameOrFail(input.name)
                        if (!validated.ok)
                            return yield* Effect.fail(validated.error)
                        const ref = `app-secret:${input.name}`
                        const secret = yield* store(() =>
                            repository.findOwnedSecret(claims, input.name)
                        )
                        if (secret === null) {
                            return yield* Effect.fail(
                                new RuntimeAppG03NotFoundError(
                                    'secret_not_found',
                                    'Owned secret was not found in this workload scope'
                                )
                            )
                        }
                        yield* this.checkGrants(repository, claims, ref, now)
                        if (input.bindingId !== undefined) {
                            const binding = yield* store(() =>
                                repository.findOwnedBindingById({
                                    claims,
                                    bindingId: input.bindingId ?? '',
                                    secretRef: ref,
                                })
                            )
                            if (binding === null) {
                                return yield* Effect.fail(
                                    new RuntimeAppG03NotFoundError(
                                        'binding_not_found',
                                        'Secret binding was not found in this workload scope'
                                    )
                                )
                            }
                        }
                        if (
                            input.bindingId === undefined &&
                            secret.status === 'active'
                        ) {
                            yield* store(() =>
                                repository.revokeOwnedSecret({
                                    id: secret.id,
                                    organizationId: claims.organizationId,
                                    now,
                                })
                            )
                        }
                        const revokedBindingIds = yield* store(() =>
                            repository.revokeOwnedBindingsForSecret({
                                claims,
                                secretRef: ref,
                                now,
                                ...(input.bindingId === undefined
                                    ? {}
                                    : { bindingId: input.bindingId }),
                            })
                        )
                        const revokedLeaseIds = yield* store(() =>
                            repository.revokeActiveOwnedLeases({
                                claims,
                                secretRef: ref,
                                now,
                                ...(input.bindingId === undefined
                                    ? {}
                                    : { bindingId: input.bindingId }),
                            })
                        )
                        yield* store(() =>
                            repository.recordAudit(
                                auditEvent(claims, now, {
                                    action: 'secrets.revoke',
                                    resourceId: ref,
                                    outcome: 'allowed',
                                    reason: input.reason ?? null,
                                    metadata: {
                                        name: input.name,
                                        bindingId: input.bindingId ?? null,
                                        revokedBindingIds,
                                        revokedLeaseIds,
                                    },
                                })
                            )
                        )
                        return {
                            revoked: true as const,
                            ref,
                            revokedBindingIds,
                            revokedLeaseIds,
                        }
                    })
                )
            })
        }
    }
}
