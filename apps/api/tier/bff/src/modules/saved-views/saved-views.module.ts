import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { SavedViewsController } from './controllers/saved-views.controller'
import { ResourceShortcutsRepository } from './repositories/resource-shortcuts.repository'
import { SavedViewsRepository } from './repositories/saved-views.repository'
import { SavedViewsService } from './services/saved-views.service'

/**
 * Saved views, recents and favourites — the caller's own discovery rows.
 *
 * The rows live in the platform database (`saved_views`, `recent_resources`,
 * `favourite_resources`, migrations 0194–0196), so the module declares
 * `DatabasePort` as its extra context like the flags and i18n modules. There
 * is no service client: a user view is the caller's own row, and the one
 * cross-table question — can this caller read this project — is answered by
 * this module's own read-only predicate over the project tables (owner or
 * collaborator), replicated from the project tier because it exports no
 * reusable visibility helper. Registration in `bff.module.ts` and the
 * contract barrel lands with the integration snippet (see the D06 report).
 */
export class SavedViewsModule extends createModuleContext(
    {
        controllers: [SavedViewsController],
        providers: [
            {
                provide: SavedViewsRepository,
                useClass: SavedViewsRepository.live,
            },
            {
                provide: ResourceShortcutsRepository,
                useClass: ResourceShortcutsRepository.live,
            },
            {
                provide: SavedViewsService,
                useClass: SavedViewsService.live,
            },
        ],
        exports: [
            SavedViewsRepository,
            ResourceShortcutsRepository,
            SavedViewsService,
        ],
    },
    DatabasePort
) {}
