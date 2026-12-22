import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { RuntimeDb } from '../../../../core/database/runtime-db'

import { BucketCredentialIssuerPort } from './bucket-credential-issuer.port'
import { StorageBucketLookupPort } from './bucket-lookup.port'
import { BucketS3Transport } from './bucket-s3-transport.port'
import { createMinioAdminClient } from './minio-admin/minio-admin.client'
import {
    resolveObjectStorageConfig,
    type ObjectStorageConfig,
} from './object-storage/object-storage.config'
import { ObjectStorageConfigPort } from './object-storage-config.port'
import { StorageBucketController } from './storage-bucket.controller'
import { StorageBucketRepository } from './storage-bucket.repository'
import { StorageBucketService } from './storage-bucket.service'

/**
 * Managed object-storage buckets.
 *
 * The environment is resolved ONCE into `ObjectStorageConfigPort`; the service
 * refuses to act when it says `available: false` (no endpoint or root
 * credential), so there is no silent local-volume fallback. The repository owns
 * the two runtime tables; the controller implements `storageBucketContract` and
 * re-checks project/operator access beside the data.
 *
 * The s3 storage provider reaches the lookup through `StorageBucketLookupPort`;
 * the module also exports `StorageBucketService` so the deployment module can
 * compose both without a circular import.
 */
export class StorageBucketsModule extends createModuleContext({
    imports: [DatabaseModule, ProjectCoreModule, EnvModule],
    controllers: [StorageBucketController],
    providers: [
        effectHostProvider(),
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        {
            provide: ObjectStorageConfigPort,
            useFactory: (env: EnvService): ObjectStorageConfig =>
                // `EnvService.values` only carries the keys the shared schema
                // declares; the OBJECT_STORAGE_* block is read from the process
                // environment (ConfigModule has already merged the .env files).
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
            provide: StorageBucketService,
            useValue: StorageBucketService.live,
        },
        {
            provide: StorageBucketLookupPort,
            useExisting: StorageBucketService,
        },
    ],
    exports: [StorageBucketService, StorageBucketLookupPort],
}) {}
