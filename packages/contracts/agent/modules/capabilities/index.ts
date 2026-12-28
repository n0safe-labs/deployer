import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { standardDomainErrorContracts } from '@deployer/orpc-utils'
import { route } from '@deployer/orpc-utils/builder'

import {
    capabilityDescribeInputSchema,
    capabilityDescribeOutputSchema,
    capabilityInvokeInputSchema,
    capabilityInvokeOutputSchema,
    capabilitySearchInputSchema,
    capabilitySearchOutputSchema,
} from './schemas'

export * from './schemas'

/**
 * Search the allowlisted capability catalogue.
 *
 * The MCP tool name comes from the OpenAPI `operationId`; the Agent API's own
 * HTTP path stays under `/agent`.
 */
export const capabilitySearchContract = route({
    method: 'POST',
    path: '/capabilities/search',
    operationId: 'deployer.search_capabilities',
    summary: 'Search Deployer agent capabilities',
    description:
        'Search the allowlisted Deployer capability catalogue by query, domain, category or keywords. Returns stable capability ids and concise descriptions; use capabilities.describe to inspect the full input schema before invoking.',
})
    .input((b) => b.body(capabilitySearchInputSchema))
    .output(capabilitySearchOutputSchema)
    .tags('Agent Capabilities')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const capabilityDescribeContract = route({
    method: 'POST',
    path: '/capabilities/describe',
    operationId: 'deployer.describe_capability',
    summary: 'Describe one Deployer agent capability',
    description:
        'Return the complete definition of one allowlisted Deployer capability: description, input and output JSON schemas, required permissions, risk, side effects, constraints and confirmation policy.',
})
    .input((b) => b.body(capabilityDescribeInputSchema))
    .output(capabilityDescribeOutputSchema)
    .tags('Agent Capabilities')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const capabilityInvokeContract = route({
    method: 'POST',
    path: '/capabilities/invoke',
    operationId: 'deployer.invoke',
    summary: 'Invoke one Deployer agent capability',
    description:
        'Invoke one allowlisted Deployer capability with validated arguments. Read capabilities return a structured result. Mutating and destructive capabilities are two-phase: call without approve to receive a plan and planHash, then call again with approve: true and the same planHash to execute exactly that plan. The Agent API validates arguments server-side and domain services still enforce their own authorization and approval policies.',
})
    .input((b) => b.body(capabilityInvokeInputSchema))
    .output(capabilityInvokeOutputSchema)
    .tags('Agent Capabilities')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const capabilitiesContract = oc
    .meta(openapi({ tags: ['Agent Capabilities'] }))
    .router({
        search: capabilitySearchContract,
        describe: capabilityDescribeContract,
        invoke: capabilityInvokeContract,
    })

export type CapabilitiesContract = typeof capabilitiesContract
