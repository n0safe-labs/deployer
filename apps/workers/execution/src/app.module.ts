import { createModuleContext } from '@deployer/nest-effect'
import { workerRuntimeProviders } from '@deployer/shared/server'
import { RuntimeServiceModule } from '@deployer/svc-runtime/app.module'

import { EXECUTION_WORKER_JOBS } from './jobs/execution-worker-jobs'

/** Standalone execution worker service root: the runtime service module plus the worker queue runtime and jobs. */
export class ExecutionWorkerModule extends createModuleContext({
    imports: [RuntimeServiceModule],
    providers: [...workerRuntimeProviders('execution', EXECUTION_WORKER_JOBS)],
}) {}
