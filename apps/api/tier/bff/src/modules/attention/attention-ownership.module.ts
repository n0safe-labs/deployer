import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'
import { AttentionClientsPort } from '@/modules/attention/attention.clients.port'
import { AttentionService } from '@/modules/attention/services/attention/attention.service'
import { AttentionInboxService } from '@/modules/attention/services/attention-inbox/attention-inbox.service'
import { AttentionStateService } from '@/modules/attention/services/attention-state/attention-state.service'
import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { IncidentRepository } from '../inbox/repositories/incident.repository'

import { AttentionOwnershipController } from './attention-ownership.controller'
import { AttentionItemRepository } from './repositories/attention-item.repository'


/**
 * Attention ownership (E05): assign/snooze-with-reason for the persisted
 * queue. Self-assemblable like `ServiceHealthTabsModule`/`BffCommentsModule`:
 * `ScreenReadService` is declared here (identity/project/runtime reads come
 * from the global client module), `AttentionClientsPort` is bound to the ONE
 * registry with `useExisting`, and `IncidentRepository` is declared so the
 * inbox reader's sync leg works without pulling in `InboxModule`'s consumer
 * registration. Registration in `bff.module.ts` is the manager's snippet —
 * this module is deliberately not wired anywhere yet.
 */
export class AttentionOwnershipModule extends createModuleContext(
    {
        controllers: [AttentionOwnershipController],
        providers: [
            {
                provide: AttentionClientsPort,
                useExisting: ServiceClientRegistry,
            },
            { provide: ScreenReadService, useClass: ScreenReadService.live },
            {
                provide: AttentionItemRepository,
                useClass: AttentionItemRepository.live,
            },
            {
                provide: AttentionStateService,
                useClass: AttentionStateService.live,
            },
            { provide: AttentionService, useClass: AttentionService.live },
            {
                provide: AttentionInboxService,
                useClass: AttentionInboxService.live,
            },
            { provide: IncidentRepository, useClass: IncidentRepository.live },
        ],
        exports: [
            AttentionClientsPort,
            ScreenReadService,
            AttentionItemRepository,
            AttentionStateService,
            AttentionService,
            AttentionInboxService,
            IncidentRepository,
        ],
    },
    DatabasePort
) {}
