import { Effect } from 'effect'

import { createModuleContext } from '@deployer/nest-effect'
import { EventConsumerRegistry } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import type { EventConsumerRegistryShape } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'

import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import { PlatformControlStore } from '@deployer/shared/core/modules/platform-control/platform-control.store'

import { AuthAuditRetentionScheduler } from './audit-retention-scheduler.service'
import { AuditRetentionRepository } from './audit-retention/audit-retention.repository'
import { AuditRepository } from './audit.repository'
import { AuditService } from './audit.service'
import { IdentityComplianceGovernanceRepository } from './compliance-governance/identity-compliance-governance.repository'
import { AuditController } from './controllers/audit.controller'
import { IdentityAuditInternalController } from './controllers/identity-audit-internal.controller'
import { IdentityComplianceGovernanceInternalController } from './controllers/identity-compliance-governance-internal.controller'
import { IdentityGovernanceInternalController } from './controllers/identity-governance-internal.controller'
import { IdentityIncidentInternalController } from './controllers/identity-incident-internal.controller'
import { DenialAuditInstaller } from './denial-audit.installer'
import { IncidentWriteRepository } from './incident-writes/incident-write.repository'
import { registerPlatformAuditConsumer } from './platform-audit.consumer'

import type { AuditServiceShape } from './audit.service'

const platformAuditConsumer = Symbol('identity/PlatformAuditConsumer')

/** The audit log: append-only reads, plus the event-bus consumer that records platform actions. */
export class AuditDomainModule extends createModuleContext(
    {
        imports: [EventsModule],
        controllers: [
            AuditController,
            IdentityAuditInternalController,
            IdentityGovernanceInternalController,
            IdentityComplianceGovernanceInternalController,
            IdentityIncidentInternalController,
        ],
        exports: [
            AuditService,
            AuditRepository,
            AuthAuditRetentionScheduler,
            AuditRetentionRepository,
        ],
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
                provide: IdentityComplianceGovernanceRepository,
                useClass: IdentityComplianceGovernanceRepository.live,
            },
            {
                provide: AuditRetentionRepository,
                useClass: AuditRetentionRepository.live,
            },
            {
                provide: IncidentWriteRepository,
                useClass: IncidentWriteRepository.live,
            },
            // Periodic enforcement runs through the internal identity worker-task
            // contract (`auth-audit-retention-run`).
            {
                provide: AuthAuditRetentionScheduler,
                useClass: AuthAuditRetentionScheduler.live,
            },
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
    DatabasePort,
    PlatformControlStore
) {}
