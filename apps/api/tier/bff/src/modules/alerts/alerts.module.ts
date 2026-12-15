import { Effect, type Context } from 'effect'

import type { ApiEnv } from '@deployer/env'
import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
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
import type { NotificationControlRepositoryShape } from '@deployer/shared/core/modules/notifications/index'
import type { NotificationRepositoryShape } from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'
import { PlatformMetricsClientsPort } from '../platform-metrics/domain/platform-metrics.clients.port'
import { PlatformMetricsModule } from '../platform-metrics/platform-metrics.module'
import { PlatformMetricsRepository } from '../platform-metrics/repositories/platform-metrics.repository'
import { PlatformMetricsService } from '../platform-metrics/services/platform-metrics/platform-metrics.service'

import { AlertRulesController } from './controllers/alert-rules.controller'
import { AlertSilencesController } from './controllers/alert-silences.controller'
import { AlertEvaluatorRepository } from './repositories/alert-evaluator.repository'
import { AlertEvaluationService } from './services/alert-evaluation.service'
import { AlertRulesService } from './services/alert-rules.service'
import { AlertSilencesService } from './services/alert-silences.service'
import {
    RunbookTriggerClient,
    type RunbookTriggerClientShape,
} from './services/runbook-trigger.client'

/**
 * Alerts → Rules and Silences.
 *
 * ── WHY THIS DOES NOT IMPORT `NotificationsModule` ──────────────────────────
 * That module registers the outbox consumer and the digest worker at boot.
 * Importing it here would start a second consumer in the same process and each
 * would see the same outbox row. The pieces the evaluator needs (channel store,
 * adapters, dispatcher) are built directly over the BFF's global database,
 * exactly as `modules/notifications` builds the maintenance service.
 *
 * ── WHY IT IMPORTS `PlatformMetricsModule` ──────────────────────────────────
 * Platform alerts are derived from the operational snapshot; the evaluator must
 * read the same composition the `/metrics` endpoint serves, not a second copy.
 */
export class AlertsModule extends createModuleContext(
    {
        imports: [EnvModule, PlatformAuditModule, PlatformMetricsModule],
        controllers: [AlertRulesController, AlertSilencesController],
        providers: [
            {
                provide: AlertRuleRepository,
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new AlertRuleRepository.live(database),
                inject: [DatabasePort],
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
                provide: ChannelAdapterRegistry,
                useFactory: (env: EnvService) => {
                    const registry = new ChannelAdapterRegistry.live()
                    for (const adapter of builtInChannelAdapters)
                        Effect.runSync(registry.register(adapter))
                    // SMTP is optional; the adapter is always registered so an
                    // `email` channel reports a named not-configured result.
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
                provide: RunbookTriggerClient,
                useFactory: () => new RunbookTriggerClient.live(),
            },
            {
                provide: NotificationDispatcher,
                useFactory: (
                    repository: NotificationRepositoryShape,
                    adapters: Context.Service.Shape<
                        typeof ChannelAdapterRegistry
                    >,
                    control: NotificationControlRepositoryShape,
                    alerts: Context.Service.Shape<typeof AlertRuleRepository>,
                    triggerRunbooks: RunbookTriggerClientShape,
                    secrets: PlatformSecretShape
                ) =>
                    new NotificationDispatcher.live(
                        repository,
                        adapters,
                        undefined,
                        undefined,
                        undefined,
                        control,
                        alerts,
                        (input) =>
                            triggerRunbooks
                                .trigger(input)
                                .pipe(
                                    Effect.provideService(
                                        PlatformSecret,
                                        secrets
                                    )
                                )
                    ),
                inject: [
                    NotificationRepository,
                    ChannelAdapterRegistry,
                    NotificationControlRepository,
                    AlertRuleRepository,
                    RunbookTriggerClient,
                    PlatformSecret,
                ],
            },
            {
                // The implementation owns its options (interval/clock/owner);
                // `useFactory` keeps Nest from resolving the optional options
                // object as a class parameter.
                provide: AlertEvaluationService,
                useFactory: () => new AlertEvaluationService.live(),
            },
            serviceLifecycle(AlertEvaluationService),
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
    },
    DatabasePort,
    PlatformAuditRepository,
    PlatformAuditService,
    PlatformMetricsService,
    PlatformMetricsRepository,
    PlatformMetricsClientsPort,
    AlertRuleRepository,
    AlertEvaluatorRepository,
    NotificationRepository,
    NotificationControlRepository,
    ChannelAdapterRegistry,
    NotificationDispatcher,
    RunbookTriggerClient,
    PlatformSecret,
    AlertEvaluationService,
    AlertRulesService,
    AlertSilencesService
) {}
