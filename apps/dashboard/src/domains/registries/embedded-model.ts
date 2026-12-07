import type { bffContract } from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

import type { ContractRouterClient } from '@orpc/contract'

/**
 * The embedded registry's screen vocabulary. The shapes are the runtime's own (`registries.ts`
 * forwards them unchanged), so this module only derives their types and maps phases to words.
 * The password has no field here because the API never returns it.
 */

type RegistriesClient = ContractRouterClient<typeof bffContract.registries>

export type EmbeddedRegistryStatus = Awaited<
    ReturnType<RegistriesClient['embeddedStatus']>
>
export type EmbeddedRegistryConnection = Awaited<
    ReturnType<RegistriesClient['embeddedTest']>
>
export type EmbeddedRegistryRotation = Awaited<
    ReturnType<RegistriesClient['embeddedRotate']>
>

export const EMBEDDED_REGISTRY_PHASE: Record<
    EmbeddedRegistryStatus['phase'],
    { tone: Tone; word: string }
> = {
    unsupported: { tone: 'idle', word: 'Unsupported' },
    disabled: { tone: 'idle', word: 'Disabled' },
    enabled: { tone: 'motion', word: 'Starting' },
    running: { tone: 'live', word: 'Running' },
    degraded: { tone: 'fault', word: 'Degraded' },
}

export function embeddedDaemonTrustMark(trusted: boolean | null): {
    tone: Tone
    word: string
} {
    if (trusted === true) return { tone: 'live', word: 'Trusted' }
    if (trusted === false) return { tone: 'fault', word: 'Not trusted' }
    return { tone: 'idle', word: 'Not reported' }
}

export function embeddedConnectionMark(reachable: boolean): {
    tone: Tone
    word: string
} {
    return reachable
        ? { tone: 'live', word: 'Reachable' }
        : { tone: 'fault', word: 'Unreachable' }
}
