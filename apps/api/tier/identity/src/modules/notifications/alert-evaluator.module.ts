import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AlertEvaluatorInternalController } from './controllers/alert-evaluator-internal.controller'
import { AlertEvaluatorRepository } from './repositories/alert-evaluator.repository'

/** Identity owns alert-rule conditions, condition state and evaluator lease. */
export class AlertEvaluatorDomainModule extends createModuleContext(
    {
        controllers: [AlertEvaluatorInternalController],
        providers: [
            {
                provide: AlertEvaluatorRepository,
                useClass: AlertEvaluatorRepository.live,
            },
        ],
    },
    DatabasePort
) {}
