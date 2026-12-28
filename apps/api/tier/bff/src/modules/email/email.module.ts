import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { NotificationRepository } from '../notifications/remote/notification.repository'

import { EmailController } from './controllers/email.controller'
import { EmailEnvPort } from './email.ports'
import { EmailSettingsService } from './services/email-settings.service'

/**
 * Email delivery — the SMTP transport is configured in the environment; this
 * module owns only the non-secret email channel (recipients + enabled) and the
 * real test send.
 *
 * The channel row and delivery ledger live in identity's tables; this module
 * reaches them through the remote `NotificationRepository` adapter and signs a
 * system-actor claim for each call. It does not import the shared notifications
 * module, so no outbox consumer or digest worker is registered a second time.
 */
export class EmailModule extends createModuleContext(
    {
        imports: [EnvModule],
        controllers: [EmailController],
        providers: [
            {
                provide: EmailEnvPort,
                useExisting: EnvService,
            },
            {
                provide: NotificationRepository,
                useClass: NotificationRepository.live,
            },
            {
                provide: EmailSettingsService,
                useClass: EmailSettingsService.live,
            },
        ],
    },
    ServiceClients,
    PlatformSecret
) {}
