/**
 * The orchestrator's phases.
 *
 * The orchestrator owns this state; setup and the BFF only read it. Each phase
 * names the set of resources allowed to become ready at that point, so startup
 * order is data, not a sequence of timers in each app.
 */
export const PHASES = [
    /** Nothing is running; the node has never been configured. */
    'inactive',
    /** First-run wizard may start; the tier must wait. */
    'collecting',
    /** The wizard is founding or joining the cluster. */
    'clustering',
    /** Platform infrastructure is starting (postgres, redis, traefik). */
    'launching',
    /** The stateless services are starting. */
    'ready',
    /** The BFF may start; it is last. */
    'running',
    /** A failure is being reconciled. */
    'recovering',
    /** Converging stopped with a reason until an operator acts. */
    'failed',
] as const

export type Phase = (typeof PHASES)[number]

/** How the containers on this node are created. */
export type RuntimeMode = 'compose' | 'swarm'

/** What `node_config.setupState` says, projected into the boot decision. */
export type PersistedSetupState =
    'not_started' | 'setup_in_progress' | 'setup_done'

export interface BootDecision {
    /** `setup` releases the wizard; `tier` releases the platform. */
    readonly action: 'setup' | 'tier'
    /** The phase the orchestrator enters for that action. */
    readonly phase: Phase
    /** Resources released immediately by this decision. */
    readonly release: readonly string[]
}

/**
 * Decide what a boot means.
 *
 * The decision is made from persisted state, never from which container happens
 * to be running: a restart of a configured node must not show the wizard, and a
 * first boot must not start the BFF.
 *
 * The mode only decides whether the infrastructure still has to be started:
 * compose brought it up with the node, swarm has not.
 */
export function decideBoot(
    setupState: PersistedSetupState,
    mode: RuntimeMode
): BootDecision {
    if (setupState === 'setup_done') {
        const release = ['postgres', 'redis', 'traefik']
        return {
            action: 'tier',
            phase: mode === 'compose' ? 'ready' : 'launching',
            release,
        }
    }
    return { action: 'setup', phase: 'collecting', release: ['setup'] }
}
