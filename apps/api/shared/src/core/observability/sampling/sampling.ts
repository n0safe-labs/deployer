/**
 * Which traces a tier keeps, resolved from the standard OTEL_* variables.
 *
 * Sampling is a policy decision before it is an SDK call: resolving it in one
 * pure function keeps the boot path testable and lets the operator log exactly
 * what the process chose. The sampler classes live in
 * `@opentelemetry/sdk-trace`, which is only reachable underneath `sdk-node`
 * (this package does not declare it), so the mapping builds equivalent
 * `Sampler` objects against the type `sdk-node` already re-exports.
 */

import {
    TraceFlags,
    isSpanContextValid,
    isValidTraceId,
    trace,
} from '@opentelemetry/api'

import type { NodeSDKConfiguration } from '@opentelemetry/sdk-node'

export type SamplingStrategy =
    'always_on' | 'always_off' | 'traceidratio' | 'parentbased_traceidratio'

export type SamplingResolution = {
    readonly sampler: SamplingStrategy
    readonly ratio: number
    /** Where the sampler came from: the environment or the built-in default. */
    readonly source: 'env' | 'default'
    /** Why the environment could not be used as asked; never thrown. */
    readonly problems: readonly string[]
}

/**
 * 10% is the production default: enough to see every slow or failed request in
 * a real trace without paying to store and transmit every healthy one. A tier
 * that needs full traces sets OTEL_TRACES_SAMPLER_ARG=1 explicitly.
 */
export const DEFAULT_SAMPLING_RATIO = 0.1
export const DEFAULT_SAMPLING_STRATEGY: SamplingStrategy =
    'parentbased_traceidratio'

const STRATEGIES: readonly SamplingStrategy[] = [
    'always_on',
    'always_off',
    'traceidratio',
    'parentbased_traceidratio',
]

/**
 * Resolve the OTel sampler environment into the sampler this process should
 * install. Invalid values never throw: they fall back to the default and say
 * why in `problems`, because tracing is diagnostic and must not fail boot.
 */
export function resolveSampling(env: {
    sampler?: string
    ratio?: string
}): SamplingResolution {
    const problems: string[] = []
    const requested = normalise(env.sampler)
    const sampler = toStrategy(requested, problems)
    const ratio = toRatio(env.ratio, problems)
    return {
        sampler,
        ratio,
        source:
            requested !== undefined && requested === sampler
                ? 'env'
                : 'default',
        problems,
    }
}

/**
 * The `Sampler` implementation the SDK accepts. `sdk-node`'s configuration
 * carries the type; the decision enum itself lives in `sdk-trace`, which this
 * package must not import directly, so the two numeric values are asserted
 * against the type once. The numbers are fixed by the OTel specification
 * (NOT_RECORD = 0, RECORD_AND_SAMPLED = 2).
 */
type Sampler = NodeSDKConfiguration['sampler']
type SamplingDecision = ReturnType<Sampler['shouldSample']>['decision']

/* eslint-disable @typescript-eslint/no-unsafe-enum-assignment -- the decision enum is only reachable through sdk-node's type; the values are fixed by the OTel spec */
const NOT_RECORD = 0 as SamplingDecision
const RECORD_AND_SAMPLED = 2 as SamplingDecision
/* eslint-enable @typescript-eslint/no-unsafe-enum-assignment */

/** Build the sampler for an already-resolved policy. */
export function makeSampler(
    resolution: Pick<SamplingResolution, 'sampler' | 'ratio'>
): Sampler {
    switch (resolution.sampler) {
        case 'always_on':
            return alwaysOnSampler()
        case 'always_off':
            return alwaysOffSampler()
        case 'traceidratio':
            return traceIdRatioSampler(resolution.ratio)
        case 'parentbased_traceidratio':
            return parentBasedSampler(traceIdRatioSampler(resolution.ratio))
    }
}

function alwaysOnSampler(): Sampler {
    return {
        shouldSample: () => ({ decision: RECORD_AND_SAMPLED }),
        toString: () => 'AlwaysOnSampler',
    }
}

function alwaysOffSampler(): Sampler {
    return {
        shouldSample: () => ({ decision: NOT_RECORD }),
        toString: () => 'AlwaysOffSampler',
    }
}

/**
 * Follow the caller's decision when there is one, and apply the ratio only to
 * a trace this process starts. That keeps a sampled upstream trace complete
 * and stops a ratio from halving a trace that was already sampled upstream.
 */
function parentBasedSampler(root: Sampler): Sampler {
    return {
        shouldSample: (
            parentContext,
            traceId,
            spanName,
            spanKind,
            attributes,
            links
        ) => {
            const parent = trace.getSpanContext(parentContext)
            if (parent === undefined || !isSpanContextValid(parent)) {
                return root.shouldSample(
                    parentContext,
                    traceId,
                    spanName,
                    spanKind,
                    attributes,
                    links
                )
            }
            return {
                decision:
                    (parent.traceFlags & TraceFlags.SAMPLED) !== 0
                        ? RECORD_AND_SAMPLED
                        : NOT_RECORD,
            }
        },
        toString: () => `ParentBased{root=${root.toString()}}`,
    }
}

/**
 * Sample deterministically from the trace id. The accumulation mirrors the
 * SDK's own 32-bit hash, so the same ratio keeps the same traces whether this
 * module or the SDK samples them.
 */
function traceIdRatioSampler(ratio: number): Sampler {
    const upperBound =
        ratio >= 1 ? 0x1_0000_0000 : Math.floor(ratio * 0xffff_ffff)
    return {
        shouldSample: (_parentContext, traceId) => ({
            decision:
                isValidTraceId(traceId) &&
                accumulateTraceId(traceId) < upperBound
                    ? RECORD_AND_SAMPLED
                    : NOT_RECORD,
        }),
        toString: () => `TraceIdRatioBased{${String(ratio)}}`,
    }
}

function accumulateTraceId(traceId: string): number {
    let accumulation = 0
    for (let i = 0; i < 32; i += 8) {
        let part = 0
        for (let j = 0; j < 8; j += 1) {
            const code = traceId.charCodeAt(i + j)
            const value =
                code < 58 ? code - 48 : code < 71 ? code - 55 : code - 87
            part = (part << 4) | value
        }
        accumulation = (accumulation ^ part) >>> 0
    }
    return accumulation
}

function toStrategy(
    requested: string | undefined,
    problems: string[]
): SamplingStrategy {
    if (requested === undefined) return DEFAULT_SAMPLING_STRATEGY
    if (isStrategy(requested)) return requested
    problems.push(
        `unknown OTEL_TRACES_SAMPLER value "${requested}"; using ${DEFAULT_SAMPLING_STRATEGY}`
    )
    return DEFAULT_SAMPLING_STRATEGY
}

function toRatio(raw: string | undefined, problems: string[]): number {
    const value = normalise(raw)
    if (value === undefined) return DEFAULT_SAMPLING_RATIO
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) {
        problems.push(
            `OTEL_TRACES_SAMPLER_ARG "${value}" is not a number; using ${String(DEFAULT_SAMPLING_RATIO)}`
        )
        return DEFAULT_SAMPLING_RATIO
    }
    if (parsed < 0 || parsed > 1) {
        const clamped = Math.min(1, Math.max(0, parsed))
        problems.push(
            `OTEL_TRACES_SAMPLER_ARG ${value} is outside [0,1]; clamped to ${String(clamped)}`
        )
        return clamped
    }
    return parsed
}

function isStrategy(value: string): value is SamplingStrategy {
    return (STRATEGIES as readonly string[]).includes(value)
}

/** An unset and an explicitly empty environment variable mean the same thing. */
function normalise(value: string | undefined): string | undefined {
    const trimmed = value?.trim().toLowerCase()
    return trimmed === undefined || trimmed === '' ? undefined : trimmed
}
