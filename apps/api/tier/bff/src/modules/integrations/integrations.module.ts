import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { GitProvidersController } from './controllers/git-providers.controller'
import { NotificationsController } from './controllers/notifications.controller'
import { PushController } from './controllers/push.controller'
import {
    IntegrationsClientsPort,
    IntegrationsEnvPort,
} from './integrations.clients.port'
import { GitProvidersService } from './services/git-providers.service'
import { NotificationsService } from './services/notifications.service'
import { WebhooksService } from './services/webhooks.service'

/**
 * Integrations — Settings → Integrations.
 *
 * Declares the readers it consumes, like every module in this tier. The clients are NOT
 * declared: they come from the `@Global()` `ServiceClientModule`; the port is bound to
 * the one registry with `useExisting`. `EnvModule` is imported explicitly so
 * `IntegrationsEnvPort` binds to the app's one `EnvService` — the notifications
 * service reads SMTP presence through it, never the process environment.
 *
 * A channel test is a real send, not a read, but it is bounded in the service: the
 * adapter answers within 8 s and the dispatcher stops waiting 1 s later, so the tier's
 * 15 s deadline is always the outer one. Do not build a second registry here.
 */
export class IntegrationsModule extends createModuleContext({
    imports: [EnvModule],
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
            provide: IntegrationsEnvPort,
            useExisting: EnvService,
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
