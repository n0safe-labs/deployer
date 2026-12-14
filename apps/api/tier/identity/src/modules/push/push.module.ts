import { Effect } from 'effect'

import { createModuleContext } from '@deployer/nest-effect'
import {
    ChannelAdapterRegistry,
    NotificationsModule,
} from '@deployer/shared/core/modules/notifications/index'

import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { makePushChannelAdapter } from './adapters/push-channel.adapter'
import { NotificationChannelsController } from './controllers/notification-channels.controller'
import { PushController } from './controllers/push.controller'
import { PushRepository } from './repositories/push.repository'
import { PushService } from './services/push.service'

import type { PushRepositoryShape } from './repositories/push.repository'
import type { PushServiceShape } from './services/push.service'
import type { Context } from 'effect'

/**
 * The push domain: web-push subscriptions.
 *
 * `PushService` and `PushRepository` are Effect services; the module declares the
 * controller and which services its handlers may use. A repository is this domain's
 * private data access: nothing exports it.
 */
export class PushDomainModule extends createModuleContext(
    {
        controllers: [PushController, NotificationChannelsController],
        providers: [
            // The service takes its repository as a constructor argument (see the class doc).
            {
                provide: PushService,
                useFactory: (repository: PushRepositoryShape) =>
                    new PushService.live(repository),
                inject: [PushRepository],
            },
            { provide: PushRepository, useClass: PushRepository.live },
            {
                // The push adapter is registered into the shared channel registry (the
                // notification dispatcher owns the fan-out; identity owns VAPID + devices).
                // Registration happens when Nest builds this module, before any outbox poll.
                provide: Symbol.for('identity/PushChannelAdapter'),
                useFactory: (
                    registry: Context.Service.Shape<
                        typeof ChannelAdapterRegistry
                    >,
                    push: PushServiceShape,
                    repository: Context.Service.Shape<typeof PushRepository>,
                    database: DatabaseShape
                ) => {
                    Effect.runSync(
                        registry.register(
                            makePushChannelAdapter({
                                // The consumer runs without a request context, so the
                                // database handle is supplied explicitly.
                                sendToUsers: (userIds, notification) =>
                                    push
                                        .sendToUsers(userIds, notification)
                                        .pipe(
                                            Effect.provideService(
                                                DatabasePort,
                                                database
                                            ),
                                            Effect.provideService(
                                                PushRepository,
                                                repository
                                            )
                                        ),
                            })
                        )
                    )
                    return { kind: 'push' as const }
                },
                inject: [
                    ChannelAdapterRegistry,
                    PushService,
                    PushRepository,
                    DatabasePort,
                ],
            },
        ],
        // The channel store and dispatcher are exported by the global NotificationsModule;
        // importing it is what puts them in this module's Effect context.
        imports: [NotificationsModule],
        // The DSAR admin read is composed by UserService.
        exports: [PushService],
    },
    DatabasePort
) {}
