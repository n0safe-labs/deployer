import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import {
    platformSecretSealedReference,
    type RuntimePlatformSecretBindingsList,
    type RuntimePlatformSecretBindingsListQuery,
    type RuntimeSecretBindingResolve,
    type RuntimeSecretBindingResolveInput,
} from '@deployer/runtime-app-contracts/modules/platform-secret-bindings/index'
import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    bindingLookupKey,
    bindingMatchesClaims,
    decodeBindingCursor,
    encodeBindingCursor,
    grantMatchesClaims,
    isPlatformSecretKind,
    publicPlatformSecretBindingRef,
    toPlatformSecretBindingView,
    type RuntimePlatformSecretBindingCursor,
} from './runtime-app.platform-secret-bindings.rules'
import {
    RuntimeAppPlatformSecretBindingsRepository,
    type RuntimeAppPlatformSecretBindingsRepositoryShape,
    type RuntimePlatformSecretBindingRecord,
    type RuntimePlatformSecretBindingSummaryRecord,
} from './runtime-app.platform-secret-bindings.repository'
import { grantMatchesSecretRef } from './runtime-app.secrets.rules'
import {
    RuntimeAppStepUpError,
    RuntimeAppStepUpService,
} from './runtime-app.step-up.service'

export type RuntimeAppPlatformSecretBindingsErrorCode =
    | 'INVALID_ARGUMENT'
    | 'PERMISSION_DENIED'
    | 'NOT_FOUND'
    | 'CONFLICT'
    | 'FAILED_PRECONDITION'
    | 'UNAVAILABLE'

/** Typed resolver failure; never carries a secret value or sealed reference. */
export class RuntimeAppPlatformSecretBindingsError extends Error {
    constructor(
        readonly statusCode: number,
        readonly code: RuntimeAppPlatformSecretBindingsErrorCode,
        readonly reason: string,
        message: string,
        readonly details: Record<string, unknown> = {}
    ) {
        super(message)
        this.name = 'RuntimeAppPlatformSecretBindingsError'
    }
}

export type RuntimeAppPlatformSecretBindingsServiceError =
    RuntimeAppPlatformSecretBindingsError | RuntimeAppStepUpError

export type RuntimeAppPlatformSecretBindingsServiceOptions = {
    readonly now?: () => Date
    readonly readTtlSeconds?: number
}

export type RuntimeAppPlatformSecretBindingsServiceShape = {
    readonly list: (
        claims: WorkloadAssertionClaims,
        query: RuntimePlatformSecretBindingsListQuery
    ) => Effect.Effect<
        RuntimePlatformSecretBindingsList,
        RuntimeAppPlatformSecretBindingsError,
        RuntimeAppPlatformSecretBindingsRepository
    >
    readonly resolve: (
        claims: WorkloadAssertionClaims,
        input: RuntimeSecretBindingResolveInput
    ) => Effect.Effect<
        RuntimeSecretBindingResolve,
        RuntimeAppPlatformSecretBindingsServiceError,
        | RuntimeAppPlatformSecretBindingsRepository
        | RuntimeAppStepUpService
        | PlatformSecret
    >
}

const DEFAULT_READ_TTL_SECONDS = 300

const PLATFORM_SECRETS_DEPENDENCY = 'platform-secrets'
const PLATFORM_SECRETS_MANUAL_PATH = 'Operator settings → Secrets'
const BINDING_DEPENDENCY = 'platform-secret-binding'
const GRANT_DEPENDENCY = 'runtime-app-secret-grant'

function attemptStore<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppPlatformSecretBindingsError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof RuntimeAppPlatformSecretBindingsError
                ? cause
                : new RuntimeAppPlatformSecretBindingsError(
                      503,
                      'UNAVAILABLE',
                      'store_unavailable',
                      'Runtime secret binding store is unavailable'
                  ),
    })
}

type BindingAuditParams = {
    readonly outcome: 'allowed' | 'denied' | 'failed'
    readonly resourceId: string | null
    readonly reason?: string | null
    readonly leaseId?: string | null
    readonly metadata?: Record<string, unknown> | null
}

function bindingAuditEvent(
    claims: WorkloadAssertionClaims,
    now: Date,
    params: BindingAuditParams
): RuntimeAppAuditEventInsert {
    return {
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        action: 'secret_binding.resolve',
        resourceType: 'secret_binding',
        resourceId: params.resourceId,
        outcome: params.outcome,
        reason: params.reason ?? null,
        requestId: claims.requestId,
        traceparent: claims.traceparent,
        leaseId: params.leaseId ?? null,
        metadata: params.metadata ?? null,
        createdAt: now,
    }
}

function failAudited(
    repository: RuntimeAppPlatformSecretBindingsRepositoryShape,
    claims: WorkloadAssertionClaims,
    now: Date,
    params: Omit<BindingAuditParams, 'outcome'> & {
        readonly outcome: 'denied' | 'failed'
    },
    error: RuntimeAppPlatformSecretBindingsError
): Effect.Effect<never, RuntimeAppPlatformSecretBindingsError> {
    return Effect.gen(function* () {
        yield* Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                await repository.recordAudit(
                    bindingAuditEvent(claims, now, {
                        ...params,
                        reason: error.reason,
                    })
                )
            },
            catch: () => undefined,
        }).pipe(Effect.catch(() => Effect.succeed(undefined)))
        return yield* Effect.fail(error)
    })
}

function resolveRequestedRef(input: RuntimeSecretBindingResolveInput): string {
    return input.bindingId ?? input.ref ?? ''
}

/**
 * H03 platform-secret binding resolver: tenant-scoped metadata list and
 * step-up-gated resolution with fail-closed grant/version checks. Secret
 * values exist in memory for the response only; no audit, lease or error
 * carries them.
 */
export class RuntimeAppPlatformSecretBindingsService extends Context.Service<
    RuntimeAppPlatformSecretBindingsService,
    RuntimeAppPlatformSecretBindingsServiceShape
>()('runtime/RuntimeAppPlatformSecretBindingsService') {
    static readonly live = class RuntimeAppPlatformSecretBindingsServiceImpl implements RuntimeAppPlatformSecretBindingsServiceShape {
        private readonly now: () => Date
        private readonly readTtlSeconds: number

        constructor(
            options: RuntimeAppPlatformSecretBindingsServiceOptions = {}
        ) {
            this.now = options.now ?? (() => new Date())
            this.readTtlSeconds =
                options.readTtlSeconds ?? DEFAULT_READ_TTL_SECONDS
        }

        list(
            claims: WorkloadAssertionClaims,
            query: RuntimePlatformSecretBindingsListQuery
        ): ReturnType<RuntimeAppPlatformSecretBindingsServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const repository =
                    yield* RuntimeAppPlatformSecretBindingsRepository
                const now = this.now()
                let cursor: RuntimePlatformSecretBindingCursor | null = null
                if (query.cursor !== undefined) {
                    cursor = decodeBindingCursor(query.cursor)
                    if (cursor === null) {
                        return yield* Effect.fail(
                            new RuntimeAppPlatformSecretBindingsError(
                                400,
                                'INVALID_ARGUMENT',
                                'invalid_cursor',
                                'Secret binding cursor is invalid'
                            )
                        )
                    }
                }
                const limit = query.limit ?? 20
                const rows = yield* attemptStore(() =>
                    repository.listBindings(claims, {
                        limit: limit + 1,
                        cursor,
                        status: query.status,
                        now,
                    })
                )
                const ownRows = rows.filter((row) =>
                    bindingMatchesClaims(row, claims)
                )
                const page = ownRows.slice(0, limit)
                const last = page[page.length - 1]
                const nextCursor =
                    ownRows.length > limit && last !== undefined
                        ? encodeBindingCursor({
                              createdAt: last.createdAt,
                              id: last.id,
                          })
                        : null
                return {
                    bindings: page.map((row) =>
                        toPlatformSecretBindingView(row, now)
                    ),
                    nextCursor,
                    generatedAt: now.toISOString(),
                }
            })
        }

        resolve(
            claims: WorkloadAssertionClaims,
            input: RuntimeSecretBindingResolveInput
        ): ReturnType<RuntimeAppPlatformSecretBindingsServiceShape['resolve']> {
            return Effect.gen({ self: this }, function* () {
                const repository =
                    yield* RuntimeAppPlatformSecretBindingsRepository
                const now = this.now()
                const fail = (
                    outcome: 'denied' | 'failed',
                    resourceId: string | null,
                    error: RuntimeAppPlatformSecretBindingsError
                ) =>
                    failAudited(
                        repository,
                        claims,
                        now,
                        {
                            outcome,
                            resourceId,
                        },
                        error
                    )

                if (input.bindingId === undefined && input.ref === undefined) {
                    return yield* fail(
                        'failed',
                        null,
                        new RuntimeAppPlatformSecretBindingsError(
                            400,
                            'INVALID_ARGUMENT',
                            'invalid_argument',
                            'Provide bindingId or ref'
                        )
                    )
                }
                if (
                    typeof input.stepUpProof !== 'string' ||
                    input.stepUpProof.length === 0
                ) {
                    return yield* fail(
                        'failed',
                        resolveRequestedRef(input),
                        new RuntimeAppPlatformSecretBindingsError(
                            400,
                            'INVALID_ARGUMENT',
                            'invalid_step_up_proof',
                            'A step-up proof is required'
                        )
                    )
                }

                let binding: RuntimePlatformSecretBindingRecord | null = null
                if (input.bindingId !== undefined) {
                    binding = yield* attemptStore(() =>
                        repository.findBindingById(claims, input.bindingId!)
                    )
                } else {
                    const key = bindingLookupKey(input.ref ?? '')
                    if (key !== null) {
                        binding = yield* attemptStore(() =>
                            repository.findBindingByKey(claims, key, now)
                        )
                    }
                }
                if (
                    binding === null ||
                    !bindingMatchesClaims(binding, claims)
                ) {
                    return yield* fail(
                        'failed',
                        resolveRequestedRef(input),
                        new RuntimeAppPlatformSecretBindingsError(
                            404,
                            'NOT_FOUND',
                            'binding_not_found',
                            'Secret binding not found'
                        )
                    )
                }
                if (input.bindingId !== undefined && input.ref !== undefined) {
                    const refKey = bindingLookupKey(input.ref)
                    if (
                        refKey === null ||
                        refKey !== binding.platformSecretKey
                    ) {
                        return yield* fail(
                            'failed',
                            binding.id,
                            new RuntimeAppPlatformSecretBindingsError(
                                400,
                                'INVALID_ARGUMENT',
                                'invalid_binding_ref',
                                'bindingId and ref refer to different bindings'
                            )
                        )
                    }
                }

                const stepUp = yield* RuntimeAppStepUpService
                yield* stepUp.verifyAndConsume(claims, {
                    proof: input.stepUpProof,
                    action: 'secret.resolve',
                    resourceRef: binding.id,
                })

                if (binding.status === 'revoked') {
                    return yield* fail(
                        'denied',
                        binding.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            412,
                            'FAILED_PRECONDITION',
                            'binding_revoked',
                            'Secret binding has been revoked',
                            { dependency: null, manualPath: null }
                        )
                    )
                }
                if (
                    binding.status === 'expired' ||
                    (binding.expiresAt !== null &&
                        binding.expiresAt.getTime() <= now.getTime())
                ) {
                    return yield* fail(
                        'denied',
                        binding.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            412,
                            'FAILED_PRECONDITION',
                            'binding_expired',
                            'Secret binding has expired',
                            { dependency: null, manualPath: null }
                        )
                    )
                }
                if (binding.grantId === null) {
                    return yield* fail(
                        'denied',
                        binding.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            412,
                            'FAILED_PRECONDITION',
                            'grant_required',
                            'Secret binding requires an active secret grant',
                            {
                                dependency: GRANT_DEPENDENCY,
                                manualPath:
                                    'Bind the platform secret to an active secret grant',
                            }
                        )
                    )
                }
                const grant = yield* attemptStore(() =>
                    repository.findGrantById(
                        binding.grantId!,
                        claims.organizationId
                    )
                )
                if (grant === null) {
                    return yield* fail(
                        'denied',
                        binding.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            412,
                            'FAILED_PRECONDITION',
                            'grant_unavailable',
                            'Secret grant is unavailable',
                            {
                                dependency: GRANT_DEPENDENCY,
                                manualPath:
                                    'Restore or rebind the secret grant',
                            }
                        )
                    )
                }
                if (
                    grant.revokedAt !== null ||
                    (grant.expiresAt !== null &&
                        grant.expiresAt.getTime() <= now.getTime()) ||
                    !grantMatchesClaims(grant, claims)
                ) {
                    return yield* fail(
                        'denied',
                        binding.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            403,
                            'PERMISSION_DENIED',
                            'grant_denied',
                            'Secret grant denies this workload'
                        )
                    )
                }
                if (!grant.allowRead) {
                    return yield* fail(
                        'denied',
                        binding.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            403,
                            'PERMISSION_DENIED',
                            'grant_denied',
                            'Secret grant does not allow reading'
                        )
                    )
                }

                const platformSecret = yield* attemptStore(() =>
                    repository.findPlatformSecretById(
                        binding!.platformSecretId,
                        claims.organizationId
                    )
                )
                if (platformSecret === null) {
                    return yield* fail(
                        'denied',
                        binding!.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            412,
                            'FAILED_PRECONDITION',
                            'platform_secret_unavailable',
                            'Platform secret is unavailable',
                            {
                                dependency: PLATFORM_SECRETS_DEPENDENCY,
                                manualPath: PLATFORM_SECRETS_MANUAL_PATH,
                            }
                        )
                    )
                }
                if (platformSecret.key !== binding!.platformSecretKey) {
                    return yield* fail(
                        'denied',
                        binding!.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            412,
                            'FAILED_PRECONDITION',
                            'binding_invalid',
                            'Secret binding does not match the platform secret',
                            {
                                dependency: BINDING_DEPENDENCY,
                                manualPath:
                                    'Recreate the platform secret binding',
                            }
                        )
                    )
                }
                if (
                    !grantMatchesSecretRef(
                        grant,
                        publicPlatformSecretBindingRef(platformSecret.key)
                    )
                ) {
                    return yield* fail(
                        'denied',
                        binding!.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            403,
                            'PERMISSION_DENIED',
                            'grant_denied',
                            'Secret grant does not cover this platform secret'
                        )
                    )
                }

                let targetVersion: number
                if (binding!.versionMode === 'pinned') {
                    if (binding!.pinnedVersion === null) {
                        return yield* fail(
                            'denied',
                            binding!.id,
                            new RuntimeAppPlatformSecretBindingsError(
                                412,
                                'FAILED_PRECONDITION',
                                'binding_invalid',
                                'Pinned secret binding has no version',
                                {
                                    dependency: BINDING_DEPENDENCY,
                                    manualPath:
                                        'Recreate the platform secret binding',
                                }
                            )
                        )
                    }
                    if (
                        platformSecret.currentVersion !== binding!.pinnedVersion
                    ) {
                        return yield* fail(
                            'denied',
                            binding!.id,
                            new RuntimeAppPlatformSecretBindingsError(
                                412,
                                'FAILED_PRECONDITION',
                                'platform_secret_rotated',
                                'Platform secret rotated past the pinned version',
                                {
                                    pinnedVersion: binding!.pinnedVersion,
                                    currentVersion:
                                        platformSecret.currentVersion,
                                    dependency: BINDING_DEPENDENCY,
                                    manualPath:
                                        'Update the binding to the rotated version',
                                }
                            )
                        )
                    }
                    targetVersion = binding!.pinnedVersion
                } else {
                    targetVersion = platformSecret.currentVersion
                }

                const version = yield* attemptStore(() =>
                    repository.findPlatformSecretVersion(
                        platformSecret.id,
                        targetVersion
                    )
                )
                if (version === null) {
                    return yield* fail(
                        'denied',
                        binding!.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            412,
                            'FAILED_PRECONDITION',
                            'platform_secret_version_unavailable',
                            'Platform secret version is unavailable',
                            {
                                dependency: PLATFORM_SECRETS_DEPENDENCY,
                                manualPath: PLATFORM_SECRETS_MANUAL_PATH,
                            }
                        )
                    )
                }
                if (version.status !== 'active') {
                    return yield* fail(
                        'denied',
                        binding!.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            412,
                            'FAILED_PRECONDITION',
                            'platform_secret_retired',
                            'Platform secret version is retired',
                            {
                                dependency: PLATFORM_SECRETS_DEPENDENCY,
                                manualPath:
                                    'Activate a current version or update the binding',
                            }
                        )
                    )
                }
                if (!isPlatformSecretKind(version.kind)) {
                    return yield* fail(
                        'denied',
                        binding!.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            412,
                            'FAILED_PRECONDITION',
                            'binding_invalid',
                            'Platform secret kind is not supported',
                            {
                                dependency: BINDING_DEPENDENCY,
                                manualPath:
                                    'Recreate the platform secret binding',
                            }
                        )
                    )
                }
                const expectedReference = platformSecretSealedReference({
                    platformSecretId: platformSecret.id,
                    platformSecretKey: binding!.platformSecretKey,
                    versionMode: binding!.versionMode,
                    pinnedVersion:
                        binding!.versionMode === 'pinned'
                            ? binding!.pinnedVersion
                            : null,
                })
                if (binding!.sealedReference !== expectedReference) {
                    return yield* fail(
                        'denied',
                        binding!.id,
                        new RuntimeAppPlatformSecretBindingsError(
                            412,
                            'FAILED_PRECONDITION',
                            'binding_reference_invalid',
                            'Secret binding sealed reference is invalid',
                            {
                                dependency: BINDING_DEPENDENCY,
                                manualPath:
                                    'Recreate the platform secret binding',
                            }
                        )
                    )
                }

                const ref = publicPlatformSecretBindingRef(
                    binding!.platformSecretKey
                )
                const leaseId = randomUUID()
                const leaseExpiresAt = new Date(
                    now.getTime() + this.readTtlSeconds * 1_000
                )
                yield* attemptStore(() =>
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
                        secretKind: 'platform_secret',
                        secretVersion: version.version,
                        bindingId: binding!.id,
                        action: 'read',
                        status: 'used',
                        issuedAt: now,
                        expiresAt: leaseExpiresAt,
                        revokedAt: null,
                        usedAt: now,
                        reason: null,
                        metadata: {
                            platformSecretId: platformSecret.id,
                            versionId: version.id,
                        },
                        createdAt: now,
                    })
                )
                yield* attemptStore(() =>
                    repository.recordAudit(
                        bindingAuditEvent(claims, now, {
                            outcome: 'allowed',
                            resourceId: binding!.id,
                            leaseId,
                            metadata: {
                                platformSecretId: platformSecret.id,
                                platformSecretKey: binding!.platformSecretKey,
                                version: version.version,
                                versionId: version.id,
                            },
                        })
                    )
                )
                return {
                    bindingId: binding!.id,
                    ref,
                    secretKind: version.kind,
                    value: version.value,
                    platformSecretId: platformSecret.id,
                    platformSecretKey: binding!.platformSecretKey,
                    version: version.version,
                    versionId: version.id,
                    lease: {
                        id: leaseId,
                        action: 'read' as const,
                        status: 'used' as const,
                        issuedAt: now.toISOString(),
                        expiresAt: leaseExpiresAt.toISOString(),
                        revokedAt: null,
                        usedAt: now.toISOString(),
                    },
                    resolvedAt: now.toISOString(),
                }
            })
        }
    }
}
