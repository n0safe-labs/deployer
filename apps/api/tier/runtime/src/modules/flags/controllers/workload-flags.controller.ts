import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    runtimeWorkloadContract,
    type RuntimeWorkloadFlagsQuery,
} from '@deployer/runtime-contracts'
import { requireWorkloadScope } from '@deployer/shared/core/modules/workload-auth/index'

import { WorkloadFlagsService } from '../services/workload-flags.service'

/**
 * A workload's own flag view.
 *
 * The signed workload token decides who the caller is (`flags.read` scope, project,
 * service and environment); query input can only narrow keys and supply a rollout
 * subject. The service re-checks project/service ownership and organization before
 * evaluating the runtime-owned flag rows in read-only mode.
 */
const SCOPE_REASON =
    'the signed workload token is verified with the flags.read scope and the flags service re-checks project/service ownership before evaluating flags'

@Controller()
export class WorkloadFlagsController {
    @Implement(runtimeWorkloadContract.flags)
    flags() {
        return procedure(runtimeWorkloadContract.flags)
            .use(requireWorkloadScope('flags.read'))
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const flags = yield* WorkloadFlagsService
                const query: RuntimeWorkloadFlagsQuery = input.query ?? {}
                return yield* flags.evaluateForWorkload({
                    projectId: context.workload.projectId,
                    serviceId: context.workload.serviceId,
                    environment: context.workload.environment,
                    ...(query.subjectId === undefined
                        ? {}
                        : { subjectId: query.subjectId }),
                    ...(query.keys === undefined ? {} : { keys: query.keys }),
                })
            })
    }
}
