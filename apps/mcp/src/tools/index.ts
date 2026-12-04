import {
    deploymentsGetTool,
    deploymentsListTool,
    deploymentsLogsTool,
} from './deployments'
import { domainsListTool } from './domains'
import { fleetNodesTool } from './fleet'
import { projectsListTool } from './projects'
import { servicesListTool } from './services'
import { deployerHealthTool, deployerVersionTool } from './system'
import {
    deploymentsRollbackTool,
    deploymentsScaleTool,
    deploymentsTriggerTool,
} from './writes'

import type { ToolDefinition } from './types'

/**
 * Reads stay read-only. The only writes are the three deployment actions, and
 * each is two-phase: a plan call (reads and a hash only) and an execute call
 * that requires `approve: true` plus the exact hash. There is deliberately no
 * create, update, delete, cancel, retry, promote, approve, reject or exec tool.
 */
export const tools: readonly ToolDefinition[] = [
    projectsListTool,
    servicesListTool,
    deploymentsListTool,
    deploymentsGetTool,
    deploymentsLogsTool,
    fleetNodesTool,
    domainsListTool,
    deployerHealthTool,
    deployerVersionTool,
    deploymentsTriggerTool,
    deploymentsRollbackTool,
    deploymentsScaleTool,
]

export const toolsByName: ReadonlyMap<string, ToolDefinition> = new Map(
    tools.map((tool) => [tool.name, tool])
)
