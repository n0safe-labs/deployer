import { connect as tcpConnect } from 'node:net'

import { Context, Effect } from 'effect'

import { DEFAULT_CHECK_TIMEOUT_MS } from './checks'
import {
    REPORT_ONLY,
    WAIT_FOR_DEPENDENCIES,
    runPreflight,
    type PreflightPolicy,
} from './runner'
import {
    PreflightDependency,
    formatPreflightReport,
    type CheckContext,
    type PreflightReport,
} from './types'

/** The full PgClient service shape (`PgClient` + `SqlClient`). */
type PgClientShape = Context.Service.Shape<
    typeof import('@effect/sql-pg/PgClient').PgClient
>

/**
 * Proves an app's dependencies are ready, and answers readiness for it.
 *
 * ── WHY THE BOOT VERDICT IS CACHED, WITH A SHORT TTL AFTER BOOT ─────────────
 * At boot the suite runs ONCE with its retry policy, so a dependency that is
 * still starting does not turn a normal slow start into a failed one. That
 * verdict seeds `/health/ready`.
 *
 * A dependency can still fail AFTER boot, so once the cached verdict is older
 * than the recheck TTL (default 10s) `isReady()` revalidates with REPORT_ONLY —
 * one fast pass, single-flight across concurrent probes. The TTL keeps probes
 * from querying the database on every request while letting `/health/ready`
 * flip to 503 with the failing dependency in `detail`. The ready→degraded
 * transition logs one WARN (one INFO on recovery); a condition that stays
 * degraded stays quiet rather than warning on every probe, and log lines
 * redact credentials/DSNs.
 *
 * ── WHY IT IS NOT RUN FROM `onApplicationBootstrap` ─────────────────────────
 * It is invoked by `bootstrapApiServer` AFTER the port is bound. Running it from
 * a lifecycle hook would block `app.init()`, so the port would not exist while
 * dependencies were still coming up — and a swarm healthcheck probing a
 * not-yet-bound port reports the task as dead and restarts it, which is exactly
 * the failure this ordering avoids.
 */
export type PreflightServiceShape = {
    /** Runs the boot checks once (retries per policy; cached after) and logs the report. Never fails: a dependency that is not up is in the report. */
    readonly run: () => Effect.Effect<PreflightReport>
    /** Readiness: false until a boot run succeeded; after boot, revalidates dependencies when the cached verdict is older than the TTL. */
    readonly isReady: () => Effect.Effect<boolean>
    readonly reportOrNull: () => PreflightReport | null
}

/** How long a verdict is trusted before `isReady()` revalidates dependencies. */
const DEFAULT_RECHECK_INTERVAL_MS = 10_000

type RecheckTransition =
    | { readonly kind: 'degraded'; readonly report: PreflightReport }
    | { readonly kind: 'recovered'; readonly report: PreflightReport }

type RecheckResult = {
    readonly report: PreflightReport
    readonly transition: RecheckTransition | null
}

/** Keep credentials/DSN secrets out of preflight log lines. */
function redactLogDetail(detail: string): string {
    return detail
        .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1[REDACTED]@')
        .replace(
            /\b(password|passwd|secret|token|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/gi,
            '$1=[REDACTED]'
        )
}

export class PreflightService extends Context.Service<
    PreflightService,
    PreflightServiceShape
>()('shared/PreflightService') {
    /**
     * A pure value: the dependency set, the policy and the client are fixed at
     * construction, and the verdict is instance state.
     */
    static readonly live = class PreflightServiceImpl implements PreflightServiceShape {
        private verdict: PreflightReport | null = null
        /** Clock reading when `verdict` was produced; TTL base for live rechecks. */
        private checkedAt = 0
        /** True only after the boot verdict came back ready, enabling live rechecks. */
        private liveRecheck = false
        private degraded = false
        /** Single-flight handle for an in-progress live recheck. */
        private recheckInFlight: Promise<RecheckResult> | null = null
        private readonly dependencies: readonly PreflightDependency[]
        private readonly policy: PreflightPolicy | null
        /**
         * `undefined`/`null` when the app binds no client: an app that declares a
         * database dependency without wiring one must get a clear message rather
         * than an internal TypeError. It is the Effect `PgClient` (not the Drizzle
         * handle): the check runs `SELECT 1` before any schema is known.
         */
        private readonly client: PgClientShape | null | undefined
        private readonly recheckIntervalMs: number
        private readonly now: () => number

        constructor(options: {
            dependencies: readonly PreflightDependency[]
            policy: PreflightPolicy | null
            client: PgClientShape | null | undefined
            /** Cache TTL before `isReady()` revalidates after boot. Defaults to 10s. */
            recheckIntervalMs?: number
            /** Injectable clock for the recheck TTL (tests). */
            now?: () => number
        }) {
            this.dependencies = options.dependencies
            this.policy = options.policy
            this.client = options.client
            this.recheckIntervalMs =
                options.recheckIntervalMs ?? DEFAULT_RECHECK_INTERVAL_MS
            this.now = options.now ?? (() => Date.now())
        }

        private report(result: PreflightReport): Effect.Effect<void> {
            const lines = formatPreflightReport(result).map(redactLogDetail)
            if (result.ready) {
                return Effect.logInfo(
                    `Dependencies ready (${String(result.durationMs)}ms)`
                ).pipe(
                    Effect.andThen(
                        Effect.forEach(lines, (line) => Effect.logInfo(line), {
                            discard: true,
                        })
                    )
                )
            }
            // A failed preflight is FATAL, not a warning: the app was started against dependencies that are not there,
            // and serving would mean failing every request with a less useful error. Exiting lets the orchestrator (or
            // the swarm) see a dead task and act, instead of a live one that lies.
            return Effect.logError(
                `Dependencies NOT ready after ${String(result.durationMs)}ms`
            ).pipe(
                Effect.andThen(
                    Effect.forEach(lines, (line) => Effect.logError(line), {
                        discard: true,
                    })
                )
            )
        }

        private buildContext(): CheckContext {
            const { client } = this
            return {
                env: (key) => process.env[key],
                query: async (sql) => {
                    if (client === undefined || client === null) {
                        throw new Error(
                            "no database pool is bound — declare DatabaseModule (or provide GLOBAL_DATABASE_POOL) in this app's root module"
                        )
                    }
                    const result = await Effect.runPromise(
                        client.queryTextValues(sql)
                    )
                    return result.values.map((values) =>
                        Object.fromEntries(
                            result.fields.map((field, index) => [
                                field.name,
                                decodeTextValue(
                                    field.dataTypeId,
                                    values[index] ?? null
                                ),
                            ])
                        )
                    )
                },
                tcp: (host, port, timeoutMs) =>
                    new Promise<void>((resolve, reject) => {
                        const socket = tcpConnect({ host, port })
                        // Bounded: a connect to a black-holed host must fail the check, not hang the boot past its own
                        // deadline.
                        socket.setTimeout(timeoutMs)
                        socket.once('connect', () => {
                            socket.destroy()
                            resolve()
                        })
                        socket.once('timeout', () => {
                            socket.destroy()
                            reject(
                                new Error(
                                    `connect to ${host}:${String(port)} timed out after ${String(timeoutMs)}ms`
                                )
                            )
                        })
                        socket.once('error', (error) => {
                            socket.destroy()
                            reject(error)
                        })
                    }),
                // `console` rather than the app logger: preflight retries log DURING boot, and this is the one place a
                // dependency failure must be visible even if the logger itself failed to configure.
                log: (message) => {
                    console.log(`[preflight] ${message}`)
                },
            }
        }

        /** Runs the boot checks once (cached after) and logs the report. Never fails: a dependency that is not up is in the report. */
        run(): Effect.Effect<PreflightReport> {
            const { dependencies, policy } = this
            return Effect.gen({ self: this }, function* () {
                if (this.verdict !== null) return this.verdict

                if (dependencies.length === 0) {
                    this.verdict = { ready: true, results: [], durationMs: 0 }
                    this.checkedAt = this.now()
                    return this.verdict
                }

                const result = yield* Effect.promise(() =>
                    runPreflight({
                        context: this.buildContext(),
                        dependencies,
                        policy: policy ?? WAIT_FOR_DEPENDENCIES,
                    })
                )
                this.verdict = result
                this.checkedAt = this.now()
                this.liveRecheck = result.ready
                yield* this.report(result)
                return result
            })
        }

        /** Readiness from the cached verdict; after boot, revalidates when the verdict is older than the TTL. */
        isReady(): Effect.Effect<boolean> {
            return Effect.gen({ self: this }, function* () {
                const current = this.verdict
                if (current === null) return false
                if (!this.liveRecheck || this.dependencies.length === 0) {
                    return current.ready
                }
                if (this.now() - this.checkedAt < this.recheckIntervalMs) {
                    return current.ready
                }
                const { promise, owner } = this.startRecheck()
                const { report, transition } = yield* Effect.promise(
                    () => promise
                )
                if (owner && transition !== null) {
                    yield* this.logTransition(transition)
                }
                return report.ready
            })
        }

        private startRecheck(): {
            readonly promise: Promise<RecheckResult>
            readonly owner: boolean
        } {
            if (this.recheckInFlight !== null) {
                return { promise: this.recheckInFlight, owner: false }
            }
            const run = async (): Promise<RecheckResult> => {
                const report = await runPreflight({
                    context: this.buildContext(),
                    dependencies: this.dependencies,
                    policy: REPORT_ONLY,
                })
                this.verdict = report
                this.checkedAt = this.now()
                let transition: RecheckTransition | null = null
                if (!report.ready && !this.degraded) {
                    this.degraded = true
                    transition = { kind: 'degraded', report }
                } else if (report.ready && this.degraded) {
                    this.degraded = false
                    transition = { kind: 'recovered', report }
                }
                return { report, transition }
            }
            const promise = run().finally(() => {
                this.recheckInFlight = null
            })
            this.recheckInFlight = promise
            return { promise, owner: true }
        }

        private logTransition(
            transition: RecheckTransition
        ): Effect.Effect<void> {
            if (transition.kind === 'recovered') {
                return Effect.logInfo(
                    `Dependencies recovered after ${String(transition.report.durationMs)}ms`
                )
            }
            const failed = formatPreflightReport(transition.report)
                .filter((line) => line.startsWith('✗'))
                .map(redactLogDetail)
                .join('; ')
            return Effect.logWarning(
                `Dependencies degraded after ${String(transition.report.durationMs)}ms: ${failed}`
            )
        }

        reportOrNull(): PreflightReport | null {
            return this.verdict
        }
    }
}

/** Decode the raw text rows returned by `queryTextValues` back to the values checks expect. */
function decodeTextValue(
    dataTypeId: number,
    value: string | null
): unknown {
    if (value === null) return null
    if (
        dataTypeId === 20 ||
        dataTypeId === 21 ||
        dataTypeId === 23 ||
        dataTypeId === 1700
    ) {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : value
    }
    if (dataTypeId === 16) return value === 't'
    return value
}

/**
 * The dependency sets the platform's apps declare.
 *
 * Named rather than inlined at each call site so "what does the BFF need?" has
 * exactly one answer, and a change to it is a change in one place.
 */
export const DEPENDENCIES = {
    /** An app that only serves other services: it needs its own liveness and nothing external. */
    none: [] as readonly PreflightDependency[],

    /** Reads this process's Postgres database and the schema must already be migrated. */
    database: [
        PreflightDependency.Database,
        PreflightDependency.Migrations,
    ] as const,

    /** The full set: Postgres (+schema) and Redis. */
    platform: [
        PreflightDependency.Database,
        PreflightDependency.Migrations,
        PreflightDependency.Redis,
    ] as const,
} as const

export { DEFAULT_CHECK_TIMEOUT_MS }
