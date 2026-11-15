/**
 * Paused/inactive environments (WEB-127).
 *
 * `project_environments.isActive === false` is the pause flag; a missing row or
 * `undefined` means "no pause information", which does not block (the API is the
 * barrier). The service×environment link's `isEnabled` is membership, not pause,
 * so it never disables a deploy here.
 */
export interface EnvironmentDeployability {
    isActive?: boolean | null
}

export const PAUSED_ENVIRONMENT = {
    badge: 'paused',
    reason: 'Deployments are paused for this environment. Resume it to deploy here.',
    settingsLabel: 'Open environment settings',
} as const

export function isEnvironmentPaused(
    env: EnvironmentDeployability | null | undefined
): boolean {
    return env?.isActive === false
}

/** Only an explicitly paused environment blocks a deploy. */
export function canDeployToEnvironment(
    env: EnvironmentDeployability | null | undefined
): boolean {
    return !isEnvironmentPaused(env)
}
