import type { SetupPhase } from '../setup-phase/setup-phase.types'

/**
 * Phases in which an installation is RUNNING: choices are saved, the cluster is
 * being founded or joined, the API is provisioning, or the ingress is being
 * handed over.
 *
 * Two operators (or two tabs) can both hold the installer's claim link. A second
 * trigger during any of these phases would overwrite the choices the first run is
 * built from (`node_config` is an upsert) and start the cluster pipeline a second
 * time, so it is refused instead.
 *
 * Not in the set, on purpose:
 *  - `awaiting` / `collecting`: nothing has started, a trigger is how it starts.
 *  - `failed`: a run that stopped; the operator retrying is the way out.
 *  - `ready`: converged. A trigger then is a no-op (the gate is already open) or is
 *    refused because the node is configured.
 */
const IN_FLIGHT: ReadonlySet<SetupPhase> = new Set<SetupPhase>([
    'clustering',
    'launching',
    'provisioning',
    'handover',
])

export function isRunInFlight(phase: SetupPhase): boolean {
    return IN_FLIGHT.has(phase)
}

/** The message a refused second trigger carries; the wizard recognises it. */
export const SETUP_ALREADY_RUNNING = 'Setup is already running on this node'
