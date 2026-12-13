/**
 * The member labels a rolling agent upgrade reads and writes (NET-047).
 *
 * Labels ride the roster entry of the member they describe, so they are gossiped to every agent: the mesh view and the
 * rollout plan of every node see the same facts without a coordinator. They are advisory — a member that lies only makes
 * its own entry wrong — and each one is written by that member's own API through its node door.
 */

/** The build the member's agent runs, as its deployment named it (`NODE_AGENT_VERSION`). */
export const AGENT_VERSION_LABEL = 'deployer.agent-version'

/** Set while a member's agent is drained for replacement: peers stop choosing it as a relay until it clears. */
export const AGENT_DRAIN_LABEL = 'deployer.agent-drain'

/**
 * The image whose upgrade failed on this member. Rollout halts while it names the desired image, so one bad build cannot
 * walk through the whole mesh; setting a different `agent.image` starts a new rollout and ignores the old mark.
 */
export const AGENT_UPGRADE_FAILED_LABEL = 'deployer.agent-upgrade-failed'

/** Whether a member's labels say its agent is draining (being replaced). */
export function isAgentDraining(
    labels: Readonly<Record<string, string>>
): boolean {
    return labels[AGENT_DRAIN_LABEL] === 'true'
}

/** The build a member reports on its labels, or empty when it predates version reporting. */
export function agentVersionOf(
    labels: Readonly<Record<string, string>>
): string {
    return labels[AGENT_VERSION_LABEL] ?? ''
}
