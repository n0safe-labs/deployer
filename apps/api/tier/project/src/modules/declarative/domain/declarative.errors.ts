import { domainError } from '@n0safe-labs/effect-core'

/**
 * The target environment is paused (`environments.isActive = false`): a
 * declarative write that resolves an environment refuses instead of landing
 * state the next deploy would silently skip. The machine-readable `code`
 * mirrors the deploy gate in `environment-link-policy.ts`
 * (`checkEnvironmentDeployable` → `{ code: 'environment_paused', detail }`).
 */
export class EnvironmentPaused extends domainError(
    'EnvironmentPaused',
    'conflict'
)<{
    readonly environmentId: string
    readonly name: string
}>() {
    override publicData() {
        return {
            code: 'environment_paused',
            environmentId: this.environmentId,
            environmentName: this.name,
        }
    }
    override publicMessage() {
        return `Environment '${this.name}' is paused (environment_paused); resume it before writing.`
    }
}

/** The paused block, in the deploy gate's own shape, or null when active. */
export function environmentPausedBlock(environment: {
    readonly name: string
    readonly isActive: boolean
}): { code: 'environment_paused'; detail: string } | null {
    if (environment.isActive) return null
    return {
        code: 'environment_paused',
        detail: `Environment '${environment.name}' is paused`,
    }
}
