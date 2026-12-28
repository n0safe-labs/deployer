import { Context } from 'effect'

import type { DeploymentRepository } from '../repositories/deployment.repository'
import type { DeploymentServiceShape } from '../services/deployment/deployment.service'

/**
 * What the trigger sources and event-triggered deployments depend on: the repository that links a
 * repository URL to its service(s) and the deployment service's system trigger path, both reached
 * as Effect ports (registered in the deployment module with `useExisting`).
 */
export class TriggerServiceLinkPort extends Context.Service<
    TriggerServiceLinkPort,
    Pick<
        DeploymentRepository,
        | 'findServicesBySourceUrl'
        | 'findEnvironmentTriggers'
        | 'getDeploymentEnforcementSeed'
    >
>()('runtime/TriggerServiceLinkPort') {}
export class SystemDeploymentsPort extends Context.Service<
    SystemDeploymentsPort,
    Pick<DeploymentServiceShape, 'triggerDeploymentAsSystem'>
>()('runtime/SystemDeploymentsPort') {}

/**
 * What a deploy-hook call reads before it may dispatch (`DEPLOY-081`): the stored
 * token hash and the service's deployable state. The hash never leaves this port —
 * the hook service compares against it and forgets it.
 */
export class DeployHookLookupPort extends Context.Service<
    DeployHookLookupPort,
    Pick<DeploymentRepository, 'findServiceDeployHook'>
>()('runtime/DeployHookLookupPort') {}
