import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { WebhooksController } from './controllers/webhooks.controller'
import { WebhooksService } from './services/webhooks.service'
import { WebhooksClientsPort } from './webhooks.clients.port'

/**
 * Outbound webhooks — `/settings/webhooks`.
 *
 * The runtime owns the subscriptions, the event consumer, the retry engine and
 * the delivery ledger; this module is the edge's screen composition. The
 * clients port is bound to the one `@Global()` registry with `useExisting`,
 * like every other runtime-backed screen.
 */
export class WebhooksModule extends createModuleContext({
    controllers: [WebhooksController],
    providers: [
        {
            provide: WebhooksClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: WebhooksService, useClass: WebhooksService.live },
    ],
}) {}
