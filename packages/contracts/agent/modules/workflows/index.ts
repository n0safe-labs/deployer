import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { standardDomainErrorContracts } from '@deployer/orpc-utils'
import { route } from '@deployer/orpc-utils/builder'

import {
    diagnoseDeploymentInputSchema,
    diagnoseDeploymentOutputSchema,
    inspectProjectInputSchema,
    inspectProjectOutputSchema,
    prepareDeploymentInputSchema,
    prepareDeploymentOutputSchema,
} from './schemas'

export * from './schemas'

export const inspectProjectWorkflowContract = route({
    method: 'POST',
    path: '/workflows/inspect-project',
    operationId: 'deployer.inspect_project',
    summary: 'Inspect a project across domain services',
    description:
        'Compose the project record, its services, its environments and its recent deployments into one read-only inspection result. Each domain service still enforces the caller’s access.',
})
    .input((b) => b.body(inspectProjectInputSchema))
    .output(inspectProjectOutputSchema)
    .tags('Agent Workflows')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const diagnoseDeploymentWorkflowContract = route({
    method: 'POST',
    path: '/workflows/diagnose-deployment',
    operationId: 'deployer.diagnose_deployment',
    summary: 'Diagnose a deployment from its record and logs',
    description:
        'Read a deployment and a bounded tail of its logs, then return deterministic findings with evidence and suggested next actions. Read-only: it never retries, rolls back or changes the deployment.',
})
    .input((b) => b.body(diagnoseDeploymentInputSchema))
    .output(diagnoseDeploymentOutputSchema)
    .tags('Agent Workflows')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const prepareDeploymentWorkflowContract = route({
    method: 'POST',
    path: '/workflows/prepare-deployment',
    operationId: 'deployer.prepare_deployment',
    summary: 'Prepare a deployment with a read-only dry run',
    description:
        'Run the runtime’s read-only deployment dry run for a service, environment and source ref. Nothing is created or deployed; use the deployments.trigger capability with its two-phase plan/confirm flow to execute.',
})
    .input((b) => b.body(prepareDeploymentInputSchema))
    .output(prepareDeploymentOutputSchema)
    .tags('Agent Workflows')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const workflowsContract = oc
    .meta(openapi({ tags: ['Agent Workflows'] }))
    .router({
        inspectProject: inspectProjectWorkflowContract,
        diagnoseDeployment: diagnoseDeploymentWorkflowContract,
        prepareDeployment: prepareDeploymentWorkflowContract,
    })

export type WorkflowsContract = typeof workflowsContract
