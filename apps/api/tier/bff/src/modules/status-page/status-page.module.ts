import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { InboxModule } from '../inbox/inbox.module'

import { StatusPageController } from './controllers/status-page.controller'
import { StatusPageProjectRepository } from './repositories/status-page.repository'
import { StatusPageService } from './services/status-page.service'
import { StatusPageProjectPort } from './status-page.port'

/**
 * Status page: the anonymous page composed from the root group's `statusPage.*` settings,
 * the stored services of that tree and the real incident ledger.
 *
 * The incident read is the inbox module's own service, not a second implementation: the
 * generated list, its severity rules and its `notChecked` naming are the same facts the
 * internal preview uses. The project rows are read through `StatusPageProjectPort` because
 * `group.tree` is authenticated and this page has no user.
 */
export class StatusPageModule extends createModuleContext(
    {
        imports: [InboxModule],
        controllers: [StatusPageController],
        providers: [
            {
                provide: StatusPageProjectPort,
                useClass: StatusPageProjectRepository.live,
            },
            { provide: StatusPageService, useClass: StatusPageService.live },
        ],
    },
    DatabasePort
) {}
