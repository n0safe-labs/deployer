import type {
    BillingMetric,
    BillingShowbackLine,
} from '@deployer/bff-contracts/modules/billing'
import type { MeteringBucket } from '@deployer/runtime-contracts'

import { floorMinor } from './money'

/**
 * Usage rating: turn runtime metering buckets into priced lines.
 *
 * ── WHY THIS IS PURE ────────────────────────────────────────────────────────
 * A rating decision is the part of FinOps that must be reproducible and easy to
 * reason about: given the same buckets, the same rates and the same attribution,
 * the same cents must come out. The service layer owns the reads and the
 * persistence; nothing in this file performs I/O or reads the clock.
 *
 * ── WHY NULL IS EVERYWHERE ──────────────────────────────────────────────────
 * `null` is "this dimension could not be valued", never "it was free". A
 * missing rate, a missing sheet, a zero-sample bucket and a quantity that would
 * need more precision than a cent can express all produce `null` with a named
 * reason. A fabricated zero would tell a finance screen a cost is settled when
 * nobody priced it.
 *
 * ── WHY STORAGE IS NOT RATED ────────────────────────────────────────────────
 * Runtime metering stores a latest `storageBytesMax` per bucket, not
 * byte-seconds. Simplifying that maximum into a period volume would invent the
 * number, so storage stays unvalued with the explicit
 * `storage:not_integrated` reason until metering records the integral.
 */

export type RatingGroupBy = 'project' | 'cost_centre' | 'environment'

/** One price-sheet rate, with its optional row id for invoice attribution. */
export type RatingRate = {
    readonly id?: string | null
    readonly metric: BillingMetric
    readonly unit: string
    readonly unitSize: number
    readonly priceMinor: number
}

/** A project this caller may see; buckets outside the set are filtered by the caller. */
export type RatingProject = {
    readonly id: string
    readonly name: string
}

/** One cost-centre assignment: `'*'` covers every environment of the project. */
export type RatingAssignment = {
    readonly costCentreId: string
    readonly projectId: string
    readonly environment: string
}

export type RatingCostCentre = {
    readonly id: string
    readonly code: string
    readonly name: string
    readonly assignments: readonly RatingAssignment[]
}

export type RatingInput = {
    readonly buckets: readonly MeteringBucket[]
    readonly rates: readonly RatingRate[]
    /** False when no active sheet applies; every cost is then null with `price_sheet`. */
    readonly hasPriceSheet: boolean
    readonly projects: readonly RatingProject[]
    readonly costCentres: readonly RatingCostCentre[]
    readonly groupBy: RatingGroupBy
}

export type RatingTotals = {
    readonly cpuCostMinor: number | null
    readonly memoryCostMinor: number | null
    readonly egressCostMinor: number | null
    readonly storageCostMinor: number | null
    readonly totalCostMinor: number | null
}

export type RatingResult = {
    readonly lines: BillingShowbackLine[]
    readonly totals: RatingTotals
    /** Named reasons a figure is null, deduplicated and sorted. */
    readonly reasons: string[]
    /**
     * True when every usage dimension this surface owns was valued. Storage is
     * deliberately out of scope, so `storage:not_integrated` does not make a
     * usage report incomplete.
     */
    readonly complete: boolean
}

type Cost = { readonly amount: number | null; readonly reason: string | null }

type Group = {
    key: string
    label: string
    projectId: string | null
    projectName: string | null
    environment: string | null
    costCentreId: string | null
    costCentreCode: string | null
    cpuCoreSeconds: number
    memoryByteSeconds: number
    egressBytes: number
    sampleCount: number
}

/** The result of dividing a measured quantity by a rate's unit size. */
function ratedAmount(
    metric: BillingMetric,
    quantity: number,
    rate: RatingRate
): Cost {
    if (!Number.isFinite(quantity) || quantity < 0) {
        return { amount: null, reason: 'precision' }
    }
    if (!Number.isSafeInteger(rate.unitSize) || rate.unitSize <= 0) {
        return { amount: null, reason: 'precision' }
    }
    if (!Number.isSafeInteger(rate.priceMinor) || rate.priceMinor < 0) {
        return { amount: null, reason: 'precision' }
    }

    // CPU is the only dimension whose buckets are routinely fractional. It is
    // converted to micro-core-seconds so the division behind the price stays an
    // integer operation; the denominator carries the same scale.
    if (metric === 'cpu_core_seconds') {
        const micro = Math.round(quantity * 1_000_000)
        if (!Number.isSafeInteger(micro)) {
            return { amount: null, reason: 'precision' }
        }
        const amount = floorMinor(
            BigInt(micro) * BigInt(rate.priceMinor),
            BigInt(rate.unitSize) * 1_000_000n
        )
        return safeAmount(amount)
    }

    if (!Number.isSafeInteger(quantity)) {
        return { amount: null, reason: 'precision' }
    }
    const amount = floorMinor(
        BigInt(quantity) * BigInt(rate.priceMinor),
        BigInt(rate.unitSize)
    )
    return safeAmount(amount)
}

function safeAmount(amount: bigint): Cost {
    if (!Number.isSafeInteger(Number(amount))) {
        return { amount: null, reason: 'precision' }
    }
    return { amount: Number(amount), reason: null }
}

function costFor(
    metric: BillingMetric,
    quantity: number,
    rates: ReadonlyMap<BillingMetric, RatingRate>,
    hasPriceSheet: boolean
): Cost {
    if (!hasPriceSheet) return { amount: null, reason: 'price_sheet' }
    const rate = rates.get(metric)
    if (rate === undefined) {
        return { amount: null, reason: `rate:${metric}` }
    }
    return ratedAmount(metric, quantity, rate)
}

/** The centre attributed to a project/environment; an exact row beats the `'*'` row. */
export function resolveCostCentre(
    costCentres: readonly RatingCostCentre[],
    projectId: string,
    environment: string
): RatingCostCentre | null {
    let wildcard: RatingCostCentre | null = null
    for (const centre of costCentres) {
        for (const assignment of centre.assignments) {
            if (assignment.projectId !== projectId) continue
            if (assignment.environment === environment) return centre
            if (assignment.environment === '*') wildcard = centre
        }
    }
    return wildcard
}

function groupKeyOf(
    groupBy: RatingGroupBy,
    bucket: MeteringBucket,
    projectName: string,
    costCentres: readonly RatingCostCentre[]
): { key: string; label: string; centre: RatingCostCentre | null } {
    if (groupBy === 'project') {
        return {
            key: bucket.projectId,
            label: projectName,
            centre: null,
        }
    }
    if (groupBy === 'environment') {
        return {
            key: `${bucket.projectId}:${bucket.environment}`,
            label: `${projectName} / ${bucket.environment}`,
            centre: resolveCostCentre(
                costCentres,
                bucket.projectId,
                bucket.environment
            ),
        }
    }
    const centre = resolveCostCentre(
        costCentres,
        bucket.projectId,
        bucket.environment
    )
    if (centre === null) {
        return { key: 'unassigned', label: 'Unassigned', centre: null }
    }
    return { key: centre.code, label: centre.name, centre }
}

function emptyLine(
    key: string,
    label: string,
    projectId: string | null,
    projectName: string | null,
    environment: string | null,
    centre: RatingCostCentre | null
): Group {
    return {
        key,
        label,
        projectId,
        projectName,
        environment,
        costCentreId: centre?.id ?? null,
        costCentreCode: centre?.code ?? null,
        cpuCoreSeconds: 0,
        memoryByteSeconds: 0,
        egressBytes: 0,
        sampleCount: 0,
    }
}

/**
 * Price the buckets. Never returns a line for a zero-sample bucket: a bucket
 * with no observations is absent data, so it contributes no usage and the whole
 * report says `metering:no_samples` instead of drawing a zero.
 */
export function rateShowback(input: RatingInput): RatingResult {
    const projects = new Map(
        input.projects.map((project) => [project.id, project.name])
    )
    const rates = new Map<BillingMetric, RatingRate>(
        input.rates.map((rate) => [rate.metric, rate])
    )
    const sampled = input.buckets.filter((bucket) => bucket.sampleCount > 0)

    if (sampled.length === 0) {
        return {
            lines: [],
            totals: {
                cpuCostMinor: null,
                memoryCostMinor: null,
                egressCostMinor: null,
                storageCostMinor: null,
                totalCostMinor: null,
            },
            reasons: ['metering:no_samples'],
            complete: false,
        }
    }

    const groups = new Map<string, Group>()
    for (const bucket of sampled) {
        const projectName =
            projects.get(bucket.projectId) ??
            bucket.projectName ??
            bucket.projectId
        const grouping = groupKeyOf(
            input.groupBy,
            bucket,
            projectName,
            input.costCentres
        )
        const existing =
            groups.get(grouping.key) ??
            emptyLine(
                grouping.key,
                grouping.label,
                input.groupBy === 'cost_centre' ? null : bucket.projectId,
                input.groupBy === 'cost_centre' ? null : projectName,
                input.groupBy === 'environment' ? bucket.environment : null,
                grouping.centre
            )
        existing.cpuCoreSeconds += bucket.cpuCoreSeconds
        existing.memoryByteSeconds += bucket.memoryByteSeconds
        existing.egressBytes += bucket.networkTxBytes
        existing.sampleCount += bucket.sampleCount
        groups.set(grouping.key, existing)
    }

    const reasons = new Set<string>()
    const lines: BillingShowbackLine[] = []
    for (const group of groups.values()) {
        const cpu = costFor(
            'cpu_core_seconds',
            group.cpuCoreSeconds,
            rates,
            input.hasPriceSheet
        )
        const memory = costFor(
            'memory_byte_seconds',
            group.memoryByteSeconds,
            rates,
            input.hasPriceSheet
        )
        const egress = costFor(
            'egress_bytes',
            group.egressBytes,
            rates,
            input.hasPriceSheet
        )
        const lineReasons = new Set<string>()
        if (cpu.reason !== null) lineReasons.add(cpu.reason)
        if (memory.reason !== null) lineReasons.add(memory.reason)
        if (egress.reason !== null) lineReasons.add(egress.reason)
        // Storage is not integrated at all; say so beside the null, once.
        lineReasons.add('storage:not_integrated')
        for (const reason of lineReasons) reasons.add(reason)

        const total =
            cpu.amount !== null &&
            memory.amount !== null &&
            egress.amount !== null
                ? cpu.amount + memory.amount + egress.amount
                : null
        lines.push({
            key: group.key,
            label: group.label,
            projectId: group.projectId,
            projectName: group.projectName,
            environment: group.environment,
            costCentreId: group.costCentreId,
            costCentreCode: group.costCentreCode,
            cpuCoreSeconds: group.cpuCoreSeconds,
            memoryByteSeconds: group.memoryByteSeconds,
            egressBytes: group.egressBytes,
            storageByteSeconds: null,
            cpuCostMinor: cpu.amount,
            memoryCostMinor: memory.amount,
            egressCostMinor: egress.amount,
            storageCostMinor: null,
            totalCostMinor: total,
            sampleCount: group.sampleCount,
            notChecked: lineReasons.size > 0,
            reasons: [...lineReasons].sort(),
        })
    }

    const totalOf = (
        select: (line: BillingShowbackLine) => number | null
    ): number | null => {
        if (lines.length === 0) return null
        let sum = 0
        for (const line of lines) {
            const value = select(line)
            if (value === null) return null
            sum += value
        }
        return sum
    }

    const totals: RatingTotals = {
        cpuCostMinor: totalOf((line) => line.cpuCostMinor),
        memoryCostMinor: totalOf((line) => line.memoryCostMinor),
        egressCostMinor: totalOf((line) => line.egressCostMinor),
        storageCostMinor: null,
        totalCostMinor: totalOf((line) => line.totalCostMinor),
    }
    return {
        lines,
        totals,
        reasons: [...reasons].sort(),
        complete:
            lines.length > 0 &&
            [...reasons].every((reason) => reason === 'storage:not_integrated'),
    }
}
