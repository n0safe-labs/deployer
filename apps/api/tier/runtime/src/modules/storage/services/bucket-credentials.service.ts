import { Context, Effect } from 'effect'

import type {
    BucketCredentialRevokeInput,
    BucketCredentialView,
} from '@deployer/runtime-contracts/modules/storage/index'
import type { BucketCredentialOrigin } from '@deployer/schema/global/runtime/bucket-policy'

import { RuntimeInvalid, RuntimeNotFound } from '../../../core/runtime.errors'
import { StorageBucketService } from '../../deployment/storage/buckets/storage-bucket.service'
import {
    BucketCredentialRepository,
    type BucketCredentialRecord,
} from '../repositories/bucket-credentials.repository'
import { StorageProductTransport } from '../storage-product.ports'


function toView(
    row: BucketCredentialRecord,
    currentAccessKeyId: string
): BucketCredentialView {
    return {
        id: row.id,
        accessKeyId: row.accessKeyId,
        status: row.status,
        origin: row.origin,
        issuedAt: row.issuedAt.toISOString(),
        expiresAt: row.expiresAt?.toISOString() ?? null,
        revokedAt: row.revokedAt?.toISOString() ?? null,
        isCurrent: row.accessKeyId === currentAccessKeyId,
        // An external-IAM key can be revoked in the operator's account; a MinIO
        // STS key has no per-key revoke and expires on its own.
        backendRevocation:
            row.origin === 'operator' ? 'supported' : 'recorded-only',
    }
}

function rotationNotes(origin: BucketCredentialOrigin): string[] {
    if (origin === 'minio-sts') {
        return [
            'The new MinIO STS credential is recorded as the bucket’s live access key.',
            'MinIO STS credentials expire on their own; the previous access key id is recorded as revoked and stops being handed out.',
        ]
    }
    return [
        'External-S3 keys are operator-managed in the operator’s IAM.',
        'Rotation is refused for an external-S3 bucket until the operator replaces the key.',
    ]
}

function revokeReason(origin: BucketCredentialOrigin): string {
    if (origin === 'minio-sts') {
        return 'MinIO STS has no per-key revoke: the temporary credential expires on its own, and the platform only records this access key id as revoked.'
    }
    return 'The platform does not contact the operator IAM: the access key id is recorded as revoked here and must be removed in the operator account.'
}

/**
 * The bucket credential ledger.
 *
 * Rotation goes through the EXISTING bucket service, so MinIO STS issuance and
 * the external-S3 operator-managed refusal stay in one place; this service only
 * records the new key and revokes the previous active rows. No read or write
 * here carries a secret — the sealed material stays the bucket's write-only
 * column.
 */
class BucketCredentialsServiceImpl {
    list(bucketId: string) {
        return Effect.gen({ self: this }, function* () {
            const buckets = yield* StorageBucketService
            const bucket = yield* buckets.findById(bucketId)
            const repository = yield* BucketCredentialRepository
            const rows = yield* repository.list(bucketId)
            return {
                data: rows.map((row) => toView(row, bucket.accessKeyId)),
            }
        })
    }

    rotate(
        bucketId: string,
        input: { readonly expiresSeconds?: number | undefined },
        actor: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const buckets = yield* StorageBucketService
            const current = yield* buckets.findById(bucketId)
            // The bucket service owns status checks, the MinIO STS mint and
            // the external-S3 refusal; a refusal reaches the caller unchanged.
            const rotated = yield* buckets.rotateCredentials(bucketId)
            const repository = yield* BucketCredentialRepository
            const transport = yield* StorageProductTransport
            const origin: BucketCredentialOrigin =
                current.backend === 'minio' ? 'minio-sts' : 'operator'
            const recorded = yield* repository.recordRotation({
                bucketId,
                accessKeyId: rotated.accessKeyId,
                origin,
                issuedAt: transport.now(),
                issuedBy: actor,
            })
            const notes = rotationNotes(origin)
            if (input.expiresSeconds !== undefined) {
                notes.push(
                    'The requested STS lifetime was not applied: the current bucket issuer chooses the lifetime.'
                )
            }
            return {
                credential: toView(recorded.created, rotated.accessKeyId),
                notes,
            }
        })
    }

    revoke(bucketId: string, input: BucketCredentialRevokeInput) {
        return Effect.gen({ self: this }, function* () {
            const buckets = yield* StorageBucketService
            const bucket = yield* buckets.findById(bucketId)
            if (input.accessKeyId === bucket.accessKeyId) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `"${input.accessKeyId}" is the bucket’s live access key; rotate to replace it instead of revoking it by id`,
                    })
                )
            }
            const repository = yield* BucketCredentialRepository
            const transport = yield* StorageProductTransport
            const row = yield* repository.revoke(
                bucketId,
                input.accessKeyId,
                transport.now()
            )
            if (row === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Access key "${input.accessKeyId}" was not found for bucket "${bucket.name}"`,
                    })
                )
            }
            return {
                credential: toView(row, bucket.accessKeyId),
                backendRevocation: 'recorded-only' as const,
                reason: revokeReason(row.origin),
            }
        })
    }
}

export type BucketCredentialsServiceShape = BucketCredentialsServiceImpl

export class BucketCredentialsService extends Context.Service<
    BucketCredentialsService,
    BucketCredentialsServiceShape
>()('runtime/BucketCredentialsService') {
    static readonly live: BucketCredentialsServiceShape =
        new BucketCredentialsServiceImpl()
}
