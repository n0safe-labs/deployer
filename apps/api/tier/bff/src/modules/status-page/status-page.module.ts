import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { InboxModule } from '../inbox/inbox.module'
import { PlatformAuditModule } from '../platform-audit/platform-audit.module'

import { StatusPageAdminController } from './controllers/status-page-admin.controller'
import { StatusPageController } from './controllers/status-page.controller'
import { StatusPageAdminStoreRepository } from './repositories/status-page-admin.repository'
import { FleetStatusPageChecksRepository } from './repositories/status-page-checks.repository'
import { StatusPageEmailRepository } from './repositories/status-page-email.repository'
import { StatusPageStoreRepository } from './repositories/status-page-store.repository'
import { StatusPageProjectRepository } from './repositories/status-page.repository'
import { StatusPageAdminService } from './services/status-page-admin.service'
import { StatusPageWebhookDelivery } from './services/status-page-webhook.service'
import { StatusPageService } from './services/status-page.service'
import { StatusPageAdminStorePort } from './status-page-admin.port'
import {
    StatusPageChecksPort,
    StatusPageClientsPort,
    StatusPageEmailPort,
    StatusPageProjectPort,
    StatusPageStorePort,
    StatusPageWebhookPort,
} from './status-page.port'

/**
 * Status page: the anonymous page composed from the root group's `statusPage.*` settings,
 * the stored services of that tree, the real incident ledger and the synthetic checks.
 *
 * The incident read is the inbox module's own service, not a second implementation: the
 * generated list, its severity rules and its `notChecked` naming are the same facts the
 * internal preview uses. The project rows are read through `StatusPageProjectPort` because
 * `group.tree` is authenticated and this page has no user. The checks are forwarded to
 * fleet through `StatusPageChecksPort`: fleet owns the switch, the sample history and the
 * certificate facts, and the BFF strips the host/error fields before the anonymous answer.
 */
export class StatusPageModule extends createModuleContext(
    {
        imports: [InboxModule, PlatformAuditModule],
        controllers: [StatusPageController, StatusPageAdminController],
        providers: [
            {
                provide: StatusPageClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: StatusPageProjectPort,
                useClass: StatusPageProjectRepository.live,
            },
            {
                provide: StatusPageChecksPort,
                useClass: FleetStatusPageChecksRepository.live,
            },
            {
                provide: StatusPageStorePort,
                useClass: StatusPageStoreRepository.live,
            },
            {
                provide: StatusPageEmailPort,
                useClass: StatusPageEmailRepository.live,
            },
            {
                provide: StatusPageWebhookPort,
                useClass: StatusPageWebhookDelivery.live,
            },
            {
                provide: StatusPageAdminStorePort,
                useClass: StatusPageAdminStoreRepository.live,
            },
            { provide: StatusPageService, useClass: StatusPageService.live },
            {
                provide: StatusPageAdminService,
                useClass: StatusPageAdminService.live,
            },
        ],
    },
    DatabasePort
) {}
