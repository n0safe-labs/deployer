import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { capabilitiesContract } from './modules/capabilities'
import { workflowsContract } from './modules/workflows'

export * from './modules/capabilities'
export * from './modules/workflows'

/**
 * The Agent API contract: what an LLM agent or an Agent Runtime may ask the
 * Deployer platform to do.
 *
 * It is independent of the BFF screen contract. Every operation is either a
 * generic capability gateway call (search/describe/invoke against an
 * allowlisted registry) or a curated cross-service workflow backed by real
 * domain-service operations.
 */
export const agentContract = oc
    .meta(openapi({ tags: ['Agent API'], prefix: '/agent' }))
    .router({
        capabilities: capabilitiesContract,
        workflows: workflowsContract,
    })

export type AgentContract = typeof agentContract
