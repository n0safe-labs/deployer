import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { NotificationControlRepository } from '../notifications/remote/control.repository'
import { NotificationDispatcher } from '../notifications/remote/dispatcher'
import { NotificationRepository } from '../notifications/remote/notification.repository'
import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'
import { PlatformMetricsClientsPort } from '../platform-metrics/domain/platform-metrics.clients.port'
import { PlatformMetricsModule } from '../platform-metrics/platform-metrics.module'
import { MetricStoreRepository } from '../platform-metrics/repositories/metric-store.repository'
import { PlatformMetricsRepository } from '../platform-metrics/repositories/platform-metrics.repository'
import { PlatformMetricsService } from '../platform-metrics/services/platform-metrics/platform-metrics.service'

import { AlertRulesController } from './controllers/alert-rules.controller'
import { AlertSilencesController } from './controllers/alert-silences.controller'
import { AlertRuleRepository } from './remote/alert-rule.repository'
import { AlertEvaluatorRepository } from './repositories/alert-evaluator.repository'
import { AlertEvaluationService } from './services/alert-evaluation.service'
import { AlertRulesService } from './services/alert-rules.service'
import { AlertSilencesService } from './services/alert-silences.service'

/**
 * Alerts → Rules and Silences.
 *
 * ── WHY THIS DOES NOT IMPORT `NotificationsModule` ──────────────────────────
 * That module registers the outbox consumer and the digest worker at boot.
 * Importing it here would start a second consumer in the same process and each
 * would see the same outbox row. The alert-rule, channel, control and dispatch
 * pieces the evaluator needs are remote adapters over identity's internal
 * contract: identity owns those tables and runs the shared dispatcher there.
 *
 * ── WHY IT IMPORTS `PlatformMetricsModule` ──────────────────────────────────
 * Platform alerts are derived from the operational snapshot; the evaluator must
 * read the same composition the `/metrics` endpoint serves, not a second copy.
 */
export class AlertsModule extends createModuleContext(
    {
        imports: [PlatformAuditModule, PlatformMetricsModule],
        controllers: [AlertRulesController, AlertSilencesController],
        providers: [
            {
                provide: AlertRuleRepository,
                useClass: AlertRuleRepository.live,
            },
            {
                provide: NotificationRepository,
                useClass: NotificationRepository.live,
            },
            {
                provide: NotificationControlRepository,
                useClass: NotificationControlRepository.live,
            },
            {
                provide: NotificationDispatcher,
                useClass: NotificationDispatcher.live,
            },
            {
                // The implementation owns its options (interval/clock/owner);
                // `useFactory` keeps Nest from resolving the optional options
                // object as a class parameter.
                provide: AlertEvaluationService,
                useFactory: () => new AlertEvaluationService.live(),
            },
            {
                provide: AlertEvaluatorRepository,
                useClass: AlertEvaluatorRepository.live,
            },
            {
                provide: AlertRulesService,
                useClass: AlertRulesService.live,
            },
            {
                provide: AlertSilencesService,
                useClass: AlertSilencesService.live,
            },
        ],
        exports: [
            AlertEvaluationService,
            AlertRuleRepository,
            AlertEvaluatorRepository,
            NotificationDispatcher,
        ],
    },
    PlatformAuditRepository,
    PlatformAuditService,
    PlatformMetricsService,
    PlatformMetricsRepository,
    PlatformMetricsClientsPort,
    MetricStoreRepository,
    AlertRuleRepository,
    AlertEvaluatorRepository,
    NotificationRepository,
    NotificationControlRepository,
    NotificationDispatcher,
    AlertEvaluationService,
    AlertRulesService,
    AlertSilencesService,
    ServiceClients,
    PlatformSecret
) {}
