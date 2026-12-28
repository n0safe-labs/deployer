import { Context, Effect } from 'effect'

import type { UserListInput } from '@deployer/identity-contracts/modules/user/list'
import type { ProjectListInput } from '@deployer/project-contracts'
import type { ServiceListInput } from '@deployer/project-contracts/modules/service/list'
import type { DeploymentListInput } from '@deployer/runtime-contracts/modules/deployment/list'
import { SourceCircuit } from '@deployer/service-client'

import {
    IdentityReadsPort,
    ProjectReadsPort,
    RuntimeReadsPort,
} from '@/clients/service-clients.clients.port'

/** A per-source outcome, so one dead dependency degrades instead of failing. */
export type Section = {
    name: string
    ok: boolean
    reason?: string
    /** Time the read took, in milliseconds. `0` when the breaker fast-failed. */
    latencyMs?: number
    /** The read budget the source was given, in milliseconds. Present on timeouts. */
    budgetMs?: number
    /** True when the read was cut off by its budget, not answered by the source. */
    timedOut?: boolean
    /**
     * True when the source answered with a 401/403 (the caller may not read it).
     * Additive: a denial is NOT "not checked", so the screen can say which.
     */
    denied?: boolean
}

/**
 * How long one source read may take.
 *
 * ── WHY A SCREEN BUDGET, NOT THE TRANSPORT DEADLINE ─────────────────────────
 * The service client's own 15 s bounds ONE request. A screen reads four sources, often
 * with several calls each, so a single wedged runtime could hold the whole screen for 15 s
 * even though the other three answered in milliseconds. Two seconds is the point after
 * which a source is slow enough to be treated as absent for THIS payload.
 */
export const DEFAULT_SOURCE_TIMEOUT_MS = 2_000

/**
 * A source that answers correctly but slower than this is worth one log line.
 *
 * ── WHY IT IS BELOW THE BUDGET ──────────────────────────────────────────────
 * The slow-success log is an early warning before the 2 s timeout takes the
 * source out of the payload. One line per slow call (never per attempt) keeps
 * it useful without turning a chronically slow dependency into log spam.
 */
export const SLOW_SOURCE_THRESHOLD_MS = 1_000

/** Per-call override of the read budget and the breaker that remembers its failures. */
export type SourceBudget = {
    readonly timeoutMs?: number
    readonly circuit?: SourceCircuit
}

/**
 * The read did not answer inside its screen budget.
 *
 * It is an `Error` (not an Effect failure) because `optional` folds every failure into
 * the `sections` record: its error channel stays `never`. The fields let the log and the
 * caller name WHICH source ran out of time and how long it was given.
 */
export class SourceTimeout extends Error {
    public readonly source: string
    public readonly timeoutMs: number
    public readonly _tag = 'SourceTimeout'

    public constructor(input: {
        readonly source: string
        readonly timeoutMs: number
    }) {
        super(
            `source "${input.source}" did not answer within ${String(input.timeoutMs)} ms`
        )
        this.name = 'SourceTimeout'
        this.source = input.source
        this.timeoutMs = input.timeoutMs
    }
}

/**
 * The breaker shared by every screen read, so one screen learning that a service is
 * unavailable also spares the next screen the timeout.
 */
export const defaultSourceCircuit = new SourceCircuit()

/**
 * Whether a failure proves the SOURCE is unhealthy rather than merely refusing this call.
 *
 * ── WHY THE DISCRIMINATION MATTERS ──────────────────────────────────────────
 * A validation, not-found or forbidden answer means the source is alive and answered; it
 * must never count toward opening its breaker. Only a timeout or an unreachable connection
 * is evidence the dependency itself is down. The names/tags are matched structurally so
 * this module does not need to import every service package's error classes.
 */
function isTransportFailure(error: unknown): boolean {
    if (error instanceof SourceTimeout) return true
    if (typeof error !== 'object' || error === null) return false

    const tagged = error as {
        readonly _tag?: unknown
        readonly name?: unknown
    }
    const label = typeof tagged._tag === 'string' ? tagged._tag : tagged.name
    return typeof label === 'string' && /timeout|unreachable/i.test(label)
}

/**
 * A refusal proves the source is alive and the caller is not allowed in — a
 * different fact from "did not answer", and one the screen must name as such.
 */
function isAccessDenied(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const tagged = error as {
        readonly code?: unknown
        readonly status?: unknown
        readonly data?: {
            readonly code?: unknown
            readonly status?: unknown
        } | null
    }
    const denied = (value: unknown): boolean =>
        value === 401 ||
        value === 403 ||
        value === 'UNAUTHORIZED' ||
        value === 'FORBIDDEN'
    return (
        denied(tagged.code) ||
        denied(tagged.status) ||
        denied(tagged.data?.code) ||
        denied(tagged.data?.status)
    )
}

/**
 * Read an effect, or `null` when it fails, recording the outcome for the payload.
 *
 * ── WHY PARTIAL FAILURE MUST NOT BE TOTAL ───────────────────────────────────
 * The dashboard reads four sources. If analytics is down and this rethrows, the
 * operator sees an error page and learns NOTHING about the three that answered.
 * Recording the failure per source keeps the other three usable and names the one
 * that is not — the only actionable part of the answer.
 *
 * ── WHY `null` AND NOT A DEFAULT ────────────────────────────────────────────
 * A metric that is unavailable and a metric that is genuinely zero are different
 * facts. Defaulting to `0` renders a healthy-looking dashboard for a service that
 * is down.
 *
 * ── WHY THE FAILURE IS FOLDED, NOT DISCARDED ────────────────────────────────
 * The error channel becomes `never` so a caller needs no error type, while the
 * REASON lands in `sections`. That record is the payload's answer to "which source
 * is missing"; a silent `null` would leave the screen unable to say.
 *
 * ── WHY THE BUDGET AND BREAKER LIVE HERE ───────────────────────────────────
 * Every screen goes through this one function, so this is the only place that can
 * bound a source without rewriting 40 call sites. The budget is per CALL; the breaker
 * is per NAME, and a fast-fail records `latencyMs: 0` so the screen can still show the
 * source as missing without pretending a read happened.
 */
export function optional<A, E, R>(
    sections: Section[],
    name: string,
    effect: Effect.Effect<A, E, R>,
    budget?: SourceBudget
): Effect.Effect<A | null, never, R> {
    return Effect.suspend(() => {
        const timeoutMs = budget?.timeoutMs ?? DEFAULT_SOURCE_TIMEOUT_MS
        const circuit = budget?.circuit ?? defaultSourceCircuit

        // Checked at RUN time, not when the caller assembled its effect: an `Effect.all`
        // may be composed seconds before it executes, and the breaker must see the state
        // of the world at execution.
        const decision = circuit.allow(name)
        if (!decision.allowed) {
            const retryInSeconds = Math.max(
                0,
                Math.ceil(decision.retryInMs / 1_000)
            )
            const reason = `circuit open; retrying in ${String(retryInSeconds)}s`
            sections.push({ name, ok: false, reason, latencyMs: 0 })
            return Effect.as(
                Effect.logWarning(`Source "${name}" not read: ${reason}`),
                null
            )
        }

        const startedAt = Date.now()
        return Effect.matchEffect(
            effect.pipe(
                Effect.timeoutOrElse({
                    duration: timeoutMs,
                    orElse: () =>
                        Effect.fail(
                            new SourceTimeout({ source: name, timeoutMs })
                        ),
                })
            ),
            {
                onFailure: (error) => {
                    const latencyMs = Date.now() - startedAt
                    const timedOut = error instanceof SourceTimeout

                    if (isTransportFailure(error)) circuit.recordFailure(name)
                    // A source that answered — even with a validation or not-found error —
                    // is alive, so it clears a half-open probe instead of keeping the
                    // circuit open.
                    else circuit.recordSuccess(name)

                    if (timedOut) {
                        const reason = `timed out after ${String(error.timeoutMs)}ms`
                        sections.push({
                            name,
                            ok: false,
                            reason,
                            latencyMs,
                            budgetMs: error.timeoutMs,
                            timedOut: true,
                        })
                        // Logged as well as recorded: the payload tells the SCREEN which source is
                        // missing, the log tells the OPERATOR why. The old
                        // `(latencyMs=...)` suffix stays intact and `budgetMs` is
                        // appended so slow and timeout cases are directly comparable.
                        return Effect.as(
                            Effect.logWarning(
                                `Source "${name}" not read: ${reason} (latencyMs=${String(latencyMs)}) (budgetMs=${String(timeoutMs)})`
                            ),
                            null
                        )
                    }

                    const reason =
                        error instanceof Error ? error.message : String(error)
                    sections.push({
                        name,
                        ok: false,
                        reason,
                        latencyMs,
                        ...(isAccessDenied(error) ? { denied: true } : {}),
                    })
                    return Effect.as(
                        Effect.logWarning(
                            `Source "${name}" not read: ${reason}`
                        ),
                        null
                    )
                },
                onSuccess: (value) => {
                    const latencyMs = Date.now() - startedAt
                    sections.push({ name, ok: true, latencyMs })
                    circuit.recordSuccess(name)
                    if (latencyMs < SLOW_SOURCE_THRESHOLD_MS) {
                        return Effect.succeed(value)
                    }
                    // One bounded line per slow success; the response still carries
                    // the value and its latency in `sections`.
                    return Effect.as(
                        Effect.logWarning(
                            `Source "${name}" slow: answered in ${String(latencyMs)}ms (budgetMs=${String(timeoutMs)})`
                        ),
                        value
                    )
                },
            }
        )
    })
}

/**
 * The service reads every screen composes, in one place.
 *
 * ── WHY A SERVICE AND NOT FOUR LINES IN EACH ORCHESTRATOR ───────────────────
 * The dashboard, the projects list, the project detail and the fleet overview all
 * read the same four things. The ARGUMENT SHAPES are why this is central: the query
 * builder expects `{ query: { limit, offset, filter, sortBy } }` with filters shaped
 * `{ field: { operator, value } }`. That is easy to get subtly wrong in a way that
 * still compiles and silently returns UNFILTERED rows, so the client call is written
 * once here. The SCREEN's filter language is NOT translated here: each screen module
 * does that before calling, so this reader stays reusable.
 *
 * ── WHY THE READS ARE `Effect`s, NOT PROMISES ───────────────────────────────
 * The callers are `.effect()` procedures, and a Promise-returning read would force
 * `await` into every generator — which is the bridge that made these controllers
 * keep a runtime just to unwrap one call. `client.effect` is the same contract with
 * the procedure's typed error in the error channel, so a failed read composes with
 * `Effect.all`, `optional` and interruption instead of escaping as a rejection.
 *
 * ── WHY IT IS A `Context.Service` ───────────────────────────────────────────
 * A procedure `yield*`s it instead of taking it in a constructor, so the requirement
 * is part of the procedure's `R` and the module's provider set is what satisfies it.
 * The shape is the class itself: the reads ARE the interface, and restating them in a
 * separate type is one more place for the two to drift.
 */
class ScreenReadServiceImpl {
    /**
     * Projects, paginated.
     *
     * A READ, not a translation: the CALLER (a screen module) decides what the
     * browser may filter and hands the already-translated service query here.
     * That keeps the screen's filter language out of the shared read path.
     */
    listProjects(query: ProjectListInput) {
        return Effect.gen(function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.list({ query })
        })
    }

    /** One project with its stats, or null when it does not exist. */
    findProject(projectId: string) {
        return Effect.gen(function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.findById({
                params: { id: projectId },
            })
        })
    }

    /**
     * Services, paginated and filtered by the caller's translated query.
     *
     * Like `listProjects`, this is a READ: the screen module owns the filter
     * language and hands an already-translated `ServiceListInput` here.
     */
    listServices(query: ServiceListInput) {
        return Effect.gen(function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.service.crud.list({ query })
        })
    }

    /** Every service of a project. `service` is its own router. */
    listProjectServices(projectId: string) {
        return Effect.gen(function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.service.crud.list({
                query: {
                    limit: 100,
                    offset: 0,
                    filter: {
                        projectId: {
                            operator: 'eq' as const,
                            value: projectId,
                        },
                    },
                },
            })
        })
    }

    /** One service by id. */
    findService(serviceId: string) {
        return Effect.gen(function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.service.crud.findById({
                params: { id: serviceId },
            })
        })
    }

    /**
     * Deployments, filtered and paged by the caller's translated query.
     *
     * Same contract as the runtime service; the screen module owns the mapping
     * from its own filter language.
     */
    listDeployments(query: DeploymentListInput) {
        return Effect.gen(function* () {
            const runtime = yield* RuntimeReadsPort
            return yield* runtime.effect.deployment.list({ query })
        })
    }

    /** The domains attached to a project. */
    listProjectDomains(projectId: string) {
        return Effect.gen(function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.domain.listProjectDomains({
                params: { projectId },
            })
        })
    }

    /** The domains attached to one service, which is where its hostname lives. */
    listServiceDomains(serviceId: string) {
        return Effect.gen(function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.domain.listServiceDomains({
                params: { serviceId },
            })
        })
    }

    /** Users, filtered and paged by the caller's translated query. */
    listUsers(query: UserListInput) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.user.list({ query })
        })
    }

    /** The operator's own record, for the shell and the dashboard header. */
    findOperator(userId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.user.findById({
                params: { id: userId },
            })
        })
    }
}

/**
 * The shape IS the implementation, derived rather than restated.
 *
 * A hand-written shape would have to re-type eight contract outputs, and the first
 * to drift would silently widen to `unknown`.
 */
export type ScreenReadServiceShape = ScreenReadServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class ScreenReadService extends Context.Service<
    ScreenReadService,
    ScreenReadServiceShape
>()('bff/ScreenReadService') {
    static readonly live = ScreenReadServiceImpl
}
