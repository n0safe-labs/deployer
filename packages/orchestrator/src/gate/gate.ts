import { EDGE, INFRASTRUCTURE, SERVICES, type Resource } from '../resources'

import type { Phase } from '../phase/phase'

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
    // ── THE BFF IS RELEASED WITH THE SERVICES, NOT AFTER THEM ────────────────
    // It is the app that provisions the schema: `/setup/trigger` runs the global
    // migrations, and every service's preflight fails until they exist. Releasing
    // it last made a wiped database a deadlock — services wait for migrations,
    // migrations wait for the BFF, the BFF waits for the services. Its own
    // preflight still answers 503 until the schema lands, so nothing serves early.
    bff: 4,
}

/**
 * Why a resource was refused.
 *
 * Machine-readable so a caller can act on the difference: `already-configured`
 * means "exit cleanly", every other code means "keep waiting or fail loudly".
 */
export type GateDenialCode =
    | 'unconfigured'
    | 'failed'
    | 'recovering'
    | 'unknown-resource'
    | 'not-yet'
    | 'already-configured'

export interface GateDecision {
    readonly allowed: boolean
    readonly phase: Phase
    /** Present exactly when `allowed` is false. */
    readonly code?: GateDenialCode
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
        return {
            allowed: false,
            phase,
            code: 'unconfigured',
            reason: 'The node is not configured',
        }
    }
    if (phase === 'failed') {
        return {
            allowed: false,
            phase,
            code: 'failed',
            reason: 'Convergence failed; retry or recover',
        }
    }
    if (phase === 'recovering') {
        return {
            allowed: false,
            phase,
            code: 'recovering',
            reason: 'Recovery in progress',
        }
    }

    const required = RANK_OF[resource]
    if (required === undefined) {
        return {
            allowed: false,
            phase,
            code: 'unknown-resource',
            reason: `Unknown resource '${resource}'`,
        }
    }

    const current = PHASE_RANK[phase]
    if (current < required) {
        return {
            allowed: false,
            phase,
            code: 'not-yet',
            reason: `'${resource}' starts in a later phase`,
        }
    }

    // Withdrawn from `ready` on, not just `running`: a node that booted at
    // `ready` is already configured, so a setup container restarting in the
    // compose stack must be told to stop rather than serve a wizard again.
    if (resource === 'setup' && current >= PHASE_RANK.ready) {
        return {
            allowed: false,
            phase,
            code: 'already-configured',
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
