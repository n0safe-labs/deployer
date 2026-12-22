import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditDomainModule } from '@identity/modules/audit/audit.module'
import { GuardrailDomainModule } from '@identity/modules/guardrail/guardrail.module'
import { StepUpDomainModule } from '@identity/modules/step-up/step-up.module'

import { ApprovalRepository } from './approval.repository'
import { ApprovalService } from './approval.service'
import { ApprovalController } from './controllers/approval.controller'

/** Approvals (`SEC-072`): the ledger and its decide/consume surface. */
export class ApprovalDomainModule extends createModuleContext(
    {
        controllers: [ApprovalController],
        exports: [ApprovalService, ApprovalRepository],
        imports: [StepUpDomainModule, AuditDomainModule, GuardrailDomainModule],
        providers: [
            // The repository is yielded per operation, so the service is a plain class.
            { provide: ApprovalService, useClass: ApprovalService.live },
            { provide: ApprovalRepository, useClass: ApprovalRepository.live },
        ],
    },
    DatabasePort
) {}
