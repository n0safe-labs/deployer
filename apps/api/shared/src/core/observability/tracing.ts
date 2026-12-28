/**
 * The tier's one tracing bootstrap.
 *
 * ── TRACES ONLY ─────────────────────────────────────────────────────────────
 * `NodeSDK` defaults metrics and logs to OTLP exporters when their `OTEL_*`
 * variables are absent, so passing a trace exporter alone would still open
 * `/v1/metrics` and `/v1/logs` connections. `metricReaders: []` and
 * `logRecordProcessors: []` keep the collector connection trace-only; metrics
 * and logs stay with the logger and the metrics scrape path.
 *
 * ── NO ENDPOINT, NO SDK ─────────────────────────────────────────────────────
 * A tier without a collector is a supported deployment, not a broken one. With
 * no `OTEL_EXPORTER_OTLP_ENDPOINT` nothing is started and the propagation
 * helpers degrade to no-ops, so boot order and request latency stay unchanged.
 */

import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import {
    defaultResource,
    resourceFromAttributes,
    type Resource,
} from '@opentelemetry/resources'
import { NodeSDK } from '@opentelemetry/sdk-node'
import {
    ATTR_SERVICE_NAME,
    ATTR_SERVICE_VERSION,
} from '@opentelemetry/semantic-conventions'

import { logger } from '@n0safe-labs/logger'

import { makeSampler, resolveSampling } from './sampling/sampling'

const log = logger.scope('observability/tracing')

/** Tiers should pass their own name; this keeps an unwired app attributable. */
const DEFAULT_SERVICE_NAME = 'unknown-service'
const TRACES_PATH = '/v1/traces'
/** A collector that does not answer must not hold process shutdown hostage. */
const SHUTDOWN_TIMEOUT_MS = 5_000

export type TracingStartReason =
    'started' | 'no-endpoint' | 'already-started' | 'disabled' | 'failed'

export type TracingStartResult = {
    /** Whether tracing is active after this call, not whether this call did the work. */
    readonly started: boolean
    readonly serviceName: string
    readonly reason: TracingStartReason
    /** The failure's message; present only for `failed`. */
    readonly error?: string
}

type ActiveTracing = {
    readonly sdk: NodeSDK
    readonly serviceName: string
}

/**
 * Module-evaluation singletons live on `globalThis` under a shared symbol.
 * The BFF imports shared modules through both `@/core/*` and
 * `@deployer/shared/core/*`, so the same file can be evaluated more than once
 * in one process; module-local state would start the SDK and log the boot line
 * once per copy.
 */
const TRACING_STATE_KEY = Symbol.for(
    'deployer.observability.tracing.state'
)

type TracingState = {
    active: ActiveTracing | null
    noEndpointLogged: boolean
    shutdownInFlight: Promise<void> | null
    beforeExitRegistered: boolean
}

const globalStore = globalThis as unknown as Record<
    symbol,
    TracingState | undefined
>

function tracingState(): TracingState {
    const existing = globalStore[TRACING_STATE_KEY]
    if (existing !== undefined) return existing
    const created: TracingState = {
        active: null,
        noEndpointLogged: false,
        shutdownInFlight: null,
        beforeExitRegistered: false,
    }
    globalStore[TRACING_STATE_KEY] = created
    return created
}

/**
 * Start the OTLP trace exporter once per process.
 *
 * Reads `OTEL_EXPORTER_OTLP_ENDPOINT` (or the trace-specific
 * `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`), `OTEL_SERVICE_NAME`,
 * `OTEL_TRACES_SAMPLER`, `OTEL_TRACES_SAMPLER_ARG`,
 * `OTEL_RESOURCE_ATTRIBUTES` and `OTEL_SDK_DISABLED`. `options.env` exists so
 * boot decisions can be tested without touching `process.env`; the SDK still
 * reads the real environment for its own diagnostics.
 */
export function startTracing(
    options: {
        serviceName?: string
        serviceVersion?: string
        env?: NodeJS.ProcessEnv
    } = {}
): TracingStartResult {
    const env = options.env ?? process.env
    const state = tracingState()
    const serviceName =
        pick(env.OTEL_SERVICE_NAME) ??
        options.serviceName ??
        DEFAULT_SERVICE_NAME

    if (state.active !== null) {
        return {
            started: true,
            serviceName: state.active.serviceName,
            reason: 'already-started',
        }
    }

    if (isTrue(env.OTEL_SDK_DISABLED)) {
        log.debug('tracing disabled by OTEL_SDK_DISABLED', { serviceName })
        return { started: false, serviceName, reason: 'disabled' }
    }

    const endpoint =
        pick(env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) ??
        pick(env.OTEL_EXPORTER_OTLP_ENDPOINT)
    if (endpoint === undefined) {
        if (!state.noEndpointLogged) {
            state.noEndpointLogged = true
            log.debug(
                'no OTLP endpoint configured; tracing stays off so this tier runs without a collector',
                { serviceName }
            )
        }
        return { started: false, serviceName, reason: 'no-endpoint' }
    }

    const sampling = resolveSampling({
        sampler: env.OTEL_TRACES_SAMPLER,
        ratio: env.OTEL_TRACES_SAMPLER_ARG,
    })
    for (const problem of sampling.problems) log.warn(problem)

    try {
        const sdk = new NodeSDK({
            resource: buildResource(
                serviceName,
                options.serviceVersion,
                env.OTEL_RESOURCE_ATTRIBUTES
            ),
            traceExporter: new OTLPTraceExporter({ url: tracesUrl(endpoint) }),
            sampler: makeSampler(sampling),
            instrumentations: [
                getNodeAutoInstrumentations({
                    // fs instrumentation spans every stat/read during module
                    // loading and log rotation: high cardinality and real
                    // overhead for almost no diagnostic value.
                    '@opentelemetry/instrumentation-fs': { enabled: false },
                }),
            ],
            metricReaders: [],
            logRecordProcessors: [],
        })
        sdk.start()
        state.active = { sdk, serviceName }
        log.debug('OpenTelemetry tracing started', {
            serviceName,
            sampler: sampling.sampler,
            ratio: sampling.ratio,
        })
        return { started: true, serviceName, reason: 'started' }
    } catch (error) {
        const message = errorMessage(error)
        log.error('failed to start OpenTelemetry tracing', {
            error: message,
            serviceName,
        })
        return { started: false, serviceName, reason: 'failed', error: message }
    }
}

/**
 * Flush and stop the exporter, bounded so a collector that stopped answering
 * cannot hang process shutdown. Idempotent: the second caller gets the same
 * in-flight promise, and a call after completion resolves immediately.
 */
export function shutdownTracing(): Promise<void> {
    const state = tracingState()
    if (state.shutdownInFlight !== null) return state.shutdownInFlight
    const current = state.active
    if (current === null) return Promise.resolve()
    state.active = null

    const flushing = current.sdk.shutdown().catch((error: unknown) => {
        log.warn('OpenTelemetry shutdown failed', {
            error: errorMessage(error),
        })
    })
    state.shutdownInFlight = withTimeout(flushing, SHUTDOWN_TIMEOUT_MS).finally(
        () => {
            state.shutdownInFlight = null
        }
    )
    return state.shutdownInFlight
}

/**
 * The loop is otherwise empty, so the span buffer is the last thing to flush.
 * `beforeExit` fires after the event loop drains and cannot keep the process
 * alive; the apps' own shutdown hooks remain the primary path, and no signal
 * handler is installed here because the composition root owns signals.
 */
const lifecycleState = tracingState()
if (!lifecycleState.beforeExitRegistered) {
    lifecycleState.beforeExitRegistered = true
    process.once('beforeExit', () => {
        void shutdownTracing()
    })
}

function buildResource(
    serviceName: string,
    serviceVersion: string | undefined,
    rawAttributes: string | undefined
): Resource {
    return defaultResource().merge(
        resourceFromAttributes({
            ...parseResourceAttributes(rawAttributes),
            // Programmatic/explicit values win over OTEL_RESOURCE_ATTRIBUTES,
            // matching OTel's precedence and OTEL_SERVICE_NAME's override.
            [ATTR_SERVICE_NAME]: serviceName,
            ...(serviceVersion === undefined
                ? {}
                : { [ATTR_SERVICE_VERSION]: serviceVersion }),
        })
    )
}

/**
 * `OTEL_RESOURCE_ATTRIBUTES` is a comma-separated `key=value` list with
 * URL-encoded values. Malformed pairs are skipped rather than failing boot.
 */
function parseResourceAttributes(
    raw: string | undefined
): Record<string, string> {
    const attributes: Record<string, string> = {}
    if (raw === undefined) return attributes
    for (const pair of raw.split(',')) {
        const separator = pair.indexOf('=')
        if (separator <= 0) continue
        const key = pair.slice(0, separator).trim()
        if (key === '') continue
        attributes[key] = decodeValue(pair.slice(separator + 1).trim())
    }
    return attributes
}

function decodeValue(value: string): string {
    try {
        return decodeURIComponent(value)
    } catch {
        // A malformed escape should not drop an attribute the operator set.
        return value
    }
}

/**
 * `OTEL_EXPORTER_OTLP_ENDPOINT` is a prefix, so the signal path is appended.
 * An endpoint that already names the traces path (the usual form of the
 * trace-specific variable) is used as-is instead of doubling `/v1/traces`.
 */
function tracesUrl(endpoint: string): string {
    const base = endpoint.replace(/\/+$/, '')
    return base.endsWith(TRACES_PATH) ? base : `${base}${TRACES_PATH}`
}

function isTrue(value: string | undefined): boolean {
    return value?.trim().toLowerCase() === 'true'
}

function pick(value: string | undefined): string | undefined {
    const trimmed = value?.trim()
    return trimmed === undefined || trimmed === '' ? undefined : trimmed
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function withTimeout(promise: Promise<void>, timeoutMs: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const expiry = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
        // A pending flush must never be the reason the process stays alive.
        timer.unref()
    })
    return Promise.race([promise, expiry]).finally(() => {
        if (timer !== undefined) clearTimeout(timer)
    })
}
