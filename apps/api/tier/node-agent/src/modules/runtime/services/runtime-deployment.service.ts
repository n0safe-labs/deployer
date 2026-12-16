import { Context, Effect } from 'effect'

import {
    domainAppDeploymentSchema,
    type RuntimeDeployment,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeDomainGateway,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainError,
} from './runtime-domain-gateway.service'

import type { NodeState } from '../../node/services/node-state/node-state.service'

export class RuntimeDeploymentMismatchError extends Error {
    readonly code = 'DEPLOYMENT_IDENTITY_MISMATCH' as const
    readonly reason = 'deployment_identity_mismatch' as const

    constructor() {
        super(
            'Runtime deployment metadata does not match the workload identity.'
        )
        this.name = 'RuntimeDeploymentMismatchError'
    }
}

export type RuntimeDeploymentServiceShape = {
    readonly get: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeDeployment,
        RuntimeDomainError | RuntimeDeploymentMismatchError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimeDeploymentServiceImpl implements RuntimeDeploymentServiceShape {
    get(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDeploymentServiceShape['get']> {
        return Effect.gen(function* () {
            const gateway = yield* RuntimeDomainGateway
            const result = yield* gateway.getDeployment(call)
            const parsed = domainAppDeploymentSchema.safeParse(result)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'invalid_response'
                    )
                )
            }
            const deployment = parsed.data
            const workload = call.workload
            if (
                typeof workload.organizationId !== 'string' ||
                workload.organizationId === '' ||
                typeof workload.environmentId !== 'string' ||
                workload.environmentId === '' ||
                deployment.organizationId !== workload.organizationId ||
                deployment.deploymentId !== workload.deploymentId ||
                deployment.serviceId !== workload.serviceId ||
                deployment.projectId !== workload.projectId ||
                deployment.environmentId !== workload.environmentId ||
                deployment.environment !== workload.environment ||
                deployment.node !== workload.node
            ) {
                return yield* Effect.fail(new RuntimeDeploymentMismatchError())
            }
            return deployment
        })
    }
}

export class RuntimeDeploymentService extends Context.Service<
    RuntimeDeploymentService,
    RuntimeDeploymentServiceShape
>()('node-agent/RuntimeDeploymentService') {
    static readonly live = RuntimeDeploymentServiceImpl
}
