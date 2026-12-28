import { Effect, Logger } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PreflightService } from '../preflight.service'
import { PreflightDependency } from '../types'

type LogEntry = { readonly level: string; readonly message: string }

type QueryResult = {
    readonly fields: readonly { readonly name: string; readonly dataTypeId: number }[]
    readonly values: readonly (readonly (string | null)[])[]
}

const OK_QUERY: QueryResult = { fields: [], values: [[]] }

function captureLogs() {
    const entries: LogEntry[] = []
    const layer = Logger.layer([
        Logger.make(({ message, logLevel }) => {
            entries.push({ level: String(logLevel), message: String(message) })
        }),
    ])
    return { layer, entries }
}

type ServiceOptions = {
    readonly recheckIntervalMs?: number
    readonly now?: () => number
    readonly policy?: { readonly waitMs: number; readonly retryEveryMs: number }
}

function serviceWith(
    queryTextValues: (sql: string) => Effect.Effect<QueryResult, Error>,
    options: ServiceOptions = {}
) {
    return new PreflightService.live({
        dependencies: [PreflightDependency.Database],
        policy: options.policy ?? { waitMs: 0, retryEveryMs: 0 },
        client: { queryTextValues } as never,
        ...(options.recheckIntervalMs === undefined
            ? {}
            : { recheckIntervalMs: options.recheckIntervalMs }),
        ...(options.now === undefined ? {} : { now: options.now }),
    })
}

type Service = ReturnType<typeof serviceWith>

function ready(
    service: Service,
    layer: ReturnType<typeof captureLogs>['layer']
): Promise<boolean> {
    return Effect.runPromise(
        service
            .isReady()
            .pipe(Effect.provide(layer)) as Effect.Effect<boolean>
    )
}

describe('PreflightService readiness recheck', () => {
    it('serves the cached boot verdict before the TTL without querying', async () => {
        let now = 1_000
        const queryTextValues = vi.fn(
            (_sql: string): Effect.Effect<QueryResult, Error> =>
                Effect.succeed(OK_QUERY)
        )
        const logs = captureLogs()
        const service = serviceWith(queryTextValues, {
            now: () => now,
            recheckIntervalMs: 10_000,
        })

        await Effect.runPromise(
            service.run().pipe(Effect.provide(logs.layer))
        )
        logs.entries.length = 0

        expect(await ready(service, logs.layer)).toBe(true)
        now += 9_999
        expect(await ready(service, logs.layer)).toBe(true)

        expect(queryTextValues).toHaveBeenCalledTimes(1)
        expect(logs.entries).toEqual([])
    })

    it('flips readiness false after the TTL and warns once while degraded', async () => {
        let now = 0
        let healthy = true
        const queryTextValues = vi.fn(
            (_sql: string): Effect.Effect<QueryResult, Error> =>
                healthy
                    ? Effect.succeed(OK_QUERY)
                    : Effect.fail(
                          new Error('connect ECONNREFUSED 127.0.0.1:5432')
                      )
        )
        const logs = captureLogs()
        const service = serviceWith(queryTextValues, {
            now: () => now,
            recheckIntervalMs: 10_000,
        })

        await Effect.runPromise(
            service.run().pipe(Effect.provide(logs.layer))
        )
        logs.entries.length = 0
        healthy = false
        now = 10_000

        expect(await ready(service, logs.layer)).toBe(false)
        expect(service.reportOrNull()?.ready).toBe(false)
        const degraded = logs.entries.filter(
            (entry) =>
                entry.level === 'Warn' &&
                entry.message.includes('Dependencies degraded')
        )
        expect(degraded).toHaveLength(1)
        expect(degraded[0]?.message).toContain('ECONNREFUSED')

        const callsAfterDegraded = queryTextValues.mock.calls.length
        now += 5_000
        expect(await ready(service, logs.layer)).toBe(false)
        expect(queryTextValues).toHaveBeenCalledTimes(callsAfterDegraded)
        expect(
            logs.entries.filter((entry) =>
                entry.message.includes('Dependencies degraded')
            )
        ).toHaveLength(1)

        now += 5_000
        expect(await ready(service, logs.layer)).toBe(false)
        expect(queryTextValues).toHaveBeenCalledTimes(callsAfterDegraded + 1)
        expect(
            logs.entries.filter((entry) =>
                entry.message.includes('Dependencies degraded')
            )
        ).toHaveLength(1)
    })

    it('recovers to ready and logs INFO once after degradation', async () => {
        let now = 0
        let healthy = true
        const queryTextValues = vi.fn(
            (_sql: string): Effect.Effect<QueryResult, Error> =>
                healthy
                    ? Effect.succeed(OK_QUERY)
                    : Effect.fail(new Error('database down'))
        )
        const logs = captureLogs()
        const service = serviceWith(queryTextValues, {
            now: () => now,
            recheckIntervalMs: 10_000,
        })

        await Effect.runPromise(
            service.run().pipe(Effect.provide(logs.layer))
        )
        logs.entries.length = 0
        healthy = false
        now = 10_000
        expect(await ready(service, logs.layer)).toBe(false)
        expect(
            logs.entries.filter((entry) =>
                entry.message.includes('Dependencies degraded')
            )
        ).toHaveLength(1)

        healthy = true
        now = 20_000
        expect(await ready(service, logs.layer)).toBe(true)
        const recovered = logs.entries.filter((entry) =>
            entry.message.includes('Dependencies recovered')
        )
        expect(recovered).toHaveLength(1)
        expect(recovered[0]?.level).toBe('Info')

        now = 30_000
        expect(await ready(service, logs.layer)).toBe(true)
        expect(
            logs.entries.filter((entry) =>
                entry.message.includes('Dependencies recovered')
            )
        ).toHaveLength(1)
        expect(
            logs.entries.filter((entry) => entry.level === 'Warn')
        ).toHaveLength(1)
    })

    it('shares one in-flight recheck across concurrent isReady calls', async () => {
        let now = 0
        let healthy = true
        const pending: (() => void)[] = []
        const queryTextValues = vi.fn(
            (_sql: string): Effect.Effect<QueryResult, Error> =>
                healthy
                    ? Effect.succeed(OK_QUERY)
                    : Effect.tryPromise({
                          try: () =>
                              new Promise<never>((_, reject) => {
                                  pending.push(() =>
                                      reject(new Error('database down'))
                                  )
                              }),
                          catch: (error) =>
                              error instanceof Error
                                  ? error
                                  : new Error(String(error)),
                      })
        )
        const logs = captureLogs()
        const service = serviceWith(queryTextValues, {
            now: () => now,
            recheckIntervalMs: 10_000,
        })

        await Effect.runPromise(
            service.run().pipe(Effect.provide(logs.layer))
        )
        logs.entries.length = 0
        healthy = false
        now = 10_000

        const first = ready(service, logs.layer)
        await new Promise((resolve) => setTimeout(resolve, 0))
        const second = ready(service, logs.layer)
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(pending).toHaveLength(1)
        expect(queryTextValues).toHaveBeenCalledTimes(2)
        pending[0]?.()
        expect(await first).toBe(false)
        expect(await second).toBe(false)
        expect(queryTextValues).toHaveBeenCalledTimes(2)
        expect(
            logs.entries.filter((entry) =>
                entry.message.includes('Dependencies degraded')
            )
        ).toHaveLength(1)
    })

    it('redacts DSNs and credentials from the degraded warning detail', async () => {
        let now = 0
        let healthy = true
        const queryTextValues = vi.fn(
            (_sql: string): Effect.Effect<QueryResult, Error> =>
                healthy
                    ? Effect.succeed(OK_QUERY)
                    : Effect.fail(
                          new Error(
                              'connect postgres://deployer:s3cr3t-pass@db.internal:5432/app password=hunter2 token=tok-123'
                          )
                      )
        )
        const logs = captureLogs()
        const service = serviceWith(queryTextValues, {
            now: () => now,
            recheckIntervalMs: 10_000,
        })

        await Effect.runPromise(
            service.run().pipe(Effect.provide(logs.layer))
        )
        logs.entries.length = 0
        healthy = false
        now = 10_000
        expect(await ready(service, logs.layer)).toBe(false)

        const warning = logs.entries.find(
            (entry) => entry.level === 'Warn'
        )?.message
        expect(warning).toContain('Dependencies degraded')
        expect(warning).toContain('connect')
        expect(warning).toContain('[REDACTED]')
        expect(warning).toContain('db.internal')
        expect(warning).not.toContain('s3cr3t-pass')
        expect(warning).not.toContain('hunter2')
        expect(warning).not.toContain('tok-123')
    })

    it('keeps boot retry policy and report logging unchanged', async () => {
        let attempts = 0
        const queryTextValues = vi.fn(
            (_sql: string): Effect.Effect<QueryResult, Error> => {
                attempts += 1
                return attempts === 1
                    ? Effect.fail(new Error('not ready yet'))
                    : Effect.succeed(OK_QUERY)
            }
        )
        const logs = captureLogs()
        const service = serviceWith(queryTextValues, {
            policy: { waitMs: 5_000, retryEveryMs: 1 },
        })

        const report = await Effect.runPromise(
            service.run().pipe(Effect.provide(logs.layer))
        )

        expect(report.ready).toBe(true)
        expect(attempts).toBe(2)
        expect(service.reportOrNull()).toEqual(report)
        expect(
            logs.entries.some(
                (entry) =>
                    entry.level === 'Info' &&
                    entry.message.includes('Dependencies ready')
            )
        ).toBe(true)
    })
})
