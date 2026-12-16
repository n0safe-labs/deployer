import { approvalsListTool } from './approvals'
import {
    accessAuditTool,
    auditListTool,
    auditRetentionTool,
    auditVerifyTool,
} from './audit'
import {
    backupsListTool,
    databasesBackupsTool,
    databasesGetTool,
    databasesListTool,
} from './databases'
import {
    deploymentsGetTool,
    deploymentsListTool,
    deploymentsLogsTool,
} from './deployments'
import { domainsListTool } from './domains'
import { environmentListTool } from './environment'
import { fleetNodesTool } from './fleet'
import {
    deploymentsDiagnoseTool,
    groupDomainsTool,
    groupsSchemaTool,
    metricsSummaryTool,
} from './observability'
import { projectsListTool } from './projects'
import {
    previewsListTool,
    releaseSetsGetTool,
    releaseSetsListTool,
} from './release-sets'
import { runtimeCallTool, runtimeInfoTool, runtimeWhoamiTool } from './runtime'
import { servicesListTool } from './services'
import { deployerHealthTool, deployerVersionTool } from './system'
import {
    deploymentsCancelTool,
    deploymentsPromoteTool,
    deploymentsRetryTool,
    deploymentsRollbackTool,
    deploymentsScaleTool,
    deploymentsTriggerTool,
    releaseSetsCreateTool,
    releaseSetsRollbackTool,
} from './writes'

import type { ToolDefinition } from './types'

/**
 * Reads stay read-only: their only upstream verb is a GET. Writes are
 * two-phase: a plan call (reads and a hash only) and an execute call that
 * requires `approve: true` plus the exact hash. Approval decisions
 * (`approve`/`reject`) are deliberately absent: a process-wide MCP token
 * cannot supply the per-human identity assurance a decision needs, so those
 * stay in the dashboard.
 */
export const tools: readonly ToolDefinition[] = [
    projectsListTool,
    servicesListTool,
    deploymentsListTool,
    deploymentsGetTool,
    deploymentsLogsTool,
    deploymentsDiagnoseTool,
    fleetNodesTool,
    domainsListTool,
    deployerHealthTool,
    metricsSummaryTool,
    deployerVersionTool,
    approvalsListTool,
    releaseSetsListTool,
    releaseSetsGetTool,
    previewsListTool,
    environmentListTool,
    groupsSchemaTool,
    groupDomainsTool,
    auditListTool,
    auditVerifyTool,
    auditRetentionTool,
    accessAuditTool,
    databasesListTool,
    databasesGetTool,
    databasesBackupsTool,
    backupsListTool,
    deploymentsTriggerTool,
    deploymentsRollbackTool,
    deploymentsScaleTool,
    deploymentsCancelTool,
    deploymentsRetryTool,
    deploymentsPromoteTool,
    releaseSetsCreateTool,
    releaseSetsRollbackTool,
    runtimeInfoTool,
    runtimeWhoamiTool,
    runtimeCallTool,
]

export const toolsByName: ReadonlyMap<string, ToolDefinition> = new Map(
    tools.map((tool) => [tool.name, tool])
)
