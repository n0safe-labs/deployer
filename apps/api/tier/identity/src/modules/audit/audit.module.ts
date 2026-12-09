import { Effect } from 'effect'

import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { EventConsumerRegistry } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import type { EventConsumerRegistryShape } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'

import { DatabasePort } from '@identity/core/database/database.port'
import type { DatabaseShape } from '@identity/core/database/database.port'

import { AuthAuditRetentionScheduler } from './audit-retention-scheduler.service'
import { AuditRetentionRepository } from './audit-retention.repository'
import { AuditRepository } from './audit.repository'
import { AuditService } from './audit.service'
import { AuditController } from './controllers/audit.controller'
import { DenialAuditInstaller } from './denial-audit.installer'
import { registerPlatformAuditConsumer } from './platform-audit.consumer'

import type { AuditServiceShape } from './audit.service'

const platformAuditConsumer = Symbol('identity/PlatformAuditConsumer')

/** The audit log: append-only reads, plus the event-bus consumer that records platform actions. */
export class AuditDomainModule extends createModuleContext(
    {
        imports: [EventsModule],
        controllers: [AuditController],
        exports: [AuditService, AuditRepository],
        providers: [
            // The service takes its repository as a constructor argument (see the class doc).
            {
                provide: AuditService,
                useFactory: (repository: AuditRepository['Service']) =>
                    new AuditService.live(repository),
                inject: [AuditRepository],
            },
            { provide: AuditRepository, useClass: AuditRepository.live },
            {
                provide: AuditRetentionRepository,
                useClass: AuditRetentionRepository.live,
            },
            {
                provide: AuthAuditRetentionScheduler,
                useClass: AuthAuditRetentionScheduler.live,
            },
            serviceLifecycle(AuthAuditRetentionScheduler),
            DenialAuditInstaller,
            {
                provide: platformAuditConsumer,
                useFactory: (
                    consumers: EventConsumerRegistryShape,
                    audit: AuditServiceShape,
                    database: DatabaseShape
                ) => {
                    Effect.runSync(
                        registerPlatformAuditConsumer(
                            consumers,
                            audit,
                            database
                        )
                    )
                    return { name: 'audit.platform-events' }
                },
                inject: [EventConsumerRegistry, AuditService, DatabasePort],
            },
        ],
    },
    DatabasePort
) {}
