import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { StorageBucketsController } from './controllers/storage-buckets.controller'
import { StorageProductsController } from './controllers/storage-products.controller'
import { StorageBucketsService } from './services/storage-buckets.service'
import { StorageProductsService } from './services/storage-products.service'
import { StorageBucketClientsPort } from './storage-buckets.clients.port'

/**
 * Managed object-storage buckets — `/storage/buckets`.
 *
 * The runtime owns the rows and the backend; this module is the edge's
 * forwarding surface. The clients port is bound to the one `@Global()` registry
 * with `useExisting`, like every other runtime-backed screen.
 */
export class StorageBucketsModule extends createModuleContext({
    controllers: [StorageBucketsController, StorageProductsController],
    providers: [
        {
            provide: StorageBucketClientsPort,
            useExisting: ServiceClientRegistry,
        },
        {
            provide: StorageBucketsService,
            useClass: StorageBucketsService.live,
        },
        {
            provide: StorageProductsService,
            useClass: StorageProductsService.live,
        },
    ],
}) {}
