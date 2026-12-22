import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ServiceClient } from '@deployer/shared/server'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { InboundWebhookReceiverController } from './controllers/inbound-webhook-receiver.controller'
import { InboundWebhooksController } from './controllers/inbound-webhooks.controller'
import { InboundWebhookRepository } from './inbound-webhooks.port'
import { InboundWebhookRepositoryImpl } from './inbound-webhooks.repository'
import { InboundWebhookRunbookClient } from './services/inbound-webhook-runbook.client'
import { InboundWebhookWorker } from './services/inbound-webhook.worker'
import { InboundWebhooksService } from './services/inbound-webhooks.service'

/**
 * Generic inbound webhooks + runbook webhook trigger (H10 F5).
 *
 * The module owns the endpoint/event repository over the global database, the
 * runtime runbook client (caller-credentials inspect + signed system trigger),
 * the admin oRPC surface, the plain public receiver and the bounded lifecycle
 * worker that settles persisted `received` events with a lease. The module is
 * NOT registered in `bff.module.ts` by this bundle; the integration snippet is
 * in the H10 report (primary applies it).
 */
export class InboundWebhooksModule extends createModuleContext(
    {
        imports: [PlatformAuditModule],
        controllers: [
            InboundWebhooksController,
            InboundWebhookReceiverController,
        ],
        providers: [
            {
                provide: InboundWebhookRepository,
                useClass: InboundWebhookRepositoryImpl,
            },
            {
                provide: InboundWebhookRunbookClient,
                useFactory: (secrets: PlatformSecretShape) =>
                    new InboundWebhookRunbookClient.live(
                        new ServiceClient.live(),
                        secrets
                    ),
                inject: [PlatformSecret],
            },
            {
                provide: InboundWebhooksService,
                useClass: InboundWebhooksService.live,
            },
            {
                provide: InboundWebhookWorker,
                useClass: InboundWebhookWorker.live,
            },
            serviceLifecycle(InboundWebhookWorker),
        ],
        exports: [InboundWebhooksService],
    },
    DatabasePort,
    PlatformAuditRepository,
    PlatformAuditService,
    PlatformSecret,
    InboundWebhookRepository,
    InboundWebhookRunbookClient,
    InboundWebhooksService
) {}
