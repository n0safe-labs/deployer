/**
 * NodePlacementService — builds Swarm placement constraints/preferences from
 * the platform's placement policy (docs/swarm-orchestration/04 §5).
 *
 * Shared-node rule: user services schedule on every node whose platform role is
 * not `control`. Managers are workers by default, so they keep scheduling;
 * a control-only node (CLUSTER-022) never runs user workloads. Project opt-ins
 * add their own constraints on top.
 *
 * Region placement is a HARD pin for one region and a HARD "must carry a
 * region" constraint plus a spread preference for a multi-region deployment.
 * A multi-region plan is only legal when the environment opted into failover;
 * otherwise the scheduler would place copies in regions nobody asked for.
 */

import {
    SWARM_NODE_LABEL_REGION,
    SWARM_NODE_LABEL_ROLE,
} from '@deployer/node-state'

/** Every user workload stays off a node labelled `deployer.node.role=control`. */
const NON_CONTROL_CONSTRAINT = `node.labels.${SWARM_NODE_LABEL_ROLE} != control`

const REGION_SPREAD = `node.labels.${SWARM_NODE_LABEL_REGION}`
const REGION_EQUALS = (region: string): string =>
    `${REGION_SPREAD} == ${region}`
/** A node with no region cannot receive a multi-region copy. */
const REGION_PRESENT = `${REGION_SPREAD} != ''`

const MULTI_REGION_WITHOUT_FAILOVER =
    'Multi-region placement needs allowCrossRegionFailover, or pin one region.'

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
    /**
     * Regions the workload may run in. Absent/empty keeps the old plan exactly:
     * no region constraint and no region spread preference.
     */
    regions?: readonly string[]
    /** Whether copies may run in more than one region. Required for `regions.length > 1`. */
    allowCrossRegionFailover?: boolean
    /** Regions the fleet currently reports; a requested region outside it is refused. */
    availableRegions?: readonly string[]
    /** Desired replica count, used only to warn when it cannot cover every region. */
    replicas?: number
}

/** A region plan always carries its warnings; a refusal is present only when refused. */
export type RegionPlacementPlan = SwarmPlacementPlan & {
    /** A sentence the deploy fails with. Never silently ignored. */
    refusal?: string
    warnings: string[]
}

export type CrossRegionFailoverCode =
    | 'policy-disabled'
    | 'no-second-region'
    | 'no-healthy-target'
    | 'unknown-source'

export type CrossRegionFailoverInput = {
    readonly allowCrossRegionFailover: boolean | undefined
    readonly fromRegion: string
    readonly regions: readonly string[]
    readonly healthyRegions: readonly string[]
}

export type CrossRegionFailoverDecision =
    | {
          readonly allowed: true
          readonly fromRegion: string
          readonly toRegion: string
      }
    | {
          readonly allowed: false
          readonly code: CrossRegionFailoverCode
          readonly reason: string
      }

/** Trim, drop blanks and de-duplicate while keeping the caller's order. */
function normalizeRegions(regions: readonly string[] | undefined): string[] {
    if (regions === undefined) return []
    return [
        ...new Set(
            regions
                .map((region) => region.trim())
                .filter((region) => region !== '')
        ),
    ]
}

function quoteRegions(regions: readonly string[]): string {
    return regions.map((region) => `'${region}'`).join(', ')
}

function unavailableRefusal(
    missing: readonly string[],
    available: readonly string[] | undefined
): string {
    const subject = missing.length === 1 ? 'Region' : 'Regions'
    const verb = missing.length === 1 ? 'is' : 'are'
    const reported =
        available === undefined || available.length === 0
            ? 'no regions are reported available'
            : `available: ${quoteRegions(available)}`
    return `${subject} ${quoteRegions(missing)} ${verb} not available (${reported}).`
}

function replicaLowerThanRegionsWarning(
    replicas: number,
    regionCount: number
): string {
    return `Replica count (${String(replicas)}) is lower than the number of placement regions (${String(regionCount)}); a second copy cannot be placed in every region.`
}

function dedupePreferences(
    preferences: readonly { spreadDescriptor: string }[]
): { spreadDescriptor: string }[] {
    const seen = new Set<string>()
    return preferences.filter((preference) => {
        if (seen.has(preference.spreadDescriptor)) return false
        seen.add(preference.spreadDescriptor)
        return true
    })
}

/** The policy plan without any region input. `toSwarmPlacement` uses this for the old shape. */
function basePlacement(input: PlacementPolicyInput): SwarmPlacementPlan {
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
                constraints: [...base, 'node.labels.deployer.ingress != true'],
                preferences: [],
            }
        case 'prefer-region':
            return {
                constraints: base,
                preferences: [{ spreadDescriptor: REGION_SPREAD }],
            }
        case 'default':
        default:
            return { constraints: base, preferences: [] }
    }
}

/**
 * Plan region placement on top of the platform policy.
 *
 * - no regions: the policy plan, unchanged (the legacy shape).
 * - one region: a hard `deployer.region == <region>` constraint.
 * - multiple regions with failover: a hard "has a region" constraint plus a
 *   spread preference over the region label.
 * - multiple regions without failover: refused; an unpinned deploy would put
 *   copies wherever the scheduler felt like it.
 *
 * A region missing from `availableRegions` is refused, never assumed to exist.
 * Too few replicas is only a warning: the workload still deploys, it just
 * cannot have a copy in every region.
 */
export function planRegionPlacement(
    input: PlacementPolicyInput
): RegionPlacementPlan {
    const base = basePlacement(input)
    const regions = normalizeRegions(input.regions)
    const available =
        input.availableRegions === undefined
            ? undefined
            : normalizeRegions(input.availableRegions)

    if (regions.length === 0) {
        return { ...base, warnings: [] }
    }

    if (regions.length === 1) {
        const region = regions[0]
        if (region === undefined) return { ...base, warnings: [] }
        const constraints = [...base.constraints, REGION_EQUALS(region)]
        if (available !== undefined && !available.includes(region)) {
            return {
                constraints,
                preferences: base.preferences,
                refusal: unavailableRefusal([region], available),
                warnings: [],
            }
        }
        return { constraints, preferences: base.preferences, warnings: [] }
    }

    if (input.allowCrossRegionFailover !== true) {
        return {
            constraints: base.constraints,
            preferences: base.preferences,
            refusal: MULTI_REGION_WITHOUT_FAILOVER,
            warnings: [],
        }
    }

    const constraints = [...base.constraints, REGION_PRESENT]
    const preferences = dedupePreferences([
        ...base.preferences,
        { spreadDescriptor: REGION_SPREAD },
    ])
    const missing =
        available === undefined
            ? []
            : regions.filter((region) => !available.includes(region))
    if (missing.length > 0) {
        return {
            constraints,
            preferences,
            refusal: unavailableRefusal(missing, available),
            warnings: [],
        }
    }

    const warnings: string[] = []
    if (input.replicas !== undefined && input.replicas < regions.length) {
        warnings.push(
            replicaLowerThanRegionsWarning(input.replicas, regions.length)
        )
    }
    return { constraints, preferences, warnings }
}

/**
 * Pick the region a failed workload may move to. The plan is only a proposal:
 * nothing here moves a workload, and a target is never invented.
 *
 * - failover disabled: refused.
 * - source not one of the placement regions: refused.
 * - no second configured region, or none healthy: refused with the distinct
 *   code, so an operator can tell "not configured" from "configured but down".
 */
export function planCrossRegionFailover(
    input: CrossRegionFailoverInput
): CrossRegionFailoverDecision {
    if (input.allowCrossRegionFailover !== true) {
        return {
            allowed: false,
            code: 'policy-disabled',
            reason: 'Cross-region failover is disabled for this environment.',
        }
    }

    const regions = normalizeRegions(input.regions)
    const fromRegion = input.fromRegion.trim()
    if (fromRegion === '' || !regions.includes(fromRegion)) {
        return {
            allowed: false,
            code: 'unknown-source',
            reason: `The source region '${input.fromRegion}' is not one of the placement regions.`,
        }
    }

    const candidates = regions.filter((region) => region !== fromRegion)
    if (candidates.length === 0) {
        return {
            allowed: false,
            code: 'no-second-region',
            reason: `No second region is configured; '${fromRegion}' is the only placement region.`,
        }
    }

    const healthy = new Set(normalizeRegions(input.healthyRegions))
    const target = candidates.find((region) => healthy.has(region))
    if (target === undefined) {
        return {
            allowed: false,
            code: 'no-healthy-target',
            reason: `No other placement region is healthy (candidates: ${quoteRegions(candidates)}; healthy: ${healthy.size === 0 ? 'none' : quoteRegions([...healthy])}).`,
        }
    }

    return { allowed: true, fromRegion, toRegion: target }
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
 *
 * When `regions` is non-empty the plan is delegated to `planRegionPlacement`
 * and a refusal is attached ONLY when the plan is refused; the legacy shape
 * stays byte-for-byte the same when no region is requested.
 */
export function toSwarmPlacement(
    input: PlacementPolicyInput
): SwarmPlacementPlan & { refusal?: string } {
    if (normalizeRegions(input.regions).length > 0) {
        const plan = planRegionPlacement(input)
        return plan.refusal === undefined
            ? { constraints: plan.constraints, preferences: plan.preferences }
            : {
                  constraints: plan.constraints,
                  preferences: plan.preferences,
                  refusal: plan.refusal,
              }
    }
    return basePlacement(input)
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
