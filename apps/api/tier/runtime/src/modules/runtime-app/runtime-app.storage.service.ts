import { Context, Effect, Result } from 'effect'

import type {
    RuntimeStorageCredentialRedeem,
    RuntimeStoragePresign,
    RuntimeStorageVolumes,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../core/runtime.errors'
import type {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../core/database/runtime-db'
import { BucketCredentialIssuerPort } from '../deployment/storage/buckets/bucket-credential-issuer.port'
import type { BucketS3Transport } from '../deployment/storage/buckets/bucket-s3-transport.port'
import { ObjectStorageConfigPort } from '../deployment/storage/buckets/object-storage-config.port'
import { ObjectStorageUnavailable } from '../deployment/storage/buckets/object-storage-unavailable.error'
import { StorageBucketService } from '../deployment/storage/buckets/storage-bucket.service'
import type { StorageBucketRepository } from '../deployment/storage/buckets/storage-bucket.repository'
import {
    RuntimeAppG03ForbiddenError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import {
    RuntimeAppG03Repository,
    recordRuntimeAppG03Audit,
    type RuntimeAppBucketRow,
} from './runtime-app.g03.repository'
import {
    RUNTIME_STORAGE_PRESIGN_QUOTA_PER_MINUTE,
    RUNTIME_STORAGE_PRESIGN_QUOTA_WINDOW_MS,
    STORAGE_FREE_SPACE_UNKNOWN_REASON,
    assertCredentialRefBound,
    normalizeStoragePrefix,
    parseIssuedExpiry,
    resolveStorageCredentialTtl,
    resolveStoragePresignExpiresAt,
    resolveStoragePresignTtl,
    resolveWorkloadStorageBinding,
    sanitizeProviderReason,
    validateCredentialRedeemRef,
    validateStorageKey,
    validateStorageKeyForPrefix,
    type ResolvedStorageBinding,
    type WorkloadStorageSource,
} from './runtime-app.g03.rules'

export type RuntimeAppStorageServiceOptions = {
    readonly now?: () => Date
}

type StorageAuditAction =
    'storage.presign.get' | 'storage.presign.put' | 'storage.credential.redeem'

type PresignMethod = 'GET' | 'PUT'

function attemptStore<T>(
    fn: () => Promise<T>,
    reason = 'storage_store_unavailable'
): Effect.Effect<T, RuntimeAppG03UnavailableError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof RuntimeAppG03UnavailableError
                ? cause
                : new RuntimeAppG03UnavailableError(reason),
    })
}

function safeRevocationError(cause: unknown): string {
    if (
        typeof cause === 'object' &&
        cause !== null &&
        'reason' in cause &&
        typeof (cause as { reason?: unknown }).reason === 'string'
    ) {
        return sanitizeProviderReason(
            (cause as { reason: string }).reason,
            'Credential revocation failed'
        )
    }
    return 'Credential revocation failed'
}

/**
 * Runtime-app storage service (G03): workload-bound volumes/object-store view,
 * presigned URLs and bucket credential leases resolved strictly from the
 * workload assertion's own deployment binding.
 */
export class RuntimeAppStorageService extends Context.Service<
    RuntimeAppStorageService,
    RuntimeAppStorageServiceShape
>()('runtime/RuntimeAppStorageService') {
    static readonly live = class RuntimeAppStorageServiceImpl implements RuntimeAppStorageServiceShape {
        private readonly now: () => Date

        constructor(options: RuntimeAppStorageServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
        }

        private loadSource(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<
            WorkloadStorageSource,
            RuntimeAppG03ServiceError,
            RuntimeAppG03Repository
        > {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppG03Repository
                const source = yield* attemptStore(() =>
                    repository.workloadStorageSource(claims)
                )
                if (source === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'deployment_not_found',
                            'Deployment not found'
                        )
                    )
                }
                if (
                    source.deployment.serviceId !== claims.serviceId ||
                    source.deployment.organizationId !==
                        claims.organizationId ||
                    source.service.id !== claims.serviceId ||
                    source.service.organizationId !== claims.organizationId ||
                    source.service.projectId !== claims.projectId
                ) {
                    return yield* Effect.fail(
                        new RuntimeAppG03ForbiddenError(
                            'workload_scope_mismatch',
                            'The deployment binding does not belong to this workload'
                        )
                    )
                }
                return source
            })
        }

        private resolveBucket(
            claims: WorkloadAssertionClaims,
            binding: Extract<ResolvedStorageBinding, { storageType: 's3' }>
        ): Effect.Effect<
            RuntimeAppBucketRow,
            RuntimeAppG03ServiceError,
            RuntimeAppG03Repository
        > {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppG03Repository
                const bucket = yield* attemptStore(() =>
                    repository.findProjectBucket({
                        projectId: claims.projectId,
                        bucketId: binding.bucketId,
                        bucketRef: binding.bucketRef ?? binding.bucketName,
                    })
                )
                if (bucket === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03PreconditionError(
                            'storage_binding_unavailable',
                            'The workload storage binding references an unavailable bucket'
                        )
                    )
                }
                if (
                    bucket.projectId !== null &&
                    bucket.projectId !== claims.projectId
                ) {
                    return yield* Effect.fail(
                        new RuntimeAppG03PreconditionError(
                            'storage_binding_unavailable',
                            'The workload storage binding references an unavailable bucket'
                        )
                    )
                }
                if (bucket.status !== 'ready') {
                    return yield* Effect.fail(
                        new RuntimeAppG03PreconditionError(
                            'bucket_not_ready',
                            'The workload storage bucket is not ready',
                            { bucketStatus: bucket.status }
                        )
                    )
                }
                return bucket
            })
        }

        volumes(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeAppStorageServiceShape['volumes']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG03Repository
                const source = yield* this.loadSource(claims)
                const now = this.now()
                const binding = resolveWorkloadStorageBinding(source, claims)
                if (binding === null) {
                    return {
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        environment: claims.environment,
                        storageType: null,
                        volumes: [],
                        objectStore: null,
                        generatedAt: now.toISOString(),
                    }
                }
                if (binding.storageType === 's3') {
                    const bucket = yield* this.resolveBucket(claims, binding)
                    const config = yield* ObjectStorageConfigPort
                    return {
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        environment: claims.environment,
                        storageType: 's3',
                        volumes: [],
                        objectStore: {
                            bucketId: bucket.id,
                            bucketName: bucket.bucketName,
                            endpoint: config.publicEndpoint ?? bucket.endpoint,
                            region: bucket.region,
                            prefix: bucket.prefix ?? binding.prefix,
                            forcePathStyle: bucket.forcePathStyle,
                        },
                        generatedAt: now.toISOString(),
                    }
                }
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    storageType: binding.storageType,
                    volumes: [
                        {
                            name: binding.volumeName,
                            storageType: binding.storageType,
                            mountPath: binding.mountPath,
                            readOnly: binding.readOnly,
                            freeSpace: {
                                status: 'unknown',
                                bytes: null,
                                reason: STORAGE_FREE_SPACE_UNKNOWN_REASON,
                            },
                        },
                    ],
                    objectStore: null,
                    generatedAt: now.toISOString(),
                }
            })
        }

        presign(
            claims: WorkloadAssertionClaims,
            input: {
                readonly key: string
                readonly expiresSeconds?: number | undefined
                readonly contentType?: string | undefined
            },
            method: PresignMethod
        ): ReturnType<RuntimeAppStorageServiceShape['presign']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG03Repository
                const now = this.now()
                const action: StorageAuditAction =
                    method === 'GET'
                        ? 'storage.presign.get'
                        : 'storage.presign.put'

                const failRefusal = (
                    error: RuntimeAppG03ServiceError,
                    outcome: 'denied' | 'failed',
                    metadata: Record<string, unknown>
                ) =>
                    Effect.gen(function* () {
                        yield* recordRuntimeAppG03Audit(repository, {
                            claims,
                            action,
                            resourceType: 'storage_object',
                            outcome,
                            reason: error.reason,
                            metadata,
                            createdAt: now,
                        })
                        return yield* Effect.fail(error)
                    })

                const ttlResult = resolveStoragePresignTtl(input.expiresSeconds)
                if (!ttlResult.ok) {
                    return yield* failRefusal(
                        new RuntimeAppG03InvalidArgumentError(
                            ttlResult.reason,
                            ttlResult.message
                        ),
                        'denied',
                        {}
                    )
                }
                const ttlSeconds = ttlResult.value
                const basicKey = validateStorageKey(input.key)
                if (!basicKey.ok) {
                    return yield* failRefusal(
                        new RuntimeAppG03InvalidArgumentError(
                            basicKey.reason,
                            basicKey.message
                        ),
                        'denied',
                        { ttlSeconds }
                    )
                }
                const contentType = input.contentType?.trim()
                if (
                    contentType !== undefined &&
                    (contentType.length === 0 ||
                        contentType.length > 255 ||
                        /[\u0000-\u001f\u007f]/.test(contentType))
                ) {
                    return yield* failRefusal(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_content_type',
                            'Content type is invalid'
                        ),
                        'denied',
                        { ttlSeconds }
                    )
                }

                const sourceResult = yield* Effect.result(
                    this.loadSource(claims)
                )
                if (Result.isFailure(sourceResult)) {
                    const error = sourceResult.failure
                    return yield* failRefusal(
                        error,
                        error instanceof RuntimeAppG03ForbiddenError
                            ? 'denied'
                            : 'failed',
                        { ttlSeconds }
                    )
                }
                const binding = resolveWorkloadStorageBinding(
                    sourceResult.success,
                    claims
                )
                if (binding === null || binding.storageType !== 's3') {
                    return yield* failRefusal(
                        new RuntimeAppG03PreconditionError(
                            'storage_binding_missing',
                            'The workload has no object-store storage binding'
                        ),
                        'failed',
                        { ttlSeconds }
                    )
                }
                const bucketResult = yield* Effect.result(
                    this.resolveBucket(claims, binding)
                )
                if (Result.isFailure(bucketResult)) {
                    return yield* failRefusal(bucketResult.failure, 'failed', {
                        ttlSeconds,
                    })
                }
                const bucket = bucketResult.success
                const bindingPrefix = normalizeStoragePrefix(binding.prefix)
                let keyResult:
                    | {
                          readonly ok: true
                          readonly key: string
                          readonly effectiveKey: string
                          readonly prefix: string | null
                      }
                    | {
                          readonly ok: false
                          readonly reason: string
                          readonly message: string
                      }
                if (bucket.prefix === null && bindingPrefix !== null) {
                    // The S3 client prepends only the bucket record's prefix;
                    // a workload-level prefix must already be present on the
                    // caller key so the signed key can never escape it.
                    const withinPrefix =
                        basicKey.key === bindingPrefix ||
                        basicKey.key.startsWith(`${bindingPrefix}/`)
                    keyResult = withinPrefix
                        ? {
                              ok: true,
                              key: basicKey.key,
                              effectiveKey: basicKey.key,
                              prefix: bindingPrefix,
                          }
                        : {
                              ok: false,
                              reason: 'key_outside_prefix',
                              message:
                                  'Storage key must remain inside the bound bucket prefix',
                          }
                } else {
                    keyResult = validateStorageKeyForPrefix(
                        basicKey.key,
                        bucket.prefix ?? bindingPrefix
                    )
                }
                if (!keyResult.ok) {
                    return yield* failRefusal(
                        new RuntimeAppG03InvalidArgumentError(
                            keyResult.reason,
                            keyResult.message
                        ),
                        'denied',
                        { bucketId: bucket.id, ttlSeconds }
                    )
                }

                const since = new Date(
                    now.getTime() - RUNTIME_STORAGE_PRESIGN_QUOTA_WINDOW_MS
                )
                const usedResult = yield* Effect.result(
                    attemptStore(() =>
                        repository.countAllowedPresigns(claims, since)
                    )
                )
                if (Result.isFailure(usedResult)) {
                    return yield* failRefusal(usedResult.failure, 'failed', {
                        bucketId: bucket.id,
                        ttlSeconds,
                    })
                }
                if (
                    usedResult.success >=
                    RUNTIME_STORAGE_PRESIGN_QUOTA_PER_MINUTE
                ) {
                    return yield* failRefusal(
                        new RuntimeAppG03QuotaExceededError(
                            'quota_exceeded',
                            'Storage presign quota exceeded; try again later',
                            {
                                limit: RUNTIME_STORAGE_PRESIGN_QUOTA_PER_MINUTE,
                                windowSeconds:
                                    RUNTIME_STORAGE_PRESIGN_QUOTA_WINDOW_MS /
                                    1000,
                            }
                        ),
                        'denied',
                        { bucketId: bucket.id, ttlSeconds }
                    )
                }

                const config = yield* ObjectStorageConfigPort
                if (!config.available) {
                    return yield* failRefusal(
                        new RuntimeAppG03UnavailableError(
                            'not_configured',
                            'Object storage is not configured',
                            {
                                dependency: 'object_storage',
                                detail: sanitizeProviderReason(config.reason),
                            }
                        ),
                        'failed',
                        { bucketId: bucket.id, ttlSeconds }
                    )
                }

                const buckets = yield* StorageBucketService
                const signedResult = yield* Effect.result(
                    method === 'GET'
                        ? buckets.presignGet(bucket.id, {
                              key: keyResult.key,
                              expiresSeconds: ttlSeconds,
                          })
                        : buckets.presignPut(bucket.id, {
                              key: keyResult.key,
                              expiresSeconds: ttlSeconds,
                              ...(contentType === undefined
                                  ? {}
                                  : { contentType }),
                          })
                )
                if (Result.isFailure(signedResult)) {
                    const mapped = mapPresignFailure(
                        signedResult.failure,
                        config.reason
                    )
                    return yield* failRefusal(mapped, 'failed', {
                        bucketId: bucket.id,
                        ttlSeconds,
                    })
                }
                const signed = signedResult.success
                yield* recordRuntimeAppG03Audit(repository, {
                    claims,
                    action,
                    resourceType: 'storage_object',
                    resourceId: keyResult.key,
                    outcome: 'allowed',
                    metadata: {
                        key: keyResult.key,
                        ttlSeconds,
                        bucketId: bucket.id,
                    },
                    createdAt: now,
                })
                return {
                    url: signed.url,
                    method,
                    key: keyResult.key,
                    ttlSeconds,
                    expiresAt: resolveStoragePresignExpiresAt(now, ttlSeconds),
                }
            })
        }

        credentialRedeem(
            claims: WorkloadAssertionClaims,
            input: {
                readonly ref: string
                readonly ttlSeconds?: number | undefined
            }
        ): ReturnType<RuntimeAppStorageServiceShape['credentialRedeem']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG03Repository
                const now = this.now()
                const action: StorageAuditAction = 'storage.credential.redeem'

                const failRefusal = (
                    error: RuntimeAppG03ServiceError,
                    outcome: 'denied' | 'failed',
                    metadata: Record<string, unknown>,
                    leaseId: string | null = null
                ) =>
                    Effect.gen(function* () {
                        yield* recordRuntimeAppG03Audit(repository, {
                            claims,
                            action,
                            resourceType: 'storage_credential_lease',
                            resourceId: leaseId,
                            outcome,
                            reason: error.reason,
                            leaseId,
                            metadata,
                            createdAt: now,
                        })
                        return yield* Effect.fail(error)
                    })

                const refResult = validateCredentialRedeemRef(input.ref)
                if (!refResult.ok) {
                    return yield* failRefusal(
                        new RuntimeAppG03InvalidArgumentError(
                            refResult.reason,
                            refResult.message
                        ),
                        'denied',
                        {}
                    )
                }
                const ttlResult = resolveStorageCredentialTtl(input.ttlSeconds)
                if (!ttlResult.ok) {
                    return yield* failRefusal(
                        new RuntimeAppG03InvalidArgumentError(
                            ttlResult.reason,
                            ttlResult.message
                        ),
                        'denied',
                        {}
                    )
                }
                const ttlSeconds = ttlResult.value

                const sourceResult = yield* Effect.result(
                    this.loadSource(claims)
                )
                if (Result.isFailure(sourceResult)) {
                    const error = sourceResult.failure
                    return yield* failRefusal(
                        error,
                        error instanceof RuntimeAppG03ForbiddenError
                            ? 'denied'
                            : 'failed',
                        { ttlSeconds }
                    )
                }
                const binding = resolveWorkloadStorageBinding(
                    sourceResult.success,
                    claims
                )
                if (binding === null || binding.storageType !== 's3') {
                    return yield* failRefusal(
                        new RuntimeAppG03PreconditionError(
                            'storage_binding_missing',
                            'The workload has no object-store storage binding'
                        ),
                        'failed',
                        { ttlSeconds }
                    )
                }
                const bucketResult = yield* Effect.result(
                    this.resolveBucket(claims, binding)
                )
                if (Result.isFailure(bucketResult)) {
                    return yield* failRefusal(bucketResult.failure, 'failed', {
                        ttlSeconds,
                    })
                }
                const bucket = bucketResult.success
                const boundRefResult = assertCredentialRefBound(
                    refResult.value,
                    bucket.id
                )
                if (!boundRefResult.ok) {
                    return yield* failRefusal(
                        new RuntimeAppG03NotFoundError(
                            boundRefResult.reason,
                            boundRefResult.message
                        ),
                        'denied',
                        { ttlSeconds }
                    )
                }

                const config = yield* ObjectStorageConfigPort
                const issuer = yield* BucketCredentialIssuerPort
                const issueResult = yield* Effect.result(
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const issued = await issuer.issueBucketCredentials({
                                bucketName: bucket.bucketName,
                                prefix: bucket.prefix ?? binding.prefix,
                                expiresSeconds: ttlSeconds,
                            })
                            signal.throwIfAborted()
                            return issued
                        },
                        catch: (cause) => cause,
                    })
                )
                if (Result.isFailure(issueResult)) {
                    return yield* failRefusal(
                        new RuntimeAppG03UnavailableError(
                            'storage_provider_unavailable',
                            'Object storage credential provider is unavailable'
                        ),
                        'failed',
                        { bucketId: bucket.id, ttlSeconds }
                    )
                }
                const issued = issueResult.success
                if (!issued.ok) {
                    return yield* failRefusal(
                        new RuntimeAppG03PreconditionError(
                            'not_configured',
                            'The storage provider cannot issue workload credentials',
                            {
                                dependency: 'object_storage',
                                detail: sanitizeProviderReason(issued.reason),
                            }
                        ),
                        'failed',
                        { bucketId: bucket.id, ttlSeconds }
                    )
                }
                const credentials = issued.credentials
                const accessKeyId =
                    typeof credentials.accessKeyId === 'string' &&
                    credentials.accessKeyId.trim() !== ''
                        ? credentials.accessKeyId
                        : null
                const secretAccessKey =
                    typeof credentials.secretAccessKey === 'string' &&
                    credentials.secretAccessKey !== ''
                        ? credentials.secretAccessKey
                        : null
                if (accessKeyId === null || secretAccessKey === null) {
                    return yield* failRefusal(
                        new RuntimeAppG03UnavailableError(
                            'storage_provider_unavailable',
                            'Object storage credential provider returned an unusable credential'
                        ),
                        'failed',
                        { bucketId: bucket.id, ttlSeconds }
                    )
                }
                const expiresAt = parseIssuedExpiry(
                    credentials.expiresAt,
                    now,
                    ttlSeconds
                )
                const issuedAt = now

                const revokeCredential = (
                    accessKeyForRevoke: string
                ): Effect.Effect<
                    {
                        readonly ok: boolean
                        readonly unsupported: boolean
                        readonly reason: string
                    },
                    never
                > =>
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const result = await issuer.revokeBucketCredentials(
                                {
                                    accessKeyId: accessKeyForRevoke,
                                }
                            )
                            signal.throwIfAborted()
                            return result
                        },
                        catch: (cause) => cause,
                    }).pipe(
                        Effect.map((result) =>
                            typeof result === 'object' &&
                            result !== null &&
                            'ok' in result &&
                            'unsupported' in result &&
                            'reason' in result
                                ? {
                                      ok: result.ok === true,
                                      unsupported: result.unsupported === true,
                                      reason:
                                          typeof result.reason === 'string'
                                              ? result.reason
                                              : '',
                                  }
                                : {
                                      ok: false,
                                      unsupported: true,
                                      reason: 'Credential revocation failed',
                                  }
                        ),
                        Effect.catch((cause) =>
                            Effect.succeed({
                                ok: false,
                                unsupported: false,
                                reason: safeRevocationError(cause),
                            })
                        )
                    )

                const activeResult = yield* Effect.result(
                    attemptStore(
                        () =>
                            repository.activeLeasesForWorkloadBucket(
                                claims,
                                bucket.id
                            ),
                        'storage_lease_store_unavailable'
                    )
                )
                if (Result.isFailure(activeResult)) {
                    yield* revokeCredential(accessKeyId)
                    return yield* failRefusal(activeResult.failure, 'failed', {
                        bucketId: bucket.id,
                        ttlSeconds,
                    })
                }
                const revokedPriorLeaseIds: string[] = []
                for (const prior of activeResult.success) {
                    if (prior.expiresAt.getTime() <= now.getTime()) {
                        const expiredResult = yield* Effect.result(
                            attemptStore(
                                () =>
                                    repository.markLeaseStatus({
                                        claims,
                                        leaseId: prior.id,
                                        status: 'expired',
                                        revokedAt: null,
                                        lastError: null,
                                    }),
                                'storage_lease_store_unavailable'
                            )
                        )
                        if (Result.isFailure(expiredResult)) {
                            yield* revokeCredential(accessKeyId)
                            return yield* failRefusal(
                                expiredResult.failure,
                                'failed',
                                { bucketId: bucket.id, ttlSeconds }
                            )
                        }
                        continue
                    }
                    const revocation =
                        prior.accessKeyId === accessKeyId
                            ? {
                                  ok: true,
                                  unsupported: false,
                                  reason: '',
                              }
                            : yield* revokeCredential(prior.accessKeyId)
                    const markResult = yield* Effect.result(
                        attemptStore(
                            () =>
                                repository.markLeaseStatus({
                                    claims,
                                    leaseId: prior.id,
                                    status: 'revoked',
                                    revokedAt: now,
                                    lastError:
                                        revocation.ok || revocation.unsupported
                                            ? null
                                            : sanitizeProviderReason(
                                                  revocation.reason,
                                                  'Credential revocation failed'
                                              ),
                                }),
                            'storage_lease_store_unavailable'
                        )
                    )
                    if (Result.isFailure(markResult)) {
                        yield* revokeCredential(accessKeyId)
                        return yield* failRefusal(
                            markResult.failure,
                            'failed',
                            { bucketId: bucket.id, ttlSeconds }
                        )
                    }
                    revokedPriorLeaseIds.push(prior.id)
                }

                const insertedResult = yield* Effect.result(
                    attemptStore(
                        () =>
                            repository.insertLease({
                                claims,
                                bucketId: bucket.id,
                                bucketName: bucket.bucketName,
                                prefix: bucket.prefix ?? binding.prefix,
                                accessKeyId,
                                status: 'active',
                                issuedAt,
                                expiresAt,
                            }),
                        'storage_lease_store_unavailable'
                    )
                )
                if (Result.isFailure(insertedResult)) {
                    yield* revokeCredential(accessKeyId)
                    return yield* failRefusal(
                        new RuntimeAppG03UnavailableError(
                            'storage_lease_store_unavailable',
                            'The storage credential lease could not be recorded'
                        ),
                        'failed',
                        { bucketId: bucket.id, ttlSeconds }
                    )
                }
                const leaseId = insertedResult.success.id
                yield* recordRuntimeAppG03Audit(repository, {
                    claims,
                    action,
                    resourceType: 'storage_credential_lease',
                    resourceId: leaseId,
                    leaseId,
                    outcome: 'allowed',
                    metadata: { leaseId, bucketId: bucket.id, ttlSeconds },
                    createdAt: now,
                })
                return {
                    leaseId,
                    ref: boundRefResult.value,
                    status: 'active',
                    bucketId: bucket.id,
                    bucketName: bucket.bucketName,
                    endpoint: config.publicEndpoint ?? bucket.endpoint,
                    region: bucket.region,
                    prefix: bucket.prefix ?? binding.prefix,
                    forcePathStyle: bucket.forcePathStyle,
                    issuedAt: issuedAt.toISOString(),
                    expiresAt: expiresAt.toISOString(),
                    revokedPriorLeaseIds,
                    credentials: {
                        accessKeyId,
                        secretAccessKey,
                        sessionToken:
                            typeof credentials.sessionToken === 'string'
                                ? credentials.sessionToken
                                : '',
                    },
                }
            })
        }
    }
}

function mapPresignFailure(
    cause: unknown,
    configReason: string | null
): RuntimeAppG03ServiceError {
    if (cause instanceof ObjectStorageUnavailable) {
        return new RuntimeAppG03UnavailableError(
            'not_configured',
            'Object storage is not configured',
            {
                dependency: 'object_storage',
                detail: sanitizeProviderReason(cause.reason ?? configReason),
            }
        )
    }
    if (cause instanceof RuntimeNotFound) {
        return new RuntimeAppG03PreconditionError(
            'storage_binding_unavailable',
            'The workload storage binding references an unavailable bucket'
        )
    }
    if (cause instanceof RuntimeInvalid) {
        return new RuntimeAppG03PreconditionError(
            'bucket_unavailable',
            'The workload storage bucket is unavailable'
        )
    }
    if (cause instanceof RuntimeConflict) {
        return new RuntimeAppG03UnavailableError(
            'storage_provider_unavailable',
            'Object storage provider is unavailable'
        )
    }
    return new RuntimeAppG03UnavailableError(
        'storage_provider_unavailable',
        'Object storage provider is unavailable'
    )
}

export type RuntimeAppStorageServiceShape = {
    readonly volumes: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeStorageVolumes,
        RuntimeAppG03ServiceError,
        RuntimeAppG03Repository | ObjectStorageConfigPort
    >
    readonly presign: (
        claims: WorkloadAssertionClaims,
        input: {
            readonly key: string
            readonly expiresSeconds?: number | undefined
            readonly contentType?: string | undefined
        },
        method: 'GET' | 'PUT'
    ) => Effect.Effect<
        RuntimeStoragePresign,
        RuntimeAppG03ServiceError,
        | RuntimeAppG03Repository
        | ObjectStorageConfigPort
        | StorageBucketService
        | StorageBucketRepository
        | BucketS3Transport
        | RuntimeDatabasePort
        | RuntimeDb
    >
    readonly credentialRedeem: (
        claims: WorkloadAssertionClaims,
        input: {
            readonly ref: string
            readonly ttlSeconds?: number | undefined
        }
    ) => Effect.Effect<
        RuntimeStorageCredentialRedeem,
        RuntimeAppG03ServiceError,
        | RuntimeAppG03Repository
        | ObjectStorageConfigPort
        | BucketCredentialIssuerPort
    >
}
