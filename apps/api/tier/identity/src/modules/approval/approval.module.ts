import { createModuleContext } from '@deployer/nest-effect'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'

import { DatabasePort } from '@identity/core/database/database.port'
import { AuditDomainModule } from '@identity/modules/audit/audit.module'
import { StepUpDomainModule } from '@identity/modules/step-up/step-up.module'

import { ApprovalRepository } from './approval.repository'
import { ApprovalService } from './approval.service'
import { ApprovalController } from './controllers/approval.controller'

import type { ApprovalRepositoryShape } from './approval.repository'

/** Approvals (`SEC-072`): the ledger, its decide/consume surface and its event. */
export class ApprovalDomainModule extends createModuleContext(
    {
        controllers: [ApprovalController],
        exports: [ApprovalService, ApprovalRepository],
        // EventsModule supplies the outbox: a request that is not published is
        // exactly the "approval never notifies" defect (33 §4.1).
        imports: [StepUpDomainModule, AuditDomainModule, EventsModule],
        providers: [
            {
                provide: ApprovalService,
                useFactory: (
                    repository: ApprovalRepositoryShape,
                    publisher: LocalEventOutboxDispatcherService['Service']
                ) => new ApprovalService.live(repository, publisher),
                inject: [ApprovalRepository, LocalEventOutboxDispatcherService],
            },
            { provide: ApprovalRepository, useClass: ApprovalRepository.live },
        ],
    },
    DatabasePort
) {}
