import type { SettingManagedWeb } from '@deployer/bff-contracts'

export interface WebStatus {
    tone: 'live' | 'motion' | 'fault' | 'idle'
    word: string
}

/**
 * One state for the managed web app, from the three facts fleet reports.
 *
 * Order matters: a lifecycle owned by the compose stack is not ours to judge, an app that is off
 * is not unhealthy, and health `null` means the supervisor is not registered, so it is said to be
 * unknown rather than assumed fine.
 */
export function webStatus(state: SettingManagedWeb): WebStatus {
    if (state.external)
        return { tone: 'idle', word: 'Managed outside this platform' }
    if (!state.enabled) return { tone: 'idle', word: 'Off' }
    if (state.supervisorState === 'converging') {
        return { tone: 'motion', word: 'Converging' }
    }
    if (state.healthy === false || state.supervisorState === 'degraded') {
        return { tone: 'fault', word: 'Unhealthy' }
    }
    if (state.healthy === null)
        return { tone: 'idle', word: 'Running, health unknown' }
    return { tone: 'live', word: 'Running' }
}

/** Every address the web app answers on, with what each one is. */
export function reachPoints(
    state: SettingManagedWeb
): readonly { kind: string; address: string }[] {
    return [
        { kind: 'Platform address', address: state.webHostname },
        ...(state.customOrigin === null
            ? []
            : [{ kind: 'Custom origin', address: state.customOrigin }]),
        ...(state.tunnel === null
            ? []
            : [{ kind: 'Tunnel', address: state.tunnel.hostname }]),
    ]
}
