import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ActivityDomainModule } from '@/modules/activity/activity.module'
import { ProjectDomainModule } from '@/modules/project/project.module'

import { ProjectTimeMachineController } from './controllers/project-time-machine.controller'
import { ProjectSnapshotRestorePort } from './repositories/project-snapshot-restore.repository'
import { ProjectSnapshotStore } from './repositories/project-snapshot.repository'
import { ProjectTimeMachineService } from './services/project-time-machine.service'

/**
 * Project-wide time machine (I05-5).
 *
 * New standalone module under config-history so the existing
 * `ConfigHistoryModule` / per-resource revision ledger stay untouched.
 * Primary wiring: add `ProjectTimeMachineModule` to `app.module.ts` imports
 * (and, when the BFF composes the standalone contract, mount
 * `projectTimeMachineContract` in the project service/BFF contracts).
 *
 * Context: DatabasePort (repositories), ProjectStore/ProjectDb (project access
 * + restore transaction) come from ProjectDomainModule; ActivityRecorder comes
 * from ActivityDomainModule (best-effort feed audit).
 */
export class ProjectTimeMachineModule extends createModuleContext(
    {
        imports: [DatabaseModule, ProjectDomainModule, ActivityDomainModule],
        controllers: [ProjectTimeMachineController],
        providers: [
            effectHostProvider(),
            {
                provide: ProjectSnapshotStore,
                useValue: ProjectSnapshotStore.live,
            },
            {
                provide: ProjectSnapshotRestorePort,
                useValue: ProjectSnapshotRestorePort.live,
            },
            {
                provide: ProjectTimeMachineService,
                useClass: ProjectTimeMachineService.live,
            },
        ],
        exports: [
            ProjectSnapshotStore,
            ProjectSnapshotRestorePort,
            ProjectTimeMachineService,
        ],
    },
    DatabasePort
) {}
