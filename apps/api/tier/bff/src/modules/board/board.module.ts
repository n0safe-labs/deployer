import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'
import { AttentionClientsPort } from '../attention/attention.clients.port'
import { AttentionService } from '../attention/services/attention/attention.service'
import { AttentionStateService } from '../attention/services/attention-state/attention-state.service'

import { BoardController } from './controllers/board.controller'
import { BoardService } from './services/board.service'

/**
 * v2 · the Board.
 *
 * ── WHY THE INBOX'S PROVIDERS ARE DECLARED AGAIN HERE ───────────────────────
 * Every module in this tier declares the readers it consumes (see
 * `OrchestrationModule`): visibility follows Nest, so importing a service from a
 * sibling would also mean exporting its two collaborators and widening a module
 * that has no reason to be wider. The cost is a second in-memory first-seen map
 * for the edge and mesh rows, which already resets on restart; it disappears when
 * the old inbox route is deleted and this is the only instance.
 *
 * The clients are NOT declared: they come from the `@Global()`
 * `ServiceClientModule`. The user's seen/snooze state lives in `app_config`, which
 * the state service writes through the global database, so the context names it.
 */
export class BoardModule extends createModuleContext(
    {
        controllers: [BoardController],
        providers: [
            { provide: ScreenReadService, useClass: ScreenReadService.live },
            {
                provide: AttentionClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: AttentionStateService,
                useClass: AttentionStateService.live,
            },
            { provide: AttentionService, useClass: AttentionService.live },
            { provide: BoardService, useClass: BoardService.live },
        ],
    },
    DatabasePort
) {}
