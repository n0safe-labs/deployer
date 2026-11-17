/**
 * ENVIRONMENT RULES + LINK ENFORCEMENT (PROJ-024 / PROJ-060).
 *
 * A deployment is only valid when the target environment is active, the service
 * is actually linked to it, the link is enabled, and — for an automatic trigger
 * — the environment's `autoDeployEnabled` rule allows it. Each refusal names
 * the exact blocker instead of resolving against an environment the service is
 * not part of. Manual deploys are NOT blocked by `autoDeployEnabled`; that rule
 * only gates triggers.
 */

export type EnvironmentLinkPolicyInput = {
    environment: { name: string; isActive: boolean }
    link: { isEnabled: boolean } | null | undefined
    /** `auto` = a push/schedule trigger, `manual` = an operator pressing Deploy. */
    mode: 'manual' | 'auto'
    /** The environment's rule (`environment.rules.autoDeployEnabled`). */
    autoDeployEnabled: boolean
    serviceName: string
}

export type EnvironmentLinkBlock =
    | { code: 'environment_paused'; detail: string }
    | { code: 'service_not_linked'; detail: string }
    | { code: 'link_disabled'; detail: string }
    | { code: 'auto_deploy_disabled'; detail: string }

/** The FIRST reason this deploy may not run, or null when it may. */
export function checkEnvironmentDeployable(
    input: EnvironmentLinkPolicyInput
): EnvironmentLinkBlock | null {
    if (!input.environment.isActive) {
        return {
            code: 'environment_paused',
            detail: `Environment '${input.environment.name}' is paused`,
        }
    }
    if (!input.link) {
        return {
            code: 'service_not_linked',
            detail: `Service '${input.serviceName}' is not linked to environment '${input.environment.name}'`,
        }
    }
    if (!input.link.isEnabled) {
        return {
            code: 'link_disabled',
            detail: `Service '${input.serviceName}' is disabled in environment '${input.environment.name}'`,
        }
    }
    if (input.mode === 'auto' && !input.autoDeployEnabled) {
        return {
            code: 'auto_deploy_disabled',
            detail: `Automatic deploys are disabled in environment '${input.environment.name}'`,
        }
    }
    return null
}
