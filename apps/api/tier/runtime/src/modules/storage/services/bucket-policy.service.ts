import { Context, Effect } from 'effect'

import {
    EMPTY_PAYLOAD_SHA256,
    sha256Hex,
    signAwsV4Request,
    type AwsCredentials,
    type S3Fetch,
} from '@deployer/capabilities'
import type {
    BucketPolicyPutInput,
    BucketPolicyView,
} from '@deployer/runtime-contracts/modules/storage/index'
import type { StorageBucketView } from '@deployer/runtime-contracts/modules/storage-buckets'

import { RuntimeConflict, RuntimeInvalid } from '../../../core/runtime.errors'
import { safeBucketErrorText } from '../../deployment/storage/buckets/bucket/bucket.rules'
import { ObjectStorageConfigPort } from '../../deployment/storage/buckets/object-storage-config.port'
import { ObjectStorageUnavailable } from '../../deployment/storage/buckets/object-storage-unavailable.error'
import { StorageBucketService } from '../../deployment/storage/buckets/storage-bucket.service'
import {
    BucketPolicyRepository,
    type BucketPolicyRecord,
} from '../repositories/bucket-policy.repository'
import {
    StorageProductTransport,
    type StorageProductTransportShape,
} from '../storage-product.ports'

import type { ObjectStorageConfig } from '../../deployment/storage/buckets/object-storage/object-storage.config'

const encoder = new TextEncoder()

export type BucketPolicyError =
    RuntimeInvalid | RuntimeConflict | ObjectStorageUnavailable

type ResolvedPolicyConfig = {
    readonly endpoint: URL
    readonly region: string
    readonly credentials: AwsCredentials
}

type PolicyResponse = {
    readonly ok: boolean
    readonly status: number
    /** A bounded, credential-free sentence. */
    readonly text: string
}

/**
 * The standard `public-read` document: `s3:GetObject` for the bucket's objects,
 * prefix-aware when the bucket has one. It is a plain value builder (no
 * collaborators) so the rule is unit-testable and the service stays a service.
 */
export function buildPublicReadPolicy(
    bucketName: string,
    prefix: string | null
): Record<string, unknown> {
    const clean =
        prefix === null
            ? ''
            : prefix.trim().replace(/^\/+/, '').replace(/\/+$/, '')
    const objectPath = clean === '' ? '*' : `${clean}/*`
    return {
        Version: '2012-10-17',
        Statement: [
            {
                Sid: 'AllowPublicRead',
                Effect: 'Allow',
                Principal: '*',
                Action: ['s3:GetObject'],
                Resource: `arn:aws:s3:::${bucketName}/${objectPath}`,
            },
        ],
    }
}

/** A policy document must be a plain object; an array or scalar is refused. */
export function normalizePolicyDocument(
    value: unknown
):
    | { readonly ok: true; readonly value: Record<string, unknown> | null }
    | { readonly ok: false; readonly reason: string } {
    if (value === undefined || value === null) {
        return { ok: true, value: null }
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
        return {
            ok: false,
            reason: 'A bucket policy must be a JSON object, not an array or a scalar',
        }
    }
    return { ok: true, value: value as Record<string, unknown> }
}

/**
 * The bucket URL the existing S3 client uses: path style addresses
 * `<endpoint>/<bucket>`, virtual-host style puts the bucket in the host and
 * keeps the endpoint's base path. `?policy` is the one bucket operation URL.
 */
export function policyUrl(
    endpoint: URL,
    bucketName: string,
    forcePathStyle: boolean
): URL {
    const url = new URL(endpoint)
    if (forcePathStyle) {
        url.pathname = joinPath(url.pathname, bucketName)
    } else {
        url.hostname = `${bucketName}.${url.hostname}`
    }
    url.searchParams.set('policy', '')
    return url
}

function joinPath(base: string, suffix: string): string {
    const left = base.replace(/\/+$/, '')
    const right = suffix.replace(/^\/+/, '')
    return `${left}/${right}`.replace(/\/{2,}/g, '/')
}

function toView(row: BucketPolicyRecord): BucketPolicyView {
    return {
        bucketId: row.bucketId,
        visibility: row.visibility,
        status: row.status,
        policy: row.policy,
        appliedAt: row.appliedAt?.toISOString() ?? null,
        appliedBy: row.appliedBy,
        lastError: row.lastError,
        version: row.version,
    }
}

function describeRefusal(bucketName: string, response: PolicyResponse): string {
    const answer =
        response.status === 0
            ? 'the object store did not answer'
            : `HTTP ${String(response.status)}`
    return safeBucketErrorText(
        `The object store refused the policy for "${bucketName}": ${answer}${
            response.text === '' ? '' : ` — ${response.text}`
        }`
    )
}

class BucketPolicyServiceImpl {
    private assertConfig(
        config: ObjectStorageConfig
    ): Effect.Effect<ResolvedPolicyConfig, ObjectStorageUnavailable> {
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
            let endpoint: URL
            try {
                endpoint = new URL(config.endpoint)
            } catch {
                return yield* Effect.fail(
                    new ObjectStorageUnavailable({
                        reason: 'OBJECT_STORAGE_ENDPOINT must be an http(s) URL',
                    })
                )
            }
            return {
                endpoint,
                region: config.region,
                credentials: {
                    accessKeyId: config.accessKeyId,
                    secretAccessKey: config.secretAccessKey,
                },
            }
        })
    }

    private assertMutable(
        bucket: StorageBucketView
    ): Effect.Effect<void, RuntimeInvalid> {
        return Effect.gen(function* () {
            if (bucket.status !== 'ready' && bucket.status !== 'degraded') {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Bucket "${bucket.name}" is ${bucket.status}; a policy can only be changed on a ready or degraded bucket`,
                    })
                )
            }
        })
    }

    /**
     * Sign and send the real bucket-policy request. A transport failure is a
     * non-2xx result, not an exception, so the caller persists `failed` and
     * reports the same refusal either way.
     */
    private send(input: {
        readonly url: URL
        readonly method: 'PUT' | 'DELETE'
        readonly body?: string
        readonly config: ResolvedPolicyConfig
        readonly transport: StorageProductTransportShape
    }): Effect.Effect<PolicyResponse> {
        const http: S3Fetch =
            input.transport.fetch ?? ((url, init) => fetch(url, init))
        return Effect.promise(async () => {
            const payload =
                input.body === undefined
                    ? undefined
                    : encoder.encode(input.body)
            try {
                const payloadHash =
                    payload === undefined
                        ? EMPTY_PAYLOAD_SHA256
                        : await sha256Hex(payload)
                const headers = await signAwsV4Request({
                    url: input.url.toString(),
                    method: input.method,
                    headers: {
                        'x-amz-content-sha256': payloadHash,
                        ...(payload === undefined
                            ? {}
                            : { 'content-type': 'application/json' }),
                    },
                    ...(payload === undefined ? {} : { body: payload }),
                    payloadHash,
                    region: input.config.region,
                    service: 's3',
                    credentials: input.config.credentials,
                    date: input.transport.now(),
                })
                const response = await http(input.url.toString(), {
                    method: input.method,
                    headers,
                    ...(payload === undefined ? {} : { body: payload }),
                })
                const text = safeBucketErrorText(
                    (await response.text()).slice(0, 500)
                )
                return { ok: response.ok, status: response.status, text }
            } catch (cause) {
                return {
                    ok: false,
                    status: 0,
                    text: safeBucketErrorText(cause),
                }
            }
        })
    }

    get(bucketId: string) {
        return Effect.gen({ self: this }, function* () {
            const buckets = yield* StorageBucketService
            yield* buckets.findById(bucketId)
            const repository = yield* BucketPolicyRepository
            const row = yield* repository.findByBucketId(bucketId)
            return { policy: row === null ? null : toView(row) }
        })
    }

    put(bucketId: string, input: BucketPolicyPutInput, actor: string) {
        return Effect.gen({ self: this }, function* () {
            const config = yield* ObjectStorageConfigPort
            const resolved = yield* this.assertConfig(config)
            const buckets = yield* StorageBucketService
            const bucket = yield* buckets.findById(bucketId)
            yield* this.assertMutable(bucket)

            const requested = normalizePolicyDocument(input.policy)
            if (!requested.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: requested.reason })
                )
            }
            // `public-read` without a document is the standard GetObject allow;
            // `private` without one means "no bucket policy", so the real S3
            // operation is DELETE and the backend's default is restored.
            const document =
                requested.value ??
                (input.visibility === 'public-read'
                    ? buildPublicReadPolicy(bucket.bucketName, bucket.prefix)
                    : null)

            const repository = yield* BucketPolicyRepository
            const transport = yield* StorageProductTransport
            const url = policyUrl(
                resolved.endpoint,
                bucket.bucketName,
                bucket.forcePathStyle
            )
            const response =
                document === null
                    ? yield* this.send({
                          url,
                          method: 'DELETE',
                          config: resolved,
                          transport,
                      })
                    : yield* this.send({
                          url,
                          method: 'PUT',
                          body: JSON.stringify(document),
                          config: resolved,
                          transport,
                      })

            // A DELETE that finds no policy already has the desired state.
            const accepted =
                response.ok || (document === null && response.status === 404)
            if (!accepted) {
                const lastError = describeRefusal(bucket.name, response)
                yield* repository.recordFailure({
                    bucketId,
                    visibility: input.visibility,
                    policy: document,
                    lastError,
                })
                return yield* Effect.fail(
                    new RuntimeConflict({ reason: lastError })
                )
            }
            const row = yield* repository.recordApplied({
                bucketId,
                visibility: input.visibility,
                policy: document,
                appliedAt: transport.now(),
                appliedBy: actor,
            })
            return toView(row)
        })
    }

    remove(bucketId: string, actor: string) {
        return Effect.gen({ self: this }, function* () {
            const config = yield* ObjectStorageConfigPort
            const resolved = yield* this.assertConfig(config)
            const buckets = yield* StorageBucketService
            const bucket = yield* buckets.findById(bucketId)
            yield* this.assertMutable(bucket)

            const repository = yield* BucketPolicyRepository
            const transport = yield* StorageProductTransport
            const previous = yield* repository.findByBucketId(bucketId)
            const response = yield* this.send({
                url: policyUrl(
                    resolved.endpoint,
                    bucket.bucketName,
                    bucket.forcePathStyle
                ),
                method: 'DELETE',
                config: resolved,
                transport,
            })

            // 404 is "there is no policy", which is the requested state.
            if (!response.ok && response.status !== 404) {
                const lastError = describeRefusal(bucket.name, response)
                yield* repository.recordFailure({
                    bucketId,
                    visibility: previous?.visibility ?? 'private',
                    policy: previous?.policy ?? null,
                    lastError,
                })
                return yield* Effect.fail(
                    new RuntimeConflict({ reason: lastError })
                )
            }
            yield* repository.recordRemoved({
                bucketId,
                appliedAt: transport.now(),
                appliedBy: actor,
            })
            return { removed: true as const }
        })
    }
}

export type BucketPolicyServiceShape = BucketPolicyServiceImpl

export class BucketPolicyService extends Context.Service<
    BucketPolicyService,
    BucketPolicyServiceShape
>()('runtime/BucketPolicyService') {
    static readonly live: BucketPolicyServiceShape =
        new BucketPolicyServiceImpl()
}
