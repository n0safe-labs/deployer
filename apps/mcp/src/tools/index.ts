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

import type { ToolDefinition } from './types'

/**
 * Every exposed tool is read-only. There is deliberately no create, update,
 * delete, deploy, rollback, restart or exec tool: the server is an observability
 * surface, not a second control plane.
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
]

export const toolsByName: ReadonlyMap<string, ToolDefinition> = new Map(
    tools.map((tool) => [tool.name, tool])
)
