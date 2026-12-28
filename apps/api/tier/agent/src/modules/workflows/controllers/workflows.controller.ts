import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { agentContract } from '@deployer/agent-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { WorkflowService } from '../services/workflow.service'

const DELEGATED_REASON =
    'the agent boundary requires the caller’s workflow permissions in the service, and each domain service still enforces its own authorization and approval policy'

@Controller()
export class WorkflowsController {
    @Implement(agentContract.workflows.inspectProject)
    inspectProject() {
        return procedure(agentContract.workflows.inspectProject)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context }) {
                const session = context.auth.requireAuth()
                const workflows = yield* WorkflowService
                return yield* workflows.inspectProject({ input, session })
            })
    }

    @Implement(agentContract.workflows.diagnoseDeployment)
    diagnoseDeployment() {
        return procedure(agentContract.workflows.diagnoseDeployment)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context }) {
                const session = context.auth.requireAuth()
                const workflows = yield* WorkflowService
                return yield* workflows.diagnoseDeployment({
                    input,
                    session,
                })
            })
    }

    @Implement(agentContract.workflows.prepareDeployment)
    prepareDeployment() {
        return procedure(agentContract.workflows.prepareDeployment)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context }) {
                const session = context.auth.requireAuth()
                const workflows = yield* WorkflowService
                return yield* workflows.prepareDeployment({
                    input,
                    session,
                })
            })
    }
}
