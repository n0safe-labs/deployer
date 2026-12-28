import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { projectWorkerTasksContract } from '@deployer/project-contracts'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares'
import { DomainVerificationService } from '@deployer/shared/core/modules/domain/services/domain-verification/domain-verification.service'

/**
 * Reconciliation worker delegates domain verification to the project owner,
 * which owns the domains table the verification sweep reads and writes; the
 * signed system actor is scoped to audience `project`.
 */
const DELEGATED_REASON =
    'reconciliation worker delegates domain verification to project, which owns the domain data the sweep reads and writes; the system actor is scoped to audience project'

/**
 * The project-owned task surface for the reconciliation worker.
 *
 * ── NO TIMER HERE ──────────────────────────────────────────────────────────
 * The handler runs on demand through the task endpoint instead of relying on
 * a project-local periodic sweep.
 */
@Controller()
export class ProjectWorkerTasksController {
    @Implement(projectWorkerTasksContract.run)
    run() {
        return procedure(projectWorkerTasksContract.run)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                switch (input.task) {
                    case 'domain-verification-run': {
                        const verification = yield* DomainVerificationService
                        yield* verification.autoVerifyPendingDomains()
                        return { result: null }
                    }
                }
            })
    }
}
