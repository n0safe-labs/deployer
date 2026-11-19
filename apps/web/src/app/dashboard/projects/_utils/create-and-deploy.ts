import { buildTriggerSource } from './trigger-source'

import type {
    DeploymentTriggerInput,
    DeploymentTriggerSource,
} from '@deployer/runtime-contracts/modules/deployment/crud'

/**
 * The deployment trigger accepts these four environment names. The create
 * wizard has no environment step, so the first run goes to `production` — the
 * same default the manual trigger dialog uses.
 */
export const FIRST_DEPLOY_ENVIRONMENT = 'production'

type TriggerEnvironment = NonNullable<DeploymentTriggerInput['environment']>

export interface FirstDeploymentRequest {
    serviceId: string
    environment: TriggerEnvironment
    source: DeploymentTriggerSource
}

/**
 * The payload for the first deployment of a just-created service, or null when
 * the create call returned no id (nothing to deploy against).
 *
 * The trigger source comes from `buildTriggerSource` so the wizard and the
 * deployments page build the same source for the same provider.
 */
export function planFirstDeployment(input: {
    serviceId?: string | null
    providerId?: string | null
    providerConfig?: Record<string, unknown> | null
    environment?: TriggerEnvironment
}): FirstDeploymentRequest | null {
    const serviceId = input.serviceId
    if (typeof serviceId !== 'string' || serviceId.length === 0) return null
    return {
        serviceId,
        environment: input.environment ?? FIRST_DEPLOY_ENVIRONMENT,
        source: buildTriggerSource(input.providerId, input.providerConfig),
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
