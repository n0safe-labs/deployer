import { Effect, type Context } from 'effect'

import type { ApiEnv } from '@deployer/env'
import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    AlertRuleRepository,
    ChannelAdapterRegistry,
    NotificationControlRepository,
    NotificationDispatcher,
    NotificationRepository,
    builtInChannelAdapters,
    createEmailChannelAdapter,
} from '@deployer/shared/core/modules/notifications/index'
import type {
    AlertRuleRepositoryShape,
    NotificationControlRepositoryShape,
    NotificationRepositoryShape,
} from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { HeartbeatMonitorController } from './controllers/heartbeat-monitor.controller'
import { HeartbeatNotificationController } from './controllers/heartbeat-notification.controller'
import { HeartbeatPingController } from './controllers/heartbeat-ping.controller'
import { HeartbeatNotificationPort } from './heartbeat-notification.port'
import { HeartbeatMonitorRepository } from './repositories/heartbeat-monitor.repository'
import { HeartbeatNotificationLedgerRepository } from './repositories/heartbeat-notification.repository'
import { HeartbeatEvaluatorService } from './services/heartbeat-evaluator.service'
import { HeartbeatMonitorService } from './services/heartbeat-monitor.service'
import { HeartbeatNotificationService } from './services/heartbeat-notification.service'

import type { HeartbeatEvaluatorServiceShape } from './services/heartbeat-evaluator.service'
import type { HeartbeatMonitorServiceShape } from './services/heartbeat-monitor.service'

/**
 * Heartbeat / dead-man monitors.
 *
 * Owns the management controller, the plain public ping controller, the
 * notification ledger/test-send controller, the leased evaluator lifecycle and
 * the lease-based notification retry worker. The BFF root registers this module
 * once (`bff.module.ts` imports `MonitoringModule`); everything else is
 * feature-local. `DatabasePort` is the global database module and is yielded by
 * the repositories.
 *
 * ── WHY NOTIFICATION COLLABORATORS ARE BUILT HERE ───────────────────────────
 * `HeartbeatNotificationService` dispatches through the shared
 * `NotificationDispatcher` (same adapters, maintenance/silence evaluation and
 * transport ledger as every other alert). Importing the shared
 * `NotificationsModule` would register its outbox consumer a second time in
 * this process, so the dispatcher + channel store are provided directly here,
 * exactly as the BFF `NotificationsModule` does for route digests. The
 * `HeartbeatNotificationPort` token is an alias of the real service; there is no
 * unconfigured fallback.
 */
export class MonitoringModule extends createModuleContext(
    {
        imports: [EnvModule, PlatformAuditModule],
        controllers: [
            HeartbeatMonitorController,
            HeartbeatPingController,
            HeartbeatNotificationController,
        ],
        providers: [
            {
                provide: HeartbeatMonitorRepository,
                useClass: HeartbeatMonitorRepository.live,
            },
            {
                provide: HeartbeatNotificationLedgerRepository,
                useClass: HeartbeatNotificationLedgerRepository.live,
            },
            {
                provide: NotificationRepository,
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new NotificationRepository.live(database),
                inject: [DatabasePort],
            },
            {
                provide: NotificationControlRepository,
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new NotificationControlRepository.live(database),
                inject: [DatabasePort],
            },
            {
                provide: AlertRuleRepository,
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new AlertRuleRepository.live(database),
                inject: [DatabasePort],
            },
            {
                provide: ChannelAdapterRegistry,
                useFactory: (env: EnvService) => {
                    const registry = new ChannelAdapterRegistry.live()
                    for (const adapter of builtInChannelAdapters)
                        Effect.runSync(registry.register(adapter))
                    Effect.runSync(
                        registry.register(
                            createEmailChannelAdapter({
                                get: (key) => env.get(key as keyof ApiEnv),
                            })
                        )
                    )
                    return registry
                },
                inject: [EnvService],
            },
            {
                provide: NotificationDispatcher,
                useFactory: (
                    repository: NotificationRepositoryShape,
                    adapters: Context.Service.Shape<
                        typeof ChannelAdapterRegistry
                    >,
                    control: NotificationControlRepositoryShape,
                    alerts: AlertRuleRepositoryShape
                ) =>
                    new NotificationDispatcher.live(
                        repository,
                        adapters,
                        undefined,
                        undefined,
                        undefined,
                        control,
                        alerts
                    ),
                inject: [
                    NotificationRepository,
                    ChannelAdapterRegistry,
                    NotificationControlRepository,
                    AlertRuleRepository,
                ],
            },
            {
                provide: HeartbeatNotificationService,
                useFactory: () => new HeartbeatNotificationService.live(),
            },
            {
                provide: HeartbeatNotificationPort,
                useExisting: HeartbeatNotificationService,
            },
            {
                // The implementation owns its options (clock); useFactory
                // keeps Nest from resolving the optional options object.
                provide: HeartbeatMonitorService,
                useFactory: () => new HeartbeatMonitorService.live(),
            },
            {
                provide: HeartbeatEvaluatorService,
                useFactory: () => new HeartbeatEvaluatorService.live(),
            },
            serviceLifecycle(HeartbeatEvaluatorService),
            serviceLifecycle(HeartbeatNotificationService),
        ],
    },
    DatabasePort,
    PlatformAuditRepository,
    PlatformAuditService
) {}

export type { HeartbeatEvaluatorServiceShape, HeartbeatMonitorServiceShape }
