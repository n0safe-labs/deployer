import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { OperationalReportRepository } from '../repositories/operational-report.repository'

const DELEGATED_REASON =
    'identity owns operational_reports; the BFF verified its caller and delegates SLO/incident report store reads and writes'

@Controller()
export class OperationalReportsInternalController {
    @Implement(identityInternalContract.listOperationalReports)
    listOperationalReports() {
        return procedure(identityInternalContract.listOperationalReports)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* OperationalReportRepository
                return yield* repository.list(input)
            })
    }

    @Implement(identityInternalContract.findOperationalReport)
    findOperationalReport() {
        return procedure(identityInternalContract.findOperationalReport)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* OperationalReportRepository
                return yield* repository.findById(input)
            })
    }

    @Implement(identityInternalContract.insertOperationalReport)
    insertOperationalReport() {
        return procedure(identityInternalContract.insertOperationalReport)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* OperationalReportRepository
                return yield* repository.insert(input)
            })
    }

    @Implement(identityInternalContract.deleteOperationalReport)
    deleteOperationalReport() {
        return procedure(identityInternalContract.deleteOperationalReport)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* OperationalReportRepository
                return yield* repository.delete(input)
            })
    }
}
