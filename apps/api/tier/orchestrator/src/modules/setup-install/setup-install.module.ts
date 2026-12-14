import { DockerEngine } from '@deployer/docker'
import { createModuleContext } from '@deployer/nest-effect'

import { SetupProgressModule } from '@/modules/setup-progress/progress.module'
import { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import { InstallJobService } from './install-job/install-job.service'

/**
 * The one-shot install job (setup v2, phase B).
 *
 * Provides `InstallJobService` and nothing else: no database, no auth. That is
 * the point of the job — the orchestrator installs the platform without ever
 * holding a connection to it (docs/architecture/14-orchestrator.md §14.2).
 *
 * `DockerEngine` is not imported here: `CoreDockerModule` is global (registered
 * by `SetupClusterModule`), exactly as for `SetupIngressModule`. The progress
 * module is imported because the job reports on the operator's timeline.
 *
 * Inert unless `ORCHESTRATOR_RUNS_INSTALL` is truthy: constructing the service
 * reads no environment, and the image is demanded only when a job actually runs.
 */
export class SetupInstallModule extends createModuleContext({
    imports: [SetupProgressModule],
    providers: [
        {
            provide: InstallJobService,
            useFactory: (
                ...deps: ConstructorParameters<typeof InstallJobService.live>
            ) => new InstallJobService.live(...deps),
            inject: [DockerEngine, OrchestrationStreamService],
        },
    ],
    exports: [InstallJobService],
}) {}
