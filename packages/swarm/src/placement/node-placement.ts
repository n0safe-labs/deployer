/**
 * NodePlacementService — builds Swarm placement constraints/preferences from
 * the platform's placement policy (docs/swarm-orchestration/04 §5).
 *
 * Shared-node rule: user services schedule on every node whose platform role is
 * not `control`. Managers are workers by default, so they keep scheduling;
 * a control-only node (CLUSTER-022) never runs user workloads. Project opt-ins
 * add their own constraints on top.
 */

import { SWARM_NODE_LABEL_ROLE } from '@deployer/node-state'

/** Every user workload stays off a node labelled `deployer.node.role=control`. */
const NON_CONTROL_CONSTRAINT = `node.labels.${SWARM_NODE_LABEL_ROLE} != control`

export type SwarmPlacementPlan = {
    constraints: string[]
    preferences: { spreadDescriptor: string }[]
}

export type PlacementPolicy =
    'default' | 'dedicated' | 'exclude-ingress' | 'prefer-region'

export type PlacementPolicyInput = {
    policy: PlacementPolicy
    /** Tenant id embedded in the dedicated constraint (`deployer.tenant.<id>`). */
    tenantId?: string
    /** Region label value for `prefer-region` (spread descriptor). */
    regionLabel?: string
}

/**
 * Map a platform placement policy to Swarm placement.
 *
 * - `default`: only the non-control constraint (shared nodes, managers included).
 * - `dedicated`: only nodes labelled `deployer.tenant.<tenantId> == true`.
 * - `exclude-ingress`: never on ingress nodes (`deployer.ingress != true`).
 * - `prefer-region`: spread preference over `node.labels.deployer.region`
 *   (soft — the spread value may be an empty string).
 *
 * The control-only exclusion is a HARD constraint for every policy: a node
 * whose platform role is `control` exists to run the control plane.
 */
export function toSwarmPlacement(
    input: PlacementPolicyInput
): SwarmPlacementPlan {
    const base = [NON_CONTROL_CONSTRAINT]
    switch (input.policy) {
        case 'dedicated': {
            if (!input.tenantId) {
                return { constraints: base, preferences: [] }
            }
            return {
                constraints: [
                    ...base,
                    `node.labels.deployer.tenant.${input.tenantId} == true`,
                ],
                preferences: [],
            }
        }
        case 'exclude-ingress':
            return {
                constraints: [
                    ...base,
                    'node.labels.deployer.ingress != true',
                ],
                preferences: [],
            }
        case 'prefer-region':
            return {
                constraints: base,
                preferences: [
                    { spreadDescriptor: 'node.labels.deployer.region' },
                ],
            }
        case 'default':
        default:
            return { constraints: base, preferences: [] }
    }
}

/**
 * Parse an executor label convention (`deployer.placement=<policy>`) into a
 * typed policy. Unknown/missing → `default`.
 */
export function parsePlacementPolicyLabel(
    value: string | undefined
): PlacementPolicy {
    switch (value) {
        case 'dedicated':
        case 'exclude-ingress':
        case 'prefer-region':
            return value
        default:
            return 'default'
    }
}
