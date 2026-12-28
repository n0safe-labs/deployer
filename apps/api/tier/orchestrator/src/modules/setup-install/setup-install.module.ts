import { DockerEngine } from '@deployer/docker'
import { createModuleContext } from '@deployer/nest-effect'

import { SetupProgressModule } from '@/modules/setup-progress/progress.module'
import { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import { InstallJobService } from './install-job/install-job.service'

/**
 * In-process local install provisioning (setup v2).
 *
 * Provides `InstallJobService` and nothing else: no database, no auth. It runs
 * the local provisioning path in-process (`runLocalProvisioning` +
 * `ServiceDatabaseProvisioner`) on the operator's timeline, and is deployed by
 * `HandoverModule` for local installs.
 *
 * `DockerEngine` is not imported here: `CoreDockerModule` is global (registered
 * by `SetupClusterModule`), exactly as for `SetupIngressModule`. The progress
 * module is imported because the install reports on the operator's timeline.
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
