import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { OnCallRepository } from '@deployer/shared/core/modules/notifications/index'

import { OnCallController } from './controllers/on-call.controller'
import { OnCallService } from './services/on-call.service'

import type { Context } from 'effect'

/**
 * Settings → On-call.
 *
 * The rows live in the notification domain (`@deployer/shared`), because the
 * escalation worker and this screen must resolve the same rotation. The BFF builds
 * the store over its own global database; it does NOT import `NotificationsModule`,
 * which would register the outbox consumer and the worker a second time in this
 * process.
 */
export class OnCallModule extends createModuleContext(
    {
        controllers: [OnCallController],
        providers: [
            {
                provide: OnCallRepository,
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new OnCallRepository.live(database),
                inject: [DatabasePort],
            },
            {
                provide: OnCallService,
                useClass: OnCallService.live,
            },
        ],
    },
    DatabasePort
) {}
