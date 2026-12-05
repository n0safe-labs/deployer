import type { Context } from 'effect'

import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { NotificationRepository } from '@deployer/shared/core/modules/notifications/index'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { EmailController } from './controllers/email.controller'
import { EmailEnvPort } from './email.ports'
import { EmailSettingsService } from './services/email-settings.service'

/**
 * Email delivery — the SMTP transport is configured in the environment; this
 * module owns only the non-secret email channel (recipients + enabled) and the
 * real test send.
 *
 * It builds its own `NotificationRepository` over the BFF's global database
 * rather than importing the whole notifications consumer: it must not register
 * the outbox consumer a second time.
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
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new NotificationRepository.live(database),
                inject: [DatabasePort],
            },
            {
                provide: EmailSettingsService,
                useClass: EmailSettingsService.live,
            },
        ],
    },
    DatabasePort
) {}
