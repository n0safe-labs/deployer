import { createModuleContext } from '@deployer/nest-effect'
import { workerRuntimeProviders } from '@deployer/shared/server'
import { WorkerCoreModule } from '@deployer/shared/server/worker/worker-core.module'

import { MAINTENANCE_WORKER_JOBS } from './jobs/maintenance-worker-jobs'

/** Standalone maintenance worker service root: lean worker core plus maintenance queue jobs. */
export class MaintenanceWorkerModule extends createModuleContext({
    imports: [WorkerCoreModule],
    providers: [
        ...workerRuntimeProviders('maintenance', MAINTENANCE_WORKER_JOBS),
    ],
}) {}
