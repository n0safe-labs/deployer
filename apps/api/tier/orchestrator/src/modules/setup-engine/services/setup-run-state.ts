import type { SetupRunRow } from '@deployer/schema/local'
import type { SetupRunStatus } from '@deployer/setup-contracts'
import type { SetupRunPhase } from '@deployer/setup-contracts'

import type { SetupPhaseSnapshot } from '@/modules/setup-health/setup-phase/setup-phase.types'

export interface SetupRunProjection {
    readonly status: SetupRunStatus
    readonly phase: SetupRunPhase | null
}

/** The phase a failed setup was in, as the wire vocabulary names it. */
export function failedPhaseOf(
    snapshot: SetupPhaseSnapshot
): SetupRunPhase | null {
    switch (snapshot.failedPhase) {
        case 'clustering':
            return 'clustering'
        case 'launching':
            return 'installing'
        case 'provisioning':
            return snapshot.apiUp ? 'booting' : 'installing'
        case 'handover':
            return 'handover'
        case 'ready':
            return 'verifying'
        default:
            return null
    }
}

/** The current phase as the wire vocabulary names it, or null outside apply. */
export function phaseOf(snapshot: SetupPhaseSnapshot): SetupRunPhase | null {
    switch (snapshot.phase) {
        case 'clustering':
            return 'clustering'
        case 'launching':
            return 'installing'
        case 'provisioning':
            return snapshot.apiUp ? 'booting' : 'installing'
        case 'handover':
            return 'handover'
        case 'ready':
            return 'withdrawn'
        case 'failed':
            return failedPhaseOf(snapshot)
        default:
            return null
    }
}

/**
 * Project the live phase + journal row onto the canonical status/phase pair.
 *
 * The journal owns terminal facts; the phase service owns the live projection.
 * Where they disagree mid-run, the live phase wins, because it is the process
 * still doing the work. A terminal run (`succeeded`/`cancelled`) is never
 * re-opened by a default phase on a fresh boot.
 */
export function projectRunState(
    snapshot: SetupPhaseSnapshot,
    row: SetupRunRow | null
): SetupRunProjection {
    if (row?.status === 'cancelled') {
        return { status: 'cancelled', phase: null }
    }
    if (row?.status === 'succeeded') {
        return { status: 'succeeded', phase: 'withdrawn' }
    }

    if (snapshot.phase === 'failed') {
        return {
            status: 'failed',
            phase: row?.failedPhase ?? failedPhaseOf(snapshot),
        }
    }

    switch (snapshot.phase) {
        case 'clustering':
        case 'launching':
        case 'provisioning':
        case 'handover':
            return {
                status: 'applying',
                phase: phaseOf(snapshot),
            }
        case 'ready':
            return { status: 'succeeded', phase: 'withdrawn' }
        default:
            return {
                status:
                    row?.status === 'failed'
                        ? 'failed'
                        : (row?.status ?? 'idle'),
                phase: row?.status === 'failed' ? row.failedPhase : null,
            }
    }
}
