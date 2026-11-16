import { deploymentRuleSchema } from '@deployer/contracts-entities'
import { standard } from '@deployer/orpc-utils'

export const projectDeploymentRuleOps = standard.zod(
    deploymentRuleSchema,
    'deploymentRule'
)
