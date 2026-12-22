import { randomUUID } from 'node:crypto'

import { Cause, Context, Effect, Result } from 'effect'

import {
    S3ObjectTooLargeError,
    createS3Client,
    createS3ServiceClient,
    type S3Client,
    type S3ServiceClient,
} from '@deployer/capabilities'
import {
    STORAGE_OBJECT_MAX_DOWNLOAD_BYTES,
    STORAGE_OBJECT_MAX_UPLOAD_BYTES,
    type StorageBucketCorsPutInput,
    type StorageBucketCorsRule,
    type StorageBucketCreateInput,
    type StorageBucketDeleteInput,
    type StorageBucketLifecyclePutInput,
    type StorageBucketLifecycleRule,
    type StorageBucketListQuery,
    type StorageBucketMeasureAllInput,
    type StorageBucketMeasureAllResult,
    type StorageBucketObjectDeleteInput,
    type StorageBucketObjectDownloadInput,
    type StorageBucketObjectListQuery,
    type StorageBucketObjectStatQuery,
    type StorageBucketObjectUploadInput,
    type StorageBucketPresignInput,
    type StorageBucketPresignPutInput,
    type StorageBucketView,
} from '@deployer/runtime-contracts/modules/storage-buckets'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

import {
    buildLifecycleConfiguration,
    decodeCredentialMaterial,
    deriveBucketStatusFromProbe,
    encodeCredentialMaterial,
    normalizeBucketPrefix,
    relativeBucketKey,
    safeBucketErrorText,
    validateBucketKey,
    validateBucketName,
    validateContinuationToken,
    validateCorsRules,
    validateExpectedEtag,
    validateLifecycleRules,
    validateListDelimiter,
    validateObjectContentType,
    validateObjectListPrefix,
    validatePresignInput,
    validateRetentionDays,
    validateUploadBase64,
} from './bucket/bucket.rules'
import { BucketCredentialIssuerPort } from './bucket-credential-issuer.port'
import {
    BucketS3Transport,
    type BucketS3TransportShape,
} from './bucket-s3-transport.port'
import { ObjectStorageConfigPort } from './object-storage-config.port'
import { ObjectStorageUnavailable } from './object-storage-unavailable.error'
import {
    StorageBucketRepository,
    type StorageBucketCredentialRecord,
    type StorageBucketRecord,
    type StorageBucketRepositoryShape,
} from './storage-bucket.repository'

import type { ObjectStorageConfig } from './object-storage/object-storage.config'

export type StorageBucketError =
    | RuntimeInvalid
    | RuntimeConflict
    | RuntimeNotFound
    | ObjectStorageUnavailable

const MAX_METERED_OBJECTS = 100_000
const MAX_SWEEP_BUCKETS = 200
const MEASURE_LEASE_MS = 5 * 60 * 1000
const DELETE_BATCH = 1_000
const MAX_LIST_LIMIT = 1000
const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function objectStorageUnavailableReason(config: ObjectStorageConfig): string {
    const missing = config.reason ?? 'Object storage is not configured'
    return `${missing}; dependency: object-storage provider; manual path: set OBJECT_STORAGE_ENDPOINT, OBJECT_STORAGE_ACCESS_KEY_ID and OBJECT_STORAGE_SECRET_ACCESS_KEY on the runtime, then restart it (or manage the bucket out of band)`
}

type Attempt<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: unknown }

function attempt<T>(run: () => Promise<T>): Promise<Attempt<T>> {
    return run().then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error })
    )
}

function statusFromError(error: unknown): number | null {
    if (
        typeof error === 'object' &&
        error !== null &&
        'status' in error &&
        typeof (error as { status?: unknown }).status === 'number'
    ) {
        return (error as { status: number }).status
    }
    return null
}

export class StorageBucketServiceImpl {
    private toView(
        record: StorageBucketRecord,
        publicEndpoint: string | null
    ): StorageBucketView {
        return {
            id: record.id,
            projectId: record.projectId,
            name: record.name,
            backend: record.backend,
            endpoint: publicEndpoint ?? record.endpoint,
            region: record.region,
            bucketName: record.bucketName,
            prefix: record.prefix,
            forcePathStyle: record.forcePathStyle,
            accessKeyId: record.accessKeyId,
            hasSecret: record.hasSecret,
            status: record.status,
            cors: record.cors,
            lifecycle: record.lifecycle,
            retentionDays: record.retentionDays,
            sizeBytes: record.sizeBytes,
            objectCount: record.objectCount,
            lastMeasuredAt: record.lastMeasuredAt?.toISOString() ?? null,
            lastError: record.lastError,
            delivery: 'object-store',
            createdAt: record.createdAt.toISOString(),
            updatedAt: record.updatedAt.toISOString(),
        }
    }

    private serviceClient(
        config: ObjectStorageConfig,
        transport: BucketS3TransportShape
    ): Effect.Effect<S3ServiceClient, ObjectStorageUnavailable> {
        return Effect.gen(function* () {
            if (
                !config.available ||
                config.endpoint === null ||
                config.accessKeyId === null ||
                config.secretAccessKey === null
            ) {
                return yield* Effect.fail(
                    new ObjectStorageUnavailable({
                        reason: objectStorageUnavailableReason(config),
                    })
                )
            }
            return createS3ServiceClient({
                endpoint: config.endpoint,
                region: config.region,
                credentials: {
                    accessKeyId: config.accessKeyId,
                    secretAccessKey: config.secretAccessKey,
                },
                ...(transport.fetch === undefined
                    ? {}
                    : { fetch: transport.fetch }),
                now: transport.now,
            })
        })
    }

    private bucketClient(
        record: StorageBucketRecord,
        sealedSecret: string,
        transport: BucketS3TransportShape
    ): Effect.Effect<S3Client, RuntimeInvalid> {
        return Effect.gen(function* () {
            const material = decodeCredentialMaterial(sealedSecret)
            if (material === null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'The bucket credential is unreadable; rotate it before use',
                    })
                )
            }
            return createS3Client({
                endpoint: record.endpoint,
                region: record.region,
                bucket: record.bucketName,
                ...(record.prefix === null ? {} : { prefix: record.prefix }),
                forcePathStyle: record.forcePathStyle,
                credentials: {
                    accessKeyId: record.accessKeyId,
                    secretAccessKey: material.secretAccessKey,
                    ...(material.sessionToken === null
                        ? {}
                        : { sessionToken: material.sessionToken }),
                },
                ...(transport.fetch === undefined
                    ? {}
                    : { fetch: transport.fetch }),
                now: transport.now,
            })
        })
    }

    /**
     * Resolve the credential-bearing bucket and an S3 client for object-browser
     * operations. Missing provider configuration/endpoint is a typed 424 naming
     * the dependency and manual path; an unreadable credential is typed 400.
     */
    private objectClient(
        id: string,
        options: {
            readonly requireReady?: boolean
            readonly measure?: boolean
        } = {}
    ) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const config = yield* ObjectStorageConfigPort
            const transport = yield* BucketS3Transport
            if (!config.available) {
                return yield* Effect.fail(
                    new ObjectStorageUnavailable({
                        reason: objectStorageUnavailableReason(config),
                    })
                )
            }
            const record = yield* repository.findByIdWithCredential(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            if (options.requireReady) {
                if (record.status !== 'ready') {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Bucket "${record.name}" is ${record.status}; only a ready bucket can sign or transfer objects`,
                        })
                    )
                }
            } else if (options.measure) {
                if (
                    record.status === 'provisioning' ||
                    record.status === 'deleting'
                ) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `Bucket "${record.name}" is ${record.status}; metering runs only on a provisioned bucket`,
                        })
                    )
                }
            } else if (
                record.status !== 'ready' &&
                record.status !== 'degraded'
            ) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Bucket "${record.name}" is ${record.status}; object operations need a ready or degraded bucket`,
                    })
                )
            }
            if (record.endpoint.trim() === '') {
                return yield* Effect.fail(
                    new ObjectStorageUnavailable({
                        reason: 'The bucket has no object-storage endpoint; dependency: object-storage provider; manual path: configure OBJECT_STORAGE_ENDPOINT and recreate or repair the bucket row',
                    })
                )
            }
            if (!record.hasSecret || record.sealedSecret.trim() === '') {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Bucket "${record.name}" has no readable credential; rotate it before use`,
                    })
                )
            }
            const client = yield* this.bucketClient(
                record,
                record.sealedSecret,
                transport
            )
            return { record, client, config, transport }
        })
    }

    private markFailed<E>(
        repository: StorageBucketRepositoryShape,
        id: string,
        cause: unknown,
        failure: E
    ) {
        return Effect.gen(function* () {
            yield* repository
                .update(id, {
                    status: 'failed',
                    lastError: safeBucketErrorText(cause),
                })
                .pipe(Effect.ignore)
            return yield* Effect.fail(failure)
        })
    }

    private async emptyBucket(client: S3Client): Promise<{
        readonly ok: boolean
        readonly deleted: number
        readonly error: unknown
    }> {
        let deleted = 0
        for (;;) {
            const listing = await client.listAllObjects('', {
                maxObjects: DELETE_BATCH,
            })
            if (listing.objects.length === 0) {
                return { ok: true, deleted, error: null }
            }
            for (const object of listing.objects) {
                await client.deleteObject(object.key)
                deleted += 1
                if (deleted > MAX_METERED_OBJECTS) {
                    return {
                        ok: false,
                        deleted,
                        error: new Error(
                            `The bucket holds more than ${String(MAX_METERED_OBJECTS)} objects; empty it out of band`
                        ),
                    }
                }
            }
            if (!listing.truncated) {
                return { ok: true, deleted, error: null }
            }
        }
    }

    create(input: StorageBucketCreateInput) {
        return Effect.gen({ self: this }, function* () {
            const name = validateBucketName(input.name)
            if (!name.ok)
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: name.reason })
                )
            const prefix = normalizeBucketPrefix(input.prefix ?? null)
            if (!prefix.ok)
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: prefix.reason })
                )
            const cors = validateCorsRules(input.cors)
            if (!cors.ok)
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: cors.reason })
                )
            const lifecycle = validateLifecycleRules(input.lifecycle)
            if (!lifecycle.ok)
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: lifecycle.reason })
                )
            const retention = validateRetentionDays(input.retentionDays ?? null)
            if (!retention.ok)
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: retention.reason })
                )

            const repository = yield* StorageBucketRepository
            const config = yield* ObjectStorageConfigPort
            const transport = yield* BucketS3Transport

            const existing = yield* repository.findByName(name.value)
            if (existing !== null) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `A bucket named "${name.value}" already exists`,
                    })
                )
            }

            const region =
                input.region === undefined || input.region.trim() === ''
                    ? config.region
                    : input.region.trim()

            // Fail closed BEFORE a row exists when the backend is not usable.
            const service = yield* this.serviceClient(config, transport)

            const row = yield* repository.insert({
                projectId: input.projectId ?? null,
                name: name.value,
                backend: config.backend,
                endpoint: config.endpoint ?? '',
                region,
                bucketName: name.value,
                prefix: prefix.value,
                forcePathStyle: config.forcePathStyle,
                accessKeyId: '',
                sealedSecret: '',
                status: 'provisioning',
                cors: null,
                lifecycle: null,
                retentionDays: null,
            })

            // 1. The backend bucket must exist before the row can claim success.
            const created = yield* Effect.promise(() =>
                attempt(() => service.createBucket(name.value, { region }))
            )
            if (!created.ok) {
                if (statusFromError(created.error) === 409) {
                    const owner = yield* repository.findByBackendBucket(
                        config.endpoint ?? '',
                        name.value
                    )
                    const reason =
                        owner !== null && owner.id !== row.id
                            ? `The backend bucket "${name.value}" already exists and is owned by another managed bucket`
                            : `The backend bucket "${name.value}" already exists on the object-storage backend; refusing to adopt an existing bucket`
                    return yield* this.markFailed(
                        repository,
                        row.id,
                        created.error,
                        new RuntimeConflict({ reason })
                    )
                }
                return yield* this.markFailed(
                    repository,
                    row.id,
                    created.error,
                    new RuntimeConflict({
                        reason: `Could not create the bucket "${name.value}": ${safeBucketErrorText(created.error)}`,
                    })
                )
            }

            // 2. A per-bucket credential: MinIO mints one, external S3 is
            //    operator-managed and must be supplied (never fabricated).
            let credential: {
                readonly accessKeyId: string
                readonly secretAccessKey: string
                readonly sessionToken: string | null
            }
            if (config.backend === 'minio') {
                const issuer = yield* BucketCredentialIssuerPort
                const issued = yield* Effect.promise(() =>
                    attempt(() =>
                        issuer.issueBucketCredentials({
                            bucketName: name.value,
                            prefix: prefix.value,
                        })
                    )
                )
                if (!issued.ok) {
                    return yield* this.markFailed(
                        repository,
                        row.id,
                        issued.error,
                        new RuntimeConflict({
                            reason: `Could not create a credential for "${name.value}": ${safeBucketErrorText(issued.error)}`,
                        })
                    )
                }
                if (!issued.value.ok) {
                    return yield* this.markFailed(
                        repository,
                        row.id,
                        issued.value.reason,
                        new ObjectStorageUnavailable({
                            reason: issued.value.reason,
                        })
                    )
                }
                credential = {
                    accessKeyId: issued.value.credentials.accessKeyId,
                    secretAccessKey: issued.value.credentials.secretAccessKey,
                    sessionToken: issued.value.credentials.sessionToken ?? null,
                }
            } else {
                if (input.credentials === undefined) {
                    return yield* this.markFailed(
                        repository,
                        row.id,
                        'External S3 credentials are operator-managed',
                        new ObjectStorageUnavailable({
                            reason: 'External S3 buckets need operator-managed IAM keys: supply credentials.accessKeyId and credentials.secretAccessKey on create',
                        })
                    )
                }
                credential = {
                    accessKeyId: input.credentials.accessKeyId,
                    secretAccessKey: input.credentials.secretAccessKey,
                    sessionToken: input.credentials.sessionToken ?? null,
                }
            }

            // 3. Optional CORS. Persist only after the backend accepted it.
            let appliedCors: StorageBucketCorsRule[] | null = null
            if (cors.value.length > 0) {
                const client = yield* this.bucketClient(
                    {
                        ...row,
                        accessKeyId: credential.accessKeyId,
                    },
                    encodeCredentialMaterial({
                        secretAccessKey: credential.secretAccessKey,
                        sessionToken: credential.sessionToken,
                    }),
                    transport
                )
                const applied = yield* Effect.promise(() =>
                    attempt(() => client.putBucketCors(cors.value))
                )
                if (!applied.ok) {
                    return yield* this.markFailed(
                        repository,
                        row.id,
                        applied.error,
                        new RuntimeConflict({
                            reason: `Could not apply the CORS configuration to "${name.value}": ${safeBucketErrorText(applied.error)}`,
                        })
                    )
                }
                appliedCors = cors.value
            }

            // 4. Lifecycle/retention, likewise persisted only after success.
            const lifecycleConfig = buildLifecycleConfiguration({
                rules: lifecycle.value,
                retentionDays: retention.value,
                prefix: prefix.value,
            })
            if (!lifecycleConfig.ok) {
                return yield* this.markFailed(
                    repository,
                    row.id,
                    lifecycleConfig.reason,
                    new RuntimeInvalid({ reason: lifecycleConfig.reason })
                )
            }
            let appliedLifecycle: StorageBucketLifecycleRule[] | null = null
            if (lifecycleConfig.value.length > 0) {
                const client = yield* this.bucketClient(
                    {
                        ...row,
                        accessKeyId: credential.accessKeyId,
                    },
                    encodeCredentialMaterial({
                        secretAccessKey: credential.secretAccessKey,
                        sessionToken: credential.sessionToken,
                    }),
                    transport
                )
                const applied = yield* Effect.promise(() =>
                    attempt(() =>
                        client.putBucketLifecycle(lifecycleConfig.value)
                    )
                )
                if (!applied.ok) {
                    return yield* this.markFailed(
                        repository,
                        row.id,
                        applied.error,
                        new RuntimeConflict({
                            reason: `Could not apply the lifecycle configuration to "${name.value}": ${safeBucketErrorText(applied.error)}`,
                        })
                    )
                }
                appliedLifecycle = lifecycleConfig.value
            }

            // 5. Only now is the bucket ready.
            const ready = yield* repository.update(row.id, {
                accessKeyId: credential.accessKeyId,
                sealedSecret: encodeCredentialMaterial({
                    secretAccessKey: credential.secretAccessKey,
                    sessionToken: credential.sessionToken,
                }),
                status: 'ready',
                lastError: null,
                cors: appliedCors,
                lifecycle: appliedLifecycle,
                retentionDays: retention.value,
            })
            return this.toView(ready, config.publicEndpoint)
        })
    }

    list(query: StorageBucketListQuery) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const config = yield* ObjectStorageConfigPort
            const page = yield* repository.list({
                projectId: query.projectId,
                status: query.status,
                name: query.name,
                limit: query.limit,
                offset: query.offset,
            })
            return {
                data: page.data.map((record) =>
                    this.toView(record, config.publicEndpoint)
                ),
                total: page.total,
            }
        })
    }

    findById(id: string) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const record = yield* repository.findById(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            const config = yield* ObjectStorageConfigPort
            return this.toView(record, config.publicEndpoint)
        })
    }

    remove(id: string, input: StorageBucketDeleteInput) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const transport = yield* BucketS3Transport
            const record = yield* repository.findByIdWithCredential(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            if (record.status === 'provisioning') {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: 'Refusing to delete a bucket while it is still provisioning',
                    })
                )
            }
            const config = yield* ObjectStorageConfigPort
            const service = yield* this.serviceClient(config, transport)
            const client = yield* this.bucketClient(
                record,
                record.sealedSecret,
                transport
            )

            if (input.force) {
                const emptied = yield* Effect.promise(() =>
                    this.emptyBucket(client)
                )
                if (!emptied.ok) {
                    return yield* this.markFailed(
                        repository,
                        id,
                        emptied.error,
                        new RuntimeConflict({
                            reason: `Could not empty the bucket "${record.name}": ${safeBucketErrorText(emptied.error)}`,
                        })
                    )
                }
            } else {
                const listing = yield* Effect.promise(() =>
                    attempt(() => client.listAllObjects('', { maxObjects: 1 }))
                )
                if (!listing.ok) {
                    return yield* this.markFailed(
                        repository,
                        id,
                        listing.error,
                        new RuntimeConflict({
                            reason: `Could not inspect the bucket "${record.name}": ${safeBucketErrorText(listing.error)}`,
                        })
                    )
                }
                if (listing.value.objects.length > 0) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `The bucket "${record.name}" is not empty; pass force to delete its objects first`,
                        })
                    )
                }
            }

            yield* repository
                .update(id, { status: 'deleting' })
                .pipe(Effect.ignore)
            const deleted = yield* Effect.promise(() =>
                attempt(() => service.deleteBucket(record.bucketName))
            )
            if (!deleted.ok && statusFromError(deleted.error) !== 404) {
                return yield* this.markFailed(
                    repository,
                    id,
                    deleted.error,
                    new RuntimeConflict({
                        reason: `Could not delete the bucket "${record.name}": ${safeBucketErrorText(deleted.error)}`,
                    })
                )
            }
            // Best effort: remove the credential with the bucket. MinIO
            // temporary credentials are expired by the backend; the row (and its
            // sealed material) is deleted below either way.
            if (record.backend === 'minio') {
                const issuer = yield* BucketCredentialIssuerPort
                yield* Effect.promise(() =>
                    attempt(() =>
                        issuer.revokeBucketCredentials({
                            accessKeyId: record.accessKeyId,
                        })
                    )
                )
            }
            const removed = yield* repository.remove(id)
            if (!removed) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            return {
                success: true,
                message: input.force
                    ? `Bucket "${record.name}" was emptied and deleted`
                    : `Bucket "${record.name}" was deleted`,
            }
        })
    }

    rotateCredentials(id: string) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const config = yield* ObjectStorageConfigPort
            const record = yield* repository.findByIdWithCredential(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            if (record.status !== 'ready' && record.status !== 'degraded') {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Bucket "${record.name}" is ${record.status}; a credential can only be rotated on a ready or degraded bucket`,
                    })
                )
            }
            if (
                config.backend === 'external-s3' ||
                record.backend === 'external-s3'
            ) {
                return yield* Effect.fail(
                    new ObjectStorageUnavailable({
                        reason: 'External S3 credentials are operator-managed; rotate them in the operator IAM and update the bucket',
                    })
                )
            }
            const issuer = yield* BucketCredentialIssuerPort
            const issued = yield* Effect.promise(() =>
                attempt(() =>
                    issuer.issueBucketCredentials({
                        bucketName: record.bucketName,
                        prefix: record.prefix,
                    })
                )
            )
            if (!issued.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not rotate the credential for "${record.name}": ${safeBucketErrorText(issued.error)}`,
                    })
                )
            }
            if (!issued.value.ok) {
                return yield* Effect.fail(
                    new ObjectStorageUnavailable({
                        reason: issued.value.reason,
                    })
                )
            }
            const revoked = [
                ...new Set(
                    [...record.revokedAccessKeyIds, record.accessKeyId].filter(
                        (keyId) => keyId.trim() !== ''
                    )
                ),
            ]
            const updated = yield* repository.update(id, {
                accessKeyId: issued.value.credentials.accessKeyId,
                sealedSecret: encodeCredentialMaterial({
                    secretAccessKey: issued.value.credentials.secretAccessKey,
                    sessionToken: issued.value.credentials.sessionToken ?? null,
                }),
                revokedAccessKeyIds: revoked,
                lastError: null,
            })
            // Best effort: MinIO temporary credentials expire on their own, so
            // an unsupported revocation is recorded locally by the id list above.
            yield* Effect.promise(() =>
                attempt(() =>
                    issuer.revokeBucketCredentials({
                        accessKeyId: record.accessKeyId,
                    })
                )
            )
            return this.toView(updated, config.publicEndpoint)
        })
    }

    presignGet(id: string, input: StorageBucketPresignInput) {
        return this.presign(id, input, 'GET')
    }

    presignPut(id: string, input: StorageBucketPresignPutInput) {
        return this.presign(id, input, 'PUT')
    }

    private presign(
        id: string,
        input: StorageBucketPresignInput | StorageBucketPresignPutInput,
        method: 'GET' | 'PUT'
    ) {
        return Effect.gen({ self: this }, function* () {
            const validated = validatePresignInput({
                key: input.key,
                expiresSeconds: input.expiresSeconds,
            })
            if (!validated.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: validated.reason })
                )
            }
            const repository = yield* StorageBucketRepository
            const transport = yield* BucketS3Transport
            const config = yield* ObjectStorageConfigPort
            if (!config.available) {
                return yield* Effect.fail(
                    new ObjectStorageUnavailable({
                        reason: objectStorageUnavailableReason(config),
                    })
                )
            }
            const record = yield* repository.findByIdWithCredential(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            if (record.endpoint.trim() === '') {
                return yield* Effect.fail(
                    new ObjectStorageUnavailable({
                        reason: 'The bucket has no object-storage endpoint; dependency: object-storage provider; manual path: configure OBJECT_STORAGE_ENDPOINT and recreate or repair the bucket row',
                    })
                )
            }
            if (record.status !== 'ready') {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Bucket "${record.name}" is ${record.status}; only a ready bucket can sign a URL`,
                    })
                )
            }
            const client = yield* this.bucketClient(
                record,
                record.sealedSecret,
                transport
            )
            const contentType =
                'contentType' in input ? input.contentType : undefined
            const signed = yield* Effect.promise(() =>
                attempt(() =>
                    method === 'GET'
                        ? client.presignGetObject(
                              validated.value.key,
                              validated.value.expiresSeconds
                          )
                        : client.presignPutObject(
                              validated.value.key,
                              validated.value.expiresSeconds,
                              contentType
                          )
                )
            )
            if (!signed.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not sign the URL for "${record.name}": ${safeBucketErrorText(signed.error)}`,
                    })
                )
            }
            return signed.value
        })
    }

    // ── Object browser (H08) ────────────────────────────────────────────────

    objectsList(id: string, query: StorageBucketObjectListQuery) {
        return Effect.gen({ self: this }, function* () {
            const prefix = validateObjectListPrefix(query.prefix)
            if (!prefix.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: prefix.reason })
                )
            }
            const delimiter = validateListDelimiter(query.delimiter)
            if (!delimiter.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: delimiter.reason })
                )
            }
            const token = validateContinuationToken(query.continuationToken)
            if (!token.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: token.reason })
                )
            }
            if (
                !Number.isSafeInteger(query.limit) ||
                query.limit < 1 ||
                query.limit > MAX_LIST_LIMIT
            ) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `List limit must be between 1 and ${String(MAX_LIST_LIMIT)}`,
                    })
                )
            }
            const { record, client } = yield* this.objectClient(id)
            const page = yield* Effect.promise(() =>
                attempt(() =>
                    client.listObjectsPage({
                        ...(prefix.value === null
                            ? {}
                            : { prefix: prefix.value }),
                        ...(delimiter.value === null
                            ? {}
                            : { delimiter: delimiter.value }),
                        continuationToken: token.value,
                        maxKeys: query.limit,
                    })
                )
            )
            if (!page.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not list objects in "${record.name}": ${safeBucketErrorText(page.error)}`,
                    })
                )
            }
            return {
                bucketId: record.id,
                prefix: prefix.value,
                delimiter: delimiter.value,
                objects: page.value.objects.map((object) => ({
                    key: relativeBucketKey(object.key, record.prefix),
                    sizeBytes: object.sizeBytes,
                    etag: object.etag,
                })),
                commonPrefixes: page.value.commonPrefixes.map((common) =>
                    relativeBucketKey(common, record.prefix)
                ),
                nextContinuationToken: page.value.nextContinuationToken,
                isTruncated: page.value.isTruncated,
            }
        })
    }

    objectsStat(id: string, query: StorageBucketObjectStatQuery) {
        return Effect.gen({ self: this }, function* () {
            const key = validateBucketKey(query.key)
            if (!key.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: key.reason })
                )
            }
            const { record, client } = yield* this.objectClient(id)
            const head = yield* Effect.promise(() =>
                attempt(() => client.headObject(key.value))
            )
            if (!head.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not read the object metadata in "${record.name}": ${safeBucketErrorText(head.error)}`,
                    })
                )
            }
            if (head.value === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Object "${key.value}" was not found in bucket "${record.name}"`,
                    })
                )
            }
            return {
                bucketId: record.id,
                key: key.value,
                sizeBytes: head.value.sizeBytes,
                etag: head.value.etag,
                sha256: head.value.sha256,
                contentType: head.value.contentType,
            }
        })
    }

    objectsDownload(id: string, input: StorageBucketObjectDownloadInput) {
        return Effect.gen({ self: this }, function* () {
            const key = validateBucketKey(input.key)
            if (!key.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: key.reason })
                )
            }
            const { record, client } = yield* this.objectClient(id, {
                requireReady: true,
            })
            const head = yield* Effect.promise(() =>
                attempt(() => client.headObject(key.value))
            )
            if (!head.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not inspect "${key.value}" in "${record.name}": ${safeBucketErrorText(head.error)}`,
                    })
                )
            }
            if (head.value === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Object "${key.value}" was not found in bucket "${record.name}"`,
                    })
                )
            }
            if (
                head.value.sizeBytes !== null &&
                head.value.sizeBytes > STORAGE_OBJECT_MAX_DOWNLOAD_BYTES
            ) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Object "${key.value}" is ${String(head.value.sizeBytes)} bytes, above the ${String(STORAGE_OBJECT_MAX_DOWNLOAD_BYTES)} byte download limit; use objects.presignGet for a signed download URL`,
                    })
                )
            }
            const object = yield* Effect.promise(() =>
                attempt(() =>
                    client.getObject(key.value, {
                        maxBytes: STORAGE_OBJECT_MAX_DOWNLOAD_BYTES,
                    })
                )
            )
            if (!object.ok) {
                if (object.error instanceof S3ObjectTooLargeError) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Object "${key.value}" is above the ${String(STORAGE_OBJECT_MAX_DOWNLOAD_BYTES)} byte download limit; use objects.presignGet for a signed download URL`,
                        })
                    )
                }
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not download "${key.value}" from "${record.name}": ${safeBucketErrorText(object.error)}`,
                    })
                )
            }
            if (object.value === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Object "${key.value}" was not found in bucket "${record.name}"`,
                    })
                )
            }
            return {
                bucketId: record.id,
                key: key.value,
                sizeBytes: object.value.body.byteLength,
                etag: object.value.etag ?? head.value.etag,
                sha256: object.value.sha256 ?? head.value.sha256,
                contentType: object.value.contentType ?? head.value.contentType,
                bodyBase64: Buffer.from(object.value.body).toString('base64'),
            }
        })
    }

    objectsUpload(id: string, input: StorageBucketObjectUploadInput) {
        return Effect.gen({ self: this }, function* () {
            const key = validateBucketKey(input.key)
            if (!key.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: key.reason })
                )
            }
            const body = validateUploadBase64(
                input.bodyBase64,
                STORAGE_OBJECT_MAX_UPLOAD_BYTES
            )
            if (!body.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: body.reason })
                )
            }
            const contentType = validateObjectContentType(input.contentType)
            if (!contentType.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: contentType.reason })
                )
            }
            const bytes = new Uint8Array(
                Buffer.from(body.value.base64, 'base64')
            )
            if (bytes.byteLength > STORAGE_OBJECT_MAX_UPLOAD_BYTES) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Upload exceeds the ${String(STORAGE_OBJECT_MAX_UPLOAD_BYTES)} byte limit; use objects.presignPut for a signed upload URL`,
                    })
                )
            }
            const { record, client } = yield* this.objectClient(id, {
                requireReady: true,
            })
            const uploaded = yield* Effect.promise(() =>
                attempt(() =>
                    client.putObject(key.value, bytes, {
                        ...(contentType.value === null
                            ? {}
                            : { contentType: contentType.value }),
                    })
                )
            )
            if (!uploaded.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not upload "${key.value}" to "${record.name}": ${safeBucketErrorText(uploaded.error)}`,
                    })
                )
            }
            return {
                bucketId: record.id,
                key: key.value,
                sizeBytes: uploaded.value.sizeBytes,
                etag: uploaded.value.etag,
                sha256: uploaded.value.sha256,
                contentType: uploaded.value.contentType,
            }
        })
    }

    objectsPresignGet(id: string, input: StorageBucketPresignInput) {
        return this.objectPresign(id, input, 'GET')
    }

    objectsPresignPut(id: string, input: StorageBucketPresignPutInput) {
        return this.objectPresign(id, input, 'PUT')
    }

    private objectPresign(
        id: string,
        input: StorageBucketPresignInput | StorageBucketPresignPutInput,
        method: 'GET' | 'PUT'
    ) {
        return Effect.gen({ self: this }, function* () {
            const validated = validatePresignInput({
                key: input.key,
                expiresSeconds: input.expiresSeconds,
            })
            if (!validated.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: validated.reason })
                )
            }
            const contentType =
                'contentType' in input ? input.contentType : undefined
            if (contentType !== undefined) {
                const checked = validateObjectContentType(contentType)
                if (!checked.ok) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({ reason: checked.reason })
                    )
                }
            }
            const { record, client } = yield* this.objectClient(id, {
                requireReady: true,
            })
            const signed = yield* Effect.promise(() =>
                attempt(() =>
                    method === 'GET'
                        ? client.presignGetObject(
                              validated.value.key,
                              validated.value.expiresSeconds
                          )
                        : client.presignPutObject(
                              validated.value.key,
                              validated.value.expiresSeconds,
                              contentType
                          )
                )
            )
            if (!signed.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not sign the URL for "${record.name}": ${safeBucketErrorText(signed.error)}`,
                    })
                )
            }
            return signed.value
        })
    }

    objectsDelete(id: string, input: StorageBucketObjectDeleteInput) {
        return Effect.gen({ self: this }, function* () {
            const confirmed: unknown = input.confirm
            if (confirmed !== true) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'Deleting an object requires explicit confirmation (confirm: true)',
                    })
                )
            }
            const key = validateBucketKey(input.key)
            if (!key.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: key.reason })
                )
            }
            const expectedEtag = validateExpectedEtag(input.expectedEtag)
            if (!expectedEtag.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: expectedEtag.reason })
                )
            }
            const { record, client } = yield* this.objectClient(id)
            const head = yield* Effect.promise(() =>
                attempt(() => client.headObject(key.value))
            )
            if (!head.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not inspect "${key.value}" in "${record.name}": ${safeBucketErrorText(head.error)}`,
                    })
                )
            }
            if (head.value === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Object "${key.value}" was not found in bucket "${record.name}"`,
                    })
                )
            }
            if (
                expectedEtag.value !== null &&
                (head.value.etag === null ||
                    head.value.etag !== expectedEtag.value)
            ) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Object "${key.value}" changed (expected ETag ${expectedEtag.value}, live ETag ${head.value.etag ?? 'absent'}); refresh the object metadata and retry`,
                    })
                )
            }
            const deleted = yield* Effect.promise(() =>
                attempt(() =>
                    client.deleteObject(
                        key.value,
                        expectedEtag.value === null
                            ? {}
                            : { ifMatch: expectedEtag.value }
                    )
                )
            )
            if (!deleted.ok) {
                const etagConflict = statusFromError(deleted.error) === 412
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: etagConflict
                            ? `Object "${key.value}" changed before delete (conditional If-Match refused); refresh the object metadata and retry`
                            : `Could not delete "${key.value}" from "${record.name}": ${safeBucketErrorText(deleted.error)}`,
                    })
                )
            }
            if (!deleted.value) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Object "${key.value}" was not found in bucket "${record.name}"`,
                    })
                )
            }
            return { success: true, key: key.value }
        })
    }

    getCors(id: string) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const transport = yield* BucketS3Transport
            const record = yield* repository.findByIdWithCredential(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            yield* this.assertConfigurable(record)
            const client = yield* this.bucketClient(
                record,
                record.sealedSecret,
                transport
            )
            const rules = yield* Effect.promise(() =>
                attempt(() => client.getBucketCors())
            )
            if (!rules.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not read the CORS configuration of "${record.name}": ${safeBucketErrorText(rules.error)}`,
                    })
                )
            }
            return {
                rules: rules.value === null ? null : toCorsView(rules.value),
            }
        })
    }

    putCors(id: string, input: StorageBucketCorsPutInput) {
        return Effect.gen({ self: this }, function* () {
            const validated = validateCorsRules(input.rules)
            if (!validated.ok || validated.value.length === 0) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: validated.ok
                            ? 'A CORS configuration needs at least one rule'
                            : validated.reason,
                    })
                )
            }
            const repository = yield* StorageBucketRepository
            const transport = yield* BucketS3Transport
            const record = yield* repository.findByIdWithCredential(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            yield* this.assertConfigurable(record)
            const client = yield* this.bucketClient(
                record,
                record.sealedSecret,
                transport
            )
            const applied = yield* Effect.promise(() =>
                attempt(() => client.putBucketCors(validated.value))
            )
            if (!applied.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not apply the CORS configuration to "${record.name}": ${safeBucketErrorText(applied.error)}`,
                    })
                )
            }
            yield* repository.update(id, { cors: validated.value })
            return { rules: validated.value }
        })
    }

    deleteCors(id: string) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const transport = yield* BucketS3Transport
            const record = yield* repository.findByIdWithCredential(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            yield* this.assertConfigurable(record)
            const client = yield* this.bucketClient(
                record,
                record.sealedSecret,
                transport
            )
            const cleared = yield* Effect.promise(() =>
                attempt(() => client.deleteBucketCors())
            )
            if (!cleared.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not clear the CORS configuration of "${record.name}": ${safeBucketErrorText(cleared.error)}`,
                    })
                )
            }
            yield* repository.update(id, { cors: null })
            return { success: true }
        })
    }

    getLifecycle(id: string) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const transport = yield* BucketS3Transport
            const record = yield* repository.findByIdWithCredential(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            yield* this.assertConfigurable(record)
            const client = yield* this.bucketClient(
                record,
                record.sealedSecret,
                transport
            )
            const rules = yield* Effect.promise(() =>
                attempt(() => client.getBucketLifecycle())
            )
            if (!rules.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not read the lifecycle configuration of "${record.name}": ${safeBucketErrorText(rules.error)}`,
                    })
                )
            }
            return {
                rules: rules.value,
                retentionDays: record.retentionDays,
            }
        })
    }

    putLifecycle(id: string, input: StorageBucketLifecyclePutInput) {
        return Effect.gen({ self: this }, function* () {
            const rules = validateLifecycleRules(input.rules ?? [])
            if (!rules.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: rules.reason })
                )
            }
            const retention = validateRetentionDays(input.retentionDays ?? null)
            if (!retention.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: retention.reason })
                )
            }
            const repository = yield* StorageBucketRepository
            const transport = yield* BucketS3Transport
            const record = yield* repository.findByIdWithCredential(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            yield* this.assertConfigurable(record)
            const configuration = buildLifecycleConfiguration({
                rules: rules.value,
                retentionDays: retention.value,
                prefix: record.prefix,
            })
            if (!configuration.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: configuration.reason })
                )
            }
            if (configuration.value.length === 0) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'Provide lifecycle rules or retentionDays; use DELETE to clear the configuration',
                    })
                )
            }
            const client = yield* this.bucketClient(
                record,
                record.sealedSecret,
                transport
            )
            const applied = yield* Effect.promise(() =>
                attempt(() => client.putBucketLifecycle(configuration.value))
            )
            if (!applied.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not apply the lifecycle configuration to "${record.name}": ${safeBucketErrorText(applied.error)}`,
                    })
                )
            }
            yield* repository.update(id, {
                lifecycle: configuration.value,
                retentionDays: retention.value,
            })
            return {
                rules: configuration.value,
                retentionDays: retention.value,
            }
        })
    }

    deleteLifecycle(id: string) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const transport = yield* BucketS3Transport
            const record = yield* repository.findByIdWithCredential(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            yield* this.assertConfigurable(record)
            const client = yield* this.bucketClient(
                record,
                record.sealedSecret,
                transport
            )
            const cleared = yield* Effect.promise(() =>
                attempt(() => client.deleteBucketLifecycle())
            )
            if (!cleared.ok) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not clear the lifecycle configuration of "${record.name}": ${safeBucketErrorText(cleared.error)}`,
                    })
                )
            }
            yield* repository.update(id, {
                lifecycle: null,
                retentionDays: null,
            })
            return { success: true }
        })
    }

    usage(id: string, limit: number) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const record = yield* repository.findById(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            const samples = yield* repository.listUsageSamples(id, limit)
            return {
                bucketId: record.id,
                sizeBytes: record.sizeBytes,
                objectCount: record.objectCount,
                measuredAt: record.lastMeasuredAt?.toISOString() ?? null,
                truncated: record.lastMeasureTruncated,
                samples: samples.map((sample) => ({
                    measuredAt: sample.measuredAt.toISOString(),
                    sizeBytes: sample.sizeBytes,
                    objectCount: sample.objectCount,
                    truncated: sample.truncated,
                })),
            }
        })
    }

    measure(id: string) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const { record, client, transport } = yield* this.objectClient(id, {
                measure: true,
            })
            const listing = yield* Effect.promise(() =>
                attempt(() =>
                    client.listAllObjects('', {
                        maxObjects: MAX_METERED_OBJECTS,
                    })
                )
            )
            if (!listing.ok) {
                yield* repository
                    .update(id, {
                        status: 'degraded',
                        lastError: safeBucketErrorText(listing.error),
                    })
                    .pipe(Effect.ignore)
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Could not measure "${record.name}": ${safeBucketErrorText(listing.error)}`,
                    })
                )
            }
            const measuredAt = transport.now()
            const updated = yield* repository.recordUsage(id, {
                sizeBytes: listing.value.sizeBytes,
                objectCount: listing.value.objects.length,
                measuredAt,
                truncated: listing.value.truncated,
            })
            return {
                bucketId: updated.id,
                sizeBytes: updated.sizeBytes,
                objectCount: updated.objectCount,
                measuredAt: measuredAt.toISOString(),
                truncated: listing.value.truncated,
            }
        })
    }

    measureAll(
        input: StorageBucketMeasureAllInput = {},
        actorId: string | null = null
    ) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const transport = yield* BucketS3Transport
            const owner = randomUUID()
            const claimedAt = transport.now()
            const claim = yield* repository.claimMeasureLease(
                owner,
                claimedAt,
                MEASURE_LEASE_MS
            )
            if (!claim.acquired) {
                const holder =
                    claim.owner === null
                        ? 'another sweep'
                        : `lease ${claim.owner}`
                const until =
                    claim.expiresAt === null
                        ? ''
                        : ` until ${claim.expiresAt.toISOString()}`
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `measure_in_progress: a measure-all sweep is already running (${holder}${until}); wait for it or retry after the lease expires`,
                    })
                )
            }

            let runId: string | null = null
            let measuredProgress = 0
            let failedProgress: { bucketId: string; reason: string }[] = []
            let truncatedProgress = false
            const sweep = Effect.gen({ self: this }, function* () {
                const run = yield* repository.createMeasureRun({
                    trigger: input.trigger ?? 'manual',
                    actorId,
                    startedAt: claimedAt,
                })
                runId = run.id
                const candidates = yield* repository.measurementCandidates(
                    MAX_SWEEP_BUCKETS + 1
                )
                const truncated = candidates.length > MAX_SWEEP_BUCKETS
                truncatedProgress = truncated
                const visited = candidates.slice(0, MAX_SWEEP_BUCKETS)
                const failed: { bucketId: string; reason: string }[] = []
                let measured = 0
                let leaseLostReason: string | null = null
                for (const candidate of visited) {
                    const renewed = yield* repository.renewMeasureLease(
                        owner,
                        transport.now(),
                        MEASURE_LEASE_MS
                    )
                    if (renewed === null) {
                        leaseLostReason = `measure_lease_lost: sweep lease ownership was lost or expired after ${String(measured)} of ${String(visited.length)} buckets (next bucket "${candidate.name}"); stopped safely`
                        break
                    }
                    const result = yield* this.measure(candidate.id).pipe(
                        Effect.result
                    )
                    if (Result.isSuccess(result)) {
                        measured += 1
                    } else {
                        failed.push({
                            bucketId: candidate.id,
                            reason: safeBucketErrorText(result.failure),
                        })
                    }
                    measuredProgress = measured
                    failedProgress = failed.map((failure) => ({ ...failure }))
                }
                const status =
                    leaseLostReason !== null
                        ? measured > 0
                            ? ('partial' as const)
                            : ('failed' as const)
                        : failed.length === 0
                          ? ('succeeded' as const)
                          : measured === 0
                            ? ('failed' as const)
                            : ('partial' as const)
                const error =
                    leaseLostReason !== null
                        ? safeBucketErrorText(leaseLostReason)
                        : failed.length === 0
                          ? null
                          : safeBucketErrorText(
                                `${String(failed.length)} of ${String(visited.length)} bucket(s) failed: ${failed[0]?.reason ?? 'unknown error'}`
                            )
                const finished = yield* repository.finishMeasureRun(run.id, {
                    status,
                    measured,
                    failed,
                    truncated,
                    error,
                    finishedAt: transport.now(),
                })
                return {
                    runId: finished.id,
                    status,
                    measured,
                    failed,
                    truncated,
                } satisfies StorageBucketMeasureAllResult
            })

            const guarded = sweep.pipe(
                Effect.catchCause((cause) =>
                    Effect.gen(function* () {
                        if (runId !== null) {
                            const reason = safeBucketErrorText(
                                Cause.pretty(cause)
                            )
                            yield* repository
                                .finishMeasureRun(runId, {
                                    status:
                                        measuredProgress > 0
                                            ? 'partial'
                                            : 'failed',
                                    measured: measuredProgress,
                                    failed: failedProgress,
                                    truncated: truncatedProgress,
                                    error: `measure_sweep_failed: ${reason}`,
                                    finishedAt: transport.now(),
                                })
                                .pipe(Effect.ignore)
                        }
                        return yield* Effect.failCause(cause)
                    })
                ),
                Effect.ensuring(
                    repository
                        .releaseMeasureLease(owner, transport.now())
                        .pipe(Effect.ignore)
                )
            )
            return yield* guarded
        })
    }

    measureRuns(limit: number) {
        return Effect.gen({ self: this }, function* () {
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'Measure run limit must be between 1 and 100',
                    })
                )
            }
            const repository = yield* StorageBucketRepository
            const transport = yield* BucketS3Transport
            const runs = yield* repository.listMeasureRuns(limit)
            const state = yield* repository.getMeasureState()
            const now = transport.now()
            const lease =
                state.owner !== null &&
                state.expiresAt !== null &&
                state.expiresAt.getTime() > now.getTime()
                    ? {
                          owner: state.owner,
                          expiresAt: state.expiresAt.toISOString(),
                      }
                    : null
            return {
                data: runs.map((run) => ({
                    id: run.id,
                    trigger: run.trigger,
                    status: run.status,
                    measured: run.measured,
                    failed: run.failed.map((failure) => ({
                        bucketId: failure.bucketId,
                        reason: failure.reason,
                    })),
                    truncated: run.truncated,
                    error: run.error,
                    actorId: run.actorId,
                    startedAt: run.startedAt.toISOString(),
                    finishedAt: run.finishedAt?.toISOString() ?? null,
                })),
                lease,
            }
        })
    }

    health(id: string) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const transport = yield* BucketS3Transport
            const record = yield* repository.findByIdWithCredential(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
                    })
                )
            }
            if (record.status === 'provisioning') {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: 'The bucket is still provisioning; its health is not known yet',
                    })
                )
            }
            const client = yield* this.bucketClient(
                record,
                record.sealedSecret,
                transport
            )
            const probe = yield* Effect.promise(() =>
                attempt(() => client.probeBucket())
            )
            if (!probe.ok) {
                const reason = safeBucketErrorText(probe.error)
                yield* repository
                    .update(id, {
                        status: 'degraded',
                        lastError: reason,
                    })
                    .pipe(Effect.ignore)
                return {
                    bucketId: id,
                    healthy: false,
                    status: 'degraded' as const,
                    reason,
                }
            }
            const derived = deriveBucketStatusFromProbe(probe.value)
            yield* repository
                .update(id, {
                    status: derived.status,
                    lastError: derived.reason,
                })
                .pipe(Effect.ignore)
            return {
                bucketId: id,
                healthy: derived.status === 'ready',
                status: derived.status,
                reason: derived.reason,
            }
        })
    }

    resolveForDeployment(input: {
        readonly reference: string
        readonly serviceId: string
    }) {
        return Effect.gen(function* () {
            const repository = yield* StorageBucketRepository
            const config = yield* ObjectStorageConfigPort
            if (!config.available) {
                return yield* Effect.fail(
                    new ObjectStorageUnavailable({
                        reason: objectStorageUnavailableReason(config),
                    })
                )
            }
            const reference = input.reference.trim()
            if (reference === '') {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'S3 storage is unscoped: name a managed bucket id or name',
                    })
                )
            }
            const projectId = yield* repository.findServiceProjectId(
                input.serviceId
            )
            if (projectId === null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Service "${input.serviceId}" was not found, so its storage scope is unknown`,
                    })
                )
            }
            const byId = UUID_SHAPE.test(reference)
                ? yield* repository.findById(reference)
                : null
            const record = byId ?? (yield* repository.findByName(reference))
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `S3 storage bucket "${reference}" was not found; create it under storage buckets first`,
                    })
                )
            }
            if (record.projectId !== null && record.projectId !== projectId) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `S3 storage bucket "${record.name}" belongs to another project`,
                    })
                )
            }
            if (record.status !== 'ready' || !record.hasSecret) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `S3 storage bucket "${record.name}" is ${record.hasSecret ? record.status : 'missing a credential'}; a deployment needs a ready, credentialed bucket`,
                    })
                )
            }
            return {
                bucketId: record.id,
                name: record.name,
                bucketName: record.bucketName,
                endpoint: config.publicEndpoint ?? record.endpoint,
                region: record.region,
                prefix: record.prefix,
                forcePathStyle: record.forcePathStyle,
                accessKeyId: record.accessKeyId,
            }
        })
    }

    private assertConfigurable(
        record: StorageBucketCredentialRecord
    ): Effect.Effect<void, RuntimeInvalid> {
        return Effect.gen(function* () {
            if (record.status !== 'ready' && record.status !== 'degraded') {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Bucket "${record.name}" is ${record.status}; configuration is only possible on a ready or degraded bucket`,
                    })
                )
            }
        })
    }
}

function toCorsView(
    rules: readonly {
        readonly id?: string
        readonly allowedOrigins: readonly string[]
        readonly allowedMethods: readonly string[]
        readonly allowedHeaders?: readonly string[]
        readonly exposeHeaders?: readonly string[]
        readonly maxAgeSeconds?: number
    }[]
): StorageBucketCorsRule[] {
    return rules.map((rule) => ({
        ...(rule.id === undefined ? {} : { id: rule.id }),
        allowedOrigins: [...rule.allowedOrigins],
        allowedMethods:
            rule.allowedMethods as StorageBucketCorsRule['allowedMethods'],
        ...(rule.allowedHeaders === undefined
            ? {}
            : { allowedHeaders: [...rule.allowedHeaders] }),
        ...(rule.exposeHeaders === undefined
            ? {}
            : { exposeHeaders: [...rule.exposeHeaders] }),
        ...(rule.maxAgeSeconds === undefined
            ? {}
            : { maxAgeSeconds: rule.maxAgeSeconds }),
    }))
}

export type StorageBucketServiceShape = StorageBucketServiceImpl

export class StorageBucketService extends Context.Service<
    StorageBucketService,
    StorageBucketServiceShape
>()('runtime/StorageBucketService') {
    static readonly live: StorageBucketServiceShape =
        new StorageBucketServiceImpl()
}
