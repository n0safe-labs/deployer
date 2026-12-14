import { Effect, Context, Result } from 'effect'

import {
    createS3Client,
    createS3ServiceClient,
    type S3Client,
    type S3ServiceClient,
} from '@deployer/capabilities'
import type {
    StorageBucketCorsPutInput,
    StorageBucketCorsRule,
    StorageBucketCreateInput,
    StorageBucketDeleteInput,
    StorageBucketLifecyclePutInput,
    StorageBucketLifecycleRule,
    StorageBucketListQuery,
    StorageBucketPresignInput,
    StorageBucketPresignPutInput,
    StorageBucketView,
} from '@deployer/runtime-contracts/modules/storage-buckets'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

import { BucketCredentialIssuerPort } from './bucket-credential-issuer.port'
import {
    BucketS3Transport,
    type BucketS3TransportShape,
} from './bucket-s3-transport.port'
import {
    buildLifecycleConfiguration,
    decodeCredentialMaterial,
    deriveBucketStatusFromProbe,
    encodeCredentialMaterial,
    normalizeBucketPrefix,
    safeBucketErrorText,
    validateBucketName,
    validateCorsRules,
    validateLifecycleRules,
    validatePresignInput,
    validateRetentionDays,
} from './bucket/bucket.rules'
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
const DELETE_BATCH = 1_000
const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
                        reason:
                            config.reason ?? 'Object storage is not configured',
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
                // A 409 is idempotent ONLY when this same provisioning attempt
                // already owns the backend bucket; another row owning it is a conflict.
                if (statusFromError(created.error) === 409) {
                    const owner = yield* repository.findByBackendBucket(
                        config.endpoint ?? '',
                        name.value
                    )
                    if (owner !== null && owner.id !== row.id) {
                        return yield* this.markFailed(
                            repository,
                            row.id,
                            created.error,
                            new RuntimeConflict({
                                reason: `The backend bucket "${name.value}" already exists and is owned by another managed bucket`,
                            })
                        )
                    }
                } else {
                    return yield* this.markFailed(
                        repository,
                        row.id,
                        created.error,
                        new RuntimeConflict({
                            reason: `Could not create the bucket "${name.value}": ${safeBucketErrorText(created.error)}`,
                        })
                    )
                }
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
            const record = yield* repository.findByIdWithCredential(id)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Storage bucket "${id}" was not found`,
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
                measuredAt:
                    record.lastMeasuredAt?.toISOString() ??
                    record.updatedAt.toISOString(),
                truncated: false,
                samples: samples.map((sample) => ({
                    measuredAt: sample.measuredAt.toISOString(),
                    sizeBytes: sample.sizeBytes,
                    objectCount: sample.objectCount,
                })),
            }
        })
    }

    measure(id: string) {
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
            const client = yield* this.bucketClient(
                record,
                record.sealedSecret,
                transport
            )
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

    measureAll() {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* StorageBucketRepository
            const candidates =
                yield* repository.measurementCandidates(MAX_SWEEP_BUCKETS)
            const failed: { bucketId: string; reason: string }[] = []
            let measured = 0
            for (const candidate of candidates) {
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
            }
            return {
                measured,
                failed,
                truncated: candidates.length >= MAX_SWEEP_BUCKETS,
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
                        reason:
                            config.reason ?? 'Object storage is not configured',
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
