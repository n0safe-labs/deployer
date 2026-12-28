import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sdkStart = vi.hoisted(() => vi.fn())
const sdkShutdown = vi.hoisted(() => vi.fn(() => Promise.resolve()))
const debugLogs = vi.hoisted(() => [] as unknown[][])

vi.mock('@opentelemetry/sdk-node', () => ({
    NodeSDK: class {
        start = sdkStart
        shutdown = sdkShutdown
    },
}))

vi.mock('@opentelemetry/exporter-trace-otlp-http', () => ({
    OTLPTraceExporter: class {},
}))

vi.mock('@opentelemetry/auto-instrumentations-node', () => ({
    getNodeAutoInstrumentations: () => [],
}))

vi.mock('@n0safe-labs/logger', () => {
    const make = (): Record<string, unknown> => ({
        scope: () => make(),
        debug: (...args: unknown[]) => debugLogs.push(args),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    })
    return { logger: make() }
})

const TRACING_STATE_KEY = Symbol.for(
    'deployer.observability.tracing.state'
)

const baselineBeforeExit = new Set(process.listeners('beforeExit'))

describe('tracing process singletons', () => {
    beforeEach(() => {
        sdkStart.mockClear()
        sdkShutdown.mockClear()
        debugLogs.length = 0
        delete (globalThis as Record<symbol, unknown>)[TRACING_STATE_KEY]
        for (const listener of process.listeners('beforeExit')) {
            if (!baselineBeforeExit.has(listener)) {
                process.removeListener('beforeExit', listener)
            }
        }
    })

    afterEach(() => {
        vi.resetModules()
        delete (globalThis as Record<symbol, unknown>)[TRACING_STATE_KEY]
        for (const listener of process.listeners('beforeExit')) {
            if (!baselineBeforeExit.has(listener)) {
                process.removeListener('beforeExit', listener)
            }
        }
    })

    it('starts and logs once when the module is evaluated twice', async () => {
        vi.resetModules()
        const first = await import('./tracing')
        const env = { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318' }

        const firstResult = first.startTracing({ serviceName: 'svc', env })
        expect(firstResult).toMatchObject({
            started: true,
            serviceName: 'svc',
            reason: 'started',
        })

        vi.resetModules()
        const second = await import('./tracing')
        const secondResult = second.startTracing({ serviceName: 'svc', env })
        expect(secondResult).toMatchObject({
            started: true,
            serviceName: 'svc',
            reason: 'already-started',
        })

        expect(sdkStart).toHaveBeenCalledTimes(1)
        expect(
            debugLogs.filter(
                (args) =>
                    typeof args[0] === 'string' &&
                    args[0] === 'OpenTelemetry tracing started'
            )
        ).toHaveLength(1)
        expect(
            [...process.listeners('beforeExit')].filter(
                (listener) => !baselineBeforeExit.has(listener)
            )
        ).toHaveLength(1)
    })

    it('logs the missing endpoint once across module evaluations', async () => {
        vi.resetModules()
        const first = await import('./tracing')
        expect(first.startTracing({ env: {} }).reason).toBe('no-endpoint')

        vi.resetModules()
        const second = await import('./tracing')
        expect(second.startTracing({ env: {} }).reason).toBe('no-endpoint')

        expect(
            debugLogs.filter(
                (args) =>
                    typeof args[0] === 'string' &&
                    args[0].includes('no OTLP endpoint configured')
            )
        ).toHaveLength(1)
        expect(sdkStart).not.toHaveBeenCalled()
    })
})
