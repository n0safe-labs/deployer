import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { RuntimeProjectAccessModule } from '../../core/project-access/runtime-project-access.module'

import { BucketCredentialIssuerPort } from '../deployment/storage/buckets/bucket-credential-issuer.port'
import { BucketS3Transport } from '../deployment/storage/buckets/bucket-s3-transport.port'
import { createMinioAdminClient } from '../deployment/storage/buckets/minio-admin/minio-admin.client'
import { ObjectStorageConfigPort } from '../deployment/storage/buckets/object-storage-config.port'
import {
    resolveObjectStorageConfig,
    type ObjectStorageConfig,
} from '../deployment/storage/buckets/object-storage/object-storage.config'
import { StorageBucketRepository } from '../deployment/storage/buckets/storage-bucket.repository'
import { StorageBucketsModule } from '../deployment/storage/buckets/storage-buckets.module'
import { StorageProductController } from './controllers/storage-product.controller'
import { BucketCredentialRepository } from './repositories/bucket-credentials.repository'
import { BucketPolicyRepository } from './repositories/bucket-policy.repository'
import { BucketCredentialsService } from './services/bucket-credentials.service'
import { BucketPolicyService } from './services/bucket-policy.service'
import { StorageProductTransport } from './storage-product.ports'

/**
 * Object-storage productisation (C08): bucket access policy and the credential
 * ledger beside the existing bucket surface.
 *
 * `StorageBucketsModule` exports `StorageBucketService`, but its internal ports
 * (the bucket repository, the resolved object-storage config and the MinIO
 * issuer) stay private to that module. A controller here yields the service, so
 * those tags must be visible in THIS module's Effect context too; they are
 * provided with the same implementations the bucket module uses. This is the
 * import/export rule, not a second configuration path: `ObjectStorageConfigPort`
 * is resolved once per module from the same environment.
 *
 * Missing `OBJECT_STORAGE_*` makes `ObjectStorageConfigPort.available` false;
 * the policy service then fails with the typed `ObjectStorageUnavailable`
 * (HTTP 424) instead of pretending a policy was applied.
 */
export class StorageProductModule extends createModuleContext(
    {
        imports: [
            DatabaseModule,
            RuntimeProjectAccessModule,
            EnvModule,
            StorageBucketsModule,
        ],
        controllers: [StorageProductController],
        providers: [
            effectHostProvider(),
            // The policy and credential repositories yield the shared
            // `DatabasePort` when a method runs; `DatabaseModule` exports it,
            // and it is extra context here.
            {
                provide: ObjectStorageConfigPort,
                useFactory: (env: EnvService): ObjectStorageConfig =>
                    resolveObjectStorageConfig({
                        ...process.env,
                        ...env.values,
                    }),
                inject: [EnvService],
            },
            {
                provide: BucketS3Transport,
                useValue: { now: () => new Date() },
            },
            {
                provide: BucketCredentialIssuerPort,
                useFactory: (config: ObjectStorageConfig) =>
                    createMinioAdminClient({
                        backend: config.backend,
                        endpoint: config.endpoint,
                        region: config.region,
                        credentials:
                            config.accessKeyId !== null &&
                            config.secretAccessKey !== null
                                ? {
                                      accessKeyId: config.accessKeyId,
                                      secretAccessKey: config.secretAccessKey,
                                  }
                                : null,
                    }),
                inject: [ObjectStorageConfigPort],
            },
            {
                provide: StorageBucketRepository,
                useValue: StorageBucketRepository.live,
            },
            {
                provide: StorageProductTransport,
                useValue: { now: () => new Date() },
            },
            {
                provide: BucketPolicyRepository,
                useValue: BucketPolicyRepository.live,
            },
            {
                provide: BucketCredentialRepository,
                useValue: BucketCredentialRepository.live,
            },
            {
                provide: BucketPolicyService,
                useValue: BucketPolicyService.live,
            },
            {
                provide: BucketCredentialsService,
                useValue: BucketCredentialsService.live,
            },
        ],
    },
    DatabasePort
) {}
