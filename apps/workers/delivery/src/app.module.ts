import { createModuleContext } from '@deployer/nest-effect'
import { workerRuntimeProviders } from '@deployer/shared/server'
import { WorkerCoreModule } from '@deployer/shared/server/worker/worker-core.module'

import { DELIVERY_WORKER_JOBS } from './jobs/delivery-worker-jobs'

/** Standalone delivery worker service root: lean worker core plus delivery queue jobs. */
export class DeliveryWorkerModule extends createModuleContext({
    imports: [WorkerCoreModule],
    providers: [...workerRuntimeProviders('delivery', DELIVERY_WORKER_JOBS)],
}) {}
