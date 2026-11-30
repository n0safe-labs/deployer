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
 * Integrations — Settings → Integrations.
 *
 * Declares the readers it consumes, like every module in this tier. The clients are NOT
 * declared: they come from the `@Global()` `ServiceClientModule`; the port is bound to
 * the one registry with `useExisting`.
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
            useExisting: ServiceClientRegistry,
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
