import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { GitProvidersController } from './controllers/git-providers.controller'
import { NotificationsController } from './controllers/notifications.controller'
import { PushController } from './controllers/push.controller'
import { IntegrationsClientsPort } from './integrations.ports'
import { GitProvidersService } from './services/git-providers.service'
import { NotificationsService } from './services/notifications.service'
import { WebhooksService } from './services/webhooks.service'

/**
 * A channel test is a real send, not a read: the HTTP adapters allow 3 × 10 s plus
 * backoff, and SMTP has its own connect/TLS/read phases. The tier-wide 15 s deadline
 * would fire while identity was still sending and then writing the ledger row, so this
 * screen gets its own registry with a deadline above the identity adapter budget.
 * Same precedent as Backups (`backups.module.ts`).
 */
export const INTEGRATIONS_SERVICE_TIMEOUT_MS = 120_000

/** The module's registry; exported so the deadline is testable without booting Nest. */
export function createIntegrationsClients(): ServiceClientRegistry {
    return new ServiceClientRegistry({
        timeoutMs: INTEGRATIONS_SERVICE_TIMEOUT_MS,
    })
}

/**
 * Integrations — Settings → Integrations.
 *
 * Declares the readers it consumes, like every module in this tier. The clients are NOT
 * declared: they come from the `@Global()` `ServiceClientModule`; the port is bound to a
 * module-local registry so a channel test can outlive the 15 s edge default.
 */
export class IntegrationsModule extends createModuleContext({
    controllers: [
        GitProvidersController,
        NotificationsController,
        PushController,
    ],
    providers: [
        {
            provide: IntegrationsClientsPort,
            useFactory: createIntegrationsClients,
        },
        {
            provide: GitProvidersService,
            useClass: GitProvidersService.live,
        },
        {
            provide: NotificationsService,
            useClass: NotificationsService.live,
        },
        { provide: WebhooksService, useClass: WebhooksService.live },
    ],
}) {}
