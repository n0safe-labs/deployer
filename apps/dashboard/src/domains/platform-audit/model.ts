import type { DsarRequest } from '@deployer/bff-contracts'

/**
 * The DSAR status as the design system's tone.
 *
 * `refused` is idle, not fault: a legal-basis refusal is a decided outcome, and a red
 * mark would push an operator to "fix" a correct decision. `failed` is the fault.
 */
export function dsarStatusTone(
    status: DsarRequest['status']
): 'live' | 'fault' | 'idle' {
    return status === 'completed'
        ? 'live'
        : status === 'refused'
          ? 'idle'
          : 'fault'
}
