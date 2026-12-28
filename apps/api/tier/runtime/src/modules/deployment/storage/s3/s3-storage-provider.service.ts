import { Effect, Option } from 'effect'
import z from 'zod/v4'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import {
    deploymentStorageBindingSchema,
    type DeploymentStorageBinding,
    type DeploymentStorageProvider,
} from '../base/storage-provider.interface'
import {
    extractStorageConfig,
    resolveAutoRedeployOnUpdate,
    resolveMountPath,
    resolveUpdateStrategy,
} from '../base/storage-provider.utils'
import { StorageBucketLookupPort } from '../buckets/bucket-lookup.port'

import type { DeploymentStoragePolicy } from '../base/storage-policy.schema'

const s3StorageConfigSchema = z
    .object({
        type: z.literal('s3'),
        s3: z.object({
            /**
             * A managed bucket id or name. The managed-bucket surface is the only
             * place a bucket exists: a bare string that does not name a ready,
             * owned bucket fails the deployment.
             */
            bucket: z.string().min(1),
            region: z.string().min(1).optional(),
            endpoint: z.string().min(1).optional(),
            prefix: z.string().min(1).optional(),
        }),
    })
    .loose()

/**
 * `s3` is OBJECT-STORE delivery, never a mount.
 *
 * The binding names a managed bucket; the lookup resolves it against the
 * `storage_buckets` rows (id or unique name) and refuses an absent, unready or
 * foreign-project bucket. The metadata carries no secret: the workload gets the
 * access key id plus a credential reference, and the runner adds environment
 * variables instead of a volume.
 */
export const s3StorageProvider: DeploymentStorageProvider = {
    storageType: 's3',

    resolveStorageBinding(
        input: DeploymentTriggerInput,
        serviceStorageConfig?: DeploymentStoragePolicy
    ): Effect.Effect<DeploymentStorageBinding | null, RuntimeInvalid> {
        const storageConfig = extractStorageConfig(input, serviceStorageConfig)
        const parsed = s3StorageConfigSchema.safeParse(storageConfig)

        if (!parsed.success) {
            if (storageConfig?.type === 's3') {
                return Effect.fail(
                    new RuntimeInvalid({
                        reason: 'S3 storage requires storage.s3.bucket naming a managed bucket',
                    })
                )
            }
            return Effect.succeed(null)
        }

        const autoRedeployOnUpdate = resolveAutoRedeployOnUpdate(storageConfig)
        const mountPath = resolveMountPath(storageConfig)
        const reference = parsed.data.s3.bucket

        return Effect.gen({ self: this }, function* () {
            // The lookup is a port, so a runtime without the bucket module is a
            // wiring failure the deployment reports — not a silent volume.
            const candidate = yield* Effect.serviceOption(
                StorageBucketLookupPort
            )
            if (Option.isNone(candidate)) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'Object storage is not configured in this runtime: a managed bucket cannot be resolved',
                    })
                )
            }
            const target = yield* candidate.value
                .resolveForDeployment({
                    reference,
                    serviceId: input.serviceId,
                })
                .pipe(
                    // The lookup reports repository failures as conflicts; a
                    // storage binding is a validation outcome to the deployment.
                    Effect.mapError(
                        (error) => new RuntimeInvalid({ reason: error.reason })
                    )
                )
            return deploymentStorageBindingSchema.parse({
                storageType: 's3',
                autoRedeployOnUpdate,
                updateStrategy: resolveUpdateStrategy(autoRedeployOnUpdate),
                // Kept for schema compatibility. The runner MUST NOT mount it for
                // an object-store binding.
                mountPath,
                metadata: {
                    delivery: 'object-store',
                    bucket: target.name,
                    bucketId: target.bucketId,
                    bucketName: target.bucketName,
                    endpoint: target.endpoint,
                    region: target.region,
                    prefix: target.prefix,
                    forcePathStyle: target.forcePathStyle,
                    credentialAccessKeyId: target.accessKeyId,
                },
            })
        })
    },
}
