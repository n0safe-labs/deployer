import type { FleetNode } from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The region model the Fleet screens read. It mirrors the server planner's
 * vocabulary (`planRegionPlacement` / `planCrossRegionFailover`) so a warning
 * shown here and a refusal returned by the deploy path read the same, and it
 * keeps `unassigned` as an explicit group instead of hiding nodes with no
 * region label.
 */

export const REGION_LABEL = 'deployer.region'
export const UNASSIGNED_REGION = 'unassigned'

const MULTI_REGION_WITHOUT_FAILOVER =
    'Multi-region placement needs allowCrossRegionFailover, or pin one region.'

export interface RegionCoverageGroup {
    readonly region: string
    readonly unassigned: boolean
    readonly total: number
    readonly healthy: number
    readonly schedulable: number
}

export interface RegionReadinessInput {
    readonly regions: readonly string[]
    readonly allowCrossRegionFailover?: boolean
    readonly replicas?: number
    readonly availableRegions?: readonly string[]
}

export interface RegionReadiness {
    readonly ok: boolean
    readonly refusals: readonly string[]
    readonly warnings: readonly string[]
}

export type RegionFailoverCode =
    | 'policy-disabled'
    | 'no-second-region'
    | 'no-healthy-target'
    | 'unknown-source'

export type RegionFailoverTargets =
    | {
          readonly allowed: true
          readonly fromRegion: string
          readonly targets: readonly string[]
      }
    | {
          readonly allowed: false
          readonly code: RegionFailoverCode
          readonly reason: string
      }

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

/** The region a node is labelled with, or the explicit `unassigned` group. */
export function regionLabel(node: FleetNode): string {
    const region = (node.labels[REGION_LABEL] ?? '').trim()
    return region === '' ? UNASSIGNED_REGION : region
}

/** A named region is healthy coverage; `unassigned` is a gap, not a failure. */
export function regionTone(region: string): Tone {
    return region === UNASSIGNED_REGION ? 'idle' : 'live'
}

/**
 * Group the fleet by region label, with healthy/schedulable counts. `unassigned`
 * is listed like any region (and sorted last) when at least one node has no label.
 */
export function regionCoverage(
    nodes: readonly FleetNode[]
): readonly RegionCoverageGroup[] {
    const groups = new Map<
        string,
        { total: number; healthy: number; schedulable: number }
    >()

    for (const node of nodes) {
        const region = regionLabel(node)
        const group = groups.get(region) ?? {
            total: 0,
            healthy: 0,
            schedulable: 0,
        }
        group.total += 1
        if (node.presence === 'online' || node.presence === 'this-node') {
            group.healthy += 1
        }
        if (node.scheduling === 'schedulable') {
            group.schedulable += 1
        }
        groups.set(region, group)
    }

    return [...groups.entries()]
        .map(([region, counts]): RegionCoverageGroup => ({
            region,
            unassigned: region === UNASSIGNED_REGION,
            ...counts,
        }))
        .sort((a, b) => {
            if (a.unassigned !== b.unassigned) return a.unassigned ? 1 : -1
            return a.region.localeCompare(b.region)
        })
}

/** The client-side mirror of the server's region placement refusals and warnings. */
export function regionReadiness(input: RegionReadinessInput): RegionReadiness {
    const regions = normalizeRegions(input.regions)
    const available =
        input.availableRegions === undefined
            ? undefined
            : normalizeRegions(input.availableRegions)

    if (regions.length === 0) {
        return { ok: true, refusals: [], warnings: [] }
    }

    if (regions.length === 1) {
        const region = regions[0]
        if (
            region !== undefined &&
            available !== undefined &&
            !available.includes(region)
        ) {
            return {
                ok: false,
                refusals: [unavailableRefusal([region], available)],
                warnings: [],
            }
        }
        return { ok: true, refusals: [], warnings: [] }
    }

    if (input.allowCrossRegionFailover !== true) {
        return {
            ok: false,
            refusals: [MULTI_REGION_WITHOUT_FAILOVER],
            warnings: [],
        }
    }

    const missing =
        available === undefined
            ? []
            : regions.filter((region) => !available.includes(region))
    if (missing.length > 0) {
        return {
            ok: false,
            refusals: [unavailableRefusal(missing, available)],
            warnings: [],
        }
    }

    const warnings: string[] = []
    if (input.replicas !== undefined && input.replicas < regions.length) {
        warnings.push(
            replicaLowerThanRegionsWarning(input.replicas, regions.length)
        )
    }
    return { ok: true, refusals: [], warnings }
}

/**
 * Which configured regions a workload may move to. The list is ordered by the
 * environment's region order and never contains an unhealthy or unknown region.
 */
export function failoverTargets(input: {
    readonly regions: readonly string[]
    readonly healthyRegions: readonly string[]
    readonly fromRegion: string
    readonly allowCrossRegionFailover?: boolean
}): RegionFailoverTargets {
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
    const targets = candidates.filter((region) => healthy.has(region))
    if (targets.length === 0) {
        return {
            allowed: false,
            code: 'no-healthy-target',
            reason: `No other placement region is healthy (candidates: ${quoteRegions(candidates)}; healthy: ${healthy.size === 0 ? 'none' : quoteRegions([...healthy])}).`,
        }
    }

    return { allowed: true, fromRegion, targets }
}
