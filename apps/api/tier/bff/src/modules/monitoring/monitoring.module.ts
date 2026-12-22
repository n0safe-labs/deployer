import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { HeartbeatMonitorController } from './controllers/heartbeat-monitor.controller'
import { HeartbeatPingController } from './controllers/heartbeat-ping.controller'
import {
    HeartbeatNotificationPort,
    createUnconfiguredHeartbeatNotificationPort,
} from './heartbeat-notification.port'
import { HeartbeatMonitorRepository } from './repositories/heartbeat-monitor.repository'
import { HeartbeatEvaluatorService } from './services/heartbeat-evaluator.service'
import { HeartbeatMonitorService } from './services/heartbeat-monitor.service'

import type { HeartbeatEvaluatorServiceShape } from './services/heartbeat-evaluator.service'
import type { HeartbeatMonitorServiceShape } from './services/heartbeat-monitor.service'

/**
 * Heartbeat / dead-man monitors.
 *
 * Owns the management controller, the plain public ping controller and the
 * leased evaluator lifecycle. The BFF root registers this module once
 * (`bff.module.ts` imports `MonitoringModule`); everything else is feature-local.
 * `DatabasePort` is the global database module and is yielded by the repository.
 *
 * The default notification provider is deliberately the unconfigured one: it
 * records `not_called` naming the missing transport instead of faking a send.
 */
export class MonitoringModule extends createModuleContext(
    {
        controllers: [HeartbeatMonitorController, HeartbeatPingController],
        providers: [
            {
                provide: HeartbeatMonitorRepository,
                useClass: HeartbeatMonitorRepository.live,
            },
            {
                provide: HeartbeatNotificationPort,
                useFactory: () => createUnconfiguredHeartbeatNotificationPort(),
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
        ],
    },
    DatabasePort
) {}

export type { HeartbeatEvaluatorServiceShape, HeartbeatMonitorServiceShape }
