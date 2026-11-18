import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

/**
 * The create wizard has no environment step, so the first run goes to
 * `production` — the same default the manual trigger dialog uses. The trigger
 * accepts any project environment name (DEPLOY-007).
 */
export const FIRST_DEPLOY_ENVIRONMENT = 'production'

type TriggerEnvironment = NonNullable<DeploymentTriggerInput['environment']>

export interface FirstDeploymentRequest {
    serviceId: string
    environment: TriggerEnvironment
}

/**
 * The payload for the first deployment of a just-created service, or null when
 * the create call returned no id (nothing to deploy against).
 *
 * No `source`: since DEPLOY-002 the server resolves repository, builder, runner,
 * port, health check and start command from the saved service row.
 */
export function planFirstDeployment(input: {
    serviceId?: string | null
    environment?: TriggerEnvironment
}): FirstDeploymentRequest | null {
    const serviceId = input.serviceId
    if (typeof serviceId !== 'string' || serviceId.length === 0) return null
    return {
        serviceId,
        environment: input.environment ?? FIRST_DEPLOY_ENVIRONMENT,
    }
}

/**
 * What the operator is told when the service was created but the first
 * deployment did not start. Never claim a deployment that is not running.
 */
export function deployNotStartedCopy(serviceName?: string | null): {
    title: string
    description: string
} {
    const name = serviceName?.trim()
    return {
        title: 'Service created, but the deployment did not start',
        description: `${name && name.length > 0 ? `“${name}” exists` : 'The service exists'} — only the first deployment failed to start. Open the service to retry.`,
    }
}
