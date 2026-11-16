import { EDGE, INFRASTRUCTURE, SERVICES, type Resource } from './resources'

import type { Phase } from './phase'

/** Release order; a phase releases everything at or before its rank. */
export const PHASE_RANK: Record<Phase, number> = {
    inactive: 0,
    collecting: 1,
    clustering: 2,
    launching: 3,
    ready: 4,
    running: 5,
    recovering: 6,
    failed: 7,
}

const RANK_OF: Record<string, number> = {
    setup: 1,
    ...Object.fromEntries(INFRASTRUCTURE.map((name) => [name, 3])),
    ...Object.fromEntries(SERVICES.map((name) => [name, 4])),
    ...Object.fromEntries(EDGE.map((name) => [name, 5])),
}

export interface GateDecision {
    readonly allowed: boolean
    readonly phase: Phase
    readonly reason?: string
}

/**
 * May `resource` become ready in `phase`?
 *
 * The gate is the one place startup order exists. `compose` asks it before a
 * container is allowed to serve, and the swarm actuator asks it before scheduling
 * the next resource — the same answer for both.
 *
 * `setup` is the exception with a lower bound as well: it is released while the
 * node is unconfigured and withdrawn once the platform is `running`, so a stale
 * setup container cannot re-enter the wizard on a live platform.
 */
export function gateFor(phase: Phase, resource: string): GateDecision {
    if (phase === 'inactive') {
        return { allowed: false, phase, reason: 'The node is not configured' }
    }
    if (phase === 'failed') {
        return {
            allowed: false,
            phase,
            reason: 'Convergence failed; retry or recover',
        }
    }
    if (phase === 'recovering') {
        return { allowed: false, phase, reason: 'Recovery in progress' }
    }

    const required = RANK_OF[resource]
    if (required === undefined) {
        return {
            allowed: false,
            phase,
            reason: `Unknown resource '${resource}'`,
        }
    }

    const current = PHASE_RANK[phase]
    if (current < required) {
        return {
            allowed: false,
            phase,
            reason: `'${resource}' starts in a later phase`,
        }
    }

    if (resource === 'setup' && phase === 'running') {
        return {
            allowed: false,
            phase,
            reason: 'The platform is already configured',
        }
    }

    return { allowed: true, phase }
}

/** The resources released by entering `phase`. */
export function releasedIn(phase: Phase): readonly Resource[] {
    return (Object.keys(RANK_OF) as Resource[]).filter(
        (resource) => RANK_OF[resource] === PHASE_RANK[phase]
    )
}
