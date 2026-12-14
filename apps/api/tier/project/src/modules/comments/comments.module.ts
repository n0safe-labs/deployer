import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'

import { ActivityDomainModule } from '@/modules/activity/activity.module'
import { ProjectDomainModule } from '@/modules/project/project.module'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { CommentsController } from './controllers/comments.controller'
import { CommentStore } from './repositories/comments.repository'
import { CommentsService } from './services/comments.service'

/**
 * Resource comments with mentions (D05).
 *
 * Imports `ProjectDomainModule` for `ProjectStore`/`ProjectDb` (membership
 * reads and the transactions) and `ActivityDomainModule` for the recorder
 * that stamps `comment_posted`. The store stays module-private: comments are
 * read and written only through `CommentsService`.
 */
export class CommentsDomainModule extends createModuleContext(
    {
        imports: [DatabaseModule, ProjectDomainModule, ActivityDomainModule],
        controllers: [CommentsController],
        providers: [
            effectHostProvider(),
            { provide: CommentStore, useValue: CommentStore.live },
            { provide: CommentsService, useValue: CommentsService.live },
        ],
        exports: [CommentStore, CommentsService],
    },
    DatabasePort
) {}
