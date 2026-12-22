import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { GuardrailController } from './controllers/guardrail.controller'
import { GuardrailRepository } from './guardrail.repository'
import { GuardrailPolicyService } from './guardrail.service'

/** Guardrail policies, request-path evaluation, signed bundle and bounded decision log. */
export class GuardrailDomainModule extends createModuleContext(
    {
        controllers: [GuardrailController],
        exports: [GuardrailPolicyService, GuardrailRepository],
        providers: [
            {
                provide: GuardrailPolicyService,
                useClass: GuardrailPolicyService.live,
            },
            {
                provide: GuardrailRepository,
                useClass: GuardrailRepository.live,
            },
        ],
    },
    DatabasePort
) {}
