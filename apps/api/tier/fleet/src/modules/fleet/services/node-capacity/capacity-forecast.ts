import type {
    FleetNodeCapacityForecast,
    FleetCapacityWorkload,
} from '@deployer/fleet-contracts'

/**
 * Pure static capacity forecast for one fleet node.
 *
 * No Effect, no engine, no database: the caller gathers the node's ceiling,
 * the reserved ledger and the candidate services, and this module only does
 * the arithmetic and the placement-constraint matching. The result is a
 * static forecast (ceiling minus reservations), never a live prediction of
 * what the scheduler will do.
 */

/** The node facts placement constraints are checked against. */
export type CapacityNode = {
    /** The id `node.id` constraints name (the swarm id when the node has one). */
    nodeId: string
    hostname: string
    role: string
    labels: Readonly<Record<string, string>>
}

/** One service that declares CPU/memory reservations and could be placed. */
export type CapacityCandidate = {
    serviceName: string
    constraints: readonly string[]
    cpuMillicores: number
    memoryMb: number
}

export type ParsedCapacityConstraint =
    | {
          kind: 'label'
          key: string
          operator: '==' | '!='
          value: string
      }
    | {
          kind: 'role' | 'hostname' | 'id'
          operator: '==' | '!='
          value: string
      }

/**
 * `node.labels.<key> ==|!= <value>`, `node.role`, `node.hostname` and
 * `node.id` in the same operator form. Anything else is `null`: the forecast
 * only claims eligibility it can actually check.
 */
const CONSTRAINT_PATTERN =
    /^node\.(labels\.([^\s!=]+)|(role|hostname|id))\s*(==|!=)\s*(.+)$/

export function parseConstraint(raw: string): ParsedCapacityConstraint | null {
    const match = CONSTRAINT_PATTERN.exec(raw.trim())
    if (match === null) return null
    const operator = match[4]
    if (operator !== '==' && operator !== '!=') return null
    const rawValue = match[5]
    if (rawValue === undefined) return null
    const value = rawValue.trim().replace(/^["']|["']$/g, '')
    if (value.length === 0) return null
    const labelKey = match[2]
    if (labelKey !== undefined) {
        return { kind: 'label', key: labelKey, operator, value }
    }
    const kind = match[3]
    if (kind === 'role' || kind === 'hostname' || kind === 'id') {
        return { kind, operator, value }
    }
    return null
}

const satisfies = (
    actual: string | undefined,
    operator: '==' | '!=',
    expected: string
): boolean => (operator === '==' ? actual === expected : actual !== expected)

/**
 * Whether a candidate could be placed on this node.
 *
 * `matchedBy` records only the `node.labels.*` constraints this node's
 * labels actually satisfy (label present and constraint holds) — the label
 * value reported is the node's own. Role/hostname/id constraints affect
 * eligibility only. A constraint this module cannot parse makes the
 * candidate ineligible rather than silently ignored.
 */
export function matchesNode(
    candidate: CapacityCandidate,
    node: CapacityNode
): {
    eligible: boolean
    matchedBy: FleetCapacityWorkload['matchedBy']
} {
    const matchedBy: FleetCapacityWorkload['matchedBy'] = []
    for (const raw of candidate.constraints) {
        const constraint = parseConstraint(raw)
        if (constraint === null) return { eligible: false, matchedBy: [] }
        if (constraint.kind === 'label') {
            const actual = node.labels[constraint.key]
            if (!satisfies(actual, constraint.operator, constraint.value)) {
                return { eligible: false, matchedBy: [] }
            }
            if (actual !== undefined) {
                matchedBy.push({
                    constraint: raw.trim(),
                    label: constraint.key,
                    value: actual,
                })
            }
            continue
        }
        const actual =
            constraint.kind === 'role'
                ? node.role
                : constraint.kind === 'hostname'
                  ? node.hostname
                  : node.nodeId
        if (!satisfies(actual, constraint.operator, constraint.value)) {
            return { eligible: false, matchedBy: [] }
        }
    }
    return { eligible: true, matchedBy }
}

/** The inputs of one forecast; `nodeId`/`swarmNodeId` default to the node's ids. */
export type CapacityForecastInput = {
    node: CapacityNode
    nodeId?: string
    swarmNodeId?: string | null
    ceiling: { cpuMillicores: number; memoryMb: number }
    reserved: { cpuMillicores: number; memoryMb: number; services: number }
    candidates: readonly CapacityCandidate[]
    /**
     * Why there is no largest workload, when the caller already knows the
     * engine could not list candidates at all (not a swarm manager, no
     * swarm record). Defaults to the no-reserving-service sentence.
     */
    largestUnknownReason?: string | null
}

const NO_CANDIDATE_REASON =
    'No service that could be placed on this node declares CPU and memory reservations, so the largest footprint is unknown.'

/**
 * `remaining = ceiling - reserved` (signed: negative is over-committed),
 * `largest` the eligible candidate greatest by CPU then memory, and
 * `afterLargest = remaining - largest` with whether it would fit.
 */
export function forecastCapacity(
    input: CapacityForecastInput
): FleetNodeCapacityForecast {
    const remaining = {
        cpuMillicores:
            input.ceiling.cpuMillicores - input.reserved.cpuMillicores,
        memoryMb: input.ceiling.memoryMb - input.reserved.memoryMb,
    }

    let largest: FleetCapacityWorkload | null = null
    for (const candidate of input.candidates) {
        const { eligible, matchedBy } = matchesNode(candidate, input.node)
        if (!eligible) continue
        if (
            largest === null ||
            candidate.cpuMillicores > largest.cpuMillicores ||
            (candidate.cpuMillicores === largest.cpuMillicores &&
                candidate.memoryMb > largest.memoryMb)
        ) {
            largest = {
                serviceName: candidate.serviceName,
                cpuMillicores: candidate.cpuMillicores,
                memoryMb: candidate.memoryMb,
                constraints: [...candidate.constraints],
                matchedBy,
            }
        }
    }

    const afterLargest =
        largest === null
            ? null
            : {
                  cpuMillicores:
                      remaining.cpuMillicores - largest.cpuMillicores,
                  memoryMb: remaining.memoryMb - largest.memoryMb,
                  fits:
                      remaining.cpuMillicores >= largest.cpuMillicores &&
                      remaining.memoryMb >= largest.memoryMb,
              }

    return {
        status: 'ok',
        isStatic: true,
        nodeId: input.nodeId ?? input.node.nodeId,
        swarmNodeId: input.swarmNodeId ?? null,
        ceiling: { ...input.ceiling },
        reserved: { ...input.reserved },
        remaining,
        largest,
        largestUnknownReason:
            largest === null
                ? (input.largestUnknownReason ?? NO_CANDIDATE_REASON)
                : null,
        afterLargest,
        note: `A static forecast, not a live prediction: ${String(input.ceiling.cpuMillicores)} - ${String(input.reserved.cpuMillicores)} = ${String(remaining.cpuMillicores)} millicores and ${String(input.ceiling.memoryMb)} - ${String(input.reserved.memoryMb)} = ${String(remaining.memoryMb)} MB remain after reserved capacity is subtracted from the ceiling.`,
    }
}
