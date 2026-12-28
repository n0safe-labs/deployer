import { createModuleContext } from '@deployer/nest-effect'
import { workerRuntimeProviders } from '@deployer/shared/server'
import { WorkerCoreModule } from '@deployer/shared/server/worker/worker-core.module'

import { RECONCILIATION_WORKER_JOBS } from './jobs/reconciliation-worker-jobs'

/** Standalone reconciliation worker service root: lean worker core plus reconciliation queue jobs. */
export class ReconciliationWorkerModule extends createModuleContext({
    imports: [WorkerCoreModule],
    providers: [
        ...workerRuntimeProviders('reconciliation', RECONCILIATION_WORKER_JOBS),
    ],
}) {}
