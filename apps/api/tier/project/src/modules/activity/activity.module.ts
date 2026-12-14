import { createGlobalModule, effectHostProvider } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'

import { ProjectDomainModule } from '@/modules/project/project.module'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ActivityController } from './controllers/activity.controller'
import { ActivityStore } from './repositories/activity.repository'
import { ActivityRecorder } from './services/activity-recorder.service'
import { ActivityService } from './services/activity.service'

/**
 * The per-project activity feed, its internal writer and watch
 * subscriptions (D05).
 *
 * `ProjectDomainModule` is imported for what the services yield:
 * `ProjectStore` (the membership/access read in `project-access.ts`) and
 * `ProjectDb` (the transaction the feed row + outbox envelope commit in).
 * The recorder is exported so owning services stamp their facts through the
 * one writer door; comments import this module for `comment_posted`.
 */
export class ActivityDomainModule extends createGlobalModule(
    {
        imports: [DatabaseModule, ProjectDomainModule],
        controllers: [ActivityController],
        providers: [
            effectHostProvider(),
            { provide: ActivityStore, useValue: ActivityStore.live },
            { provide: ActivityRecorder, useValue: ActivityRecorder.live },
            { provide: ActivityService, useValue: ActivityService.live },
        ],
        exports: [ActivityStore, ActivityRecorder, ActivityService],
    },
    DatabasePort
) {}
