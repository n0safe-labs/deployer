import { Context, Effect } from 'effect'

import type { UserListInput } from '@deployer/identity-contracts/modules/user/list'
import type { ProjectListInput } from '@deployer/project-contracts'
import type { ServiceListInput } from '@deployer/project-contracts/modules/service/list'
import type { DeploymentListInput } from '@deployer/runtime-contracts/modules/deployment/list'

import {
    IdentityReadsPort,
    ProjectReadsPort,
    RuntimeReadsPort,
} from '@/clients/service-clients.ports'

/** A per-source outcome, so one dead dependency degrades instead of failing. */
export type Section = {
    name: string
    ok: boolean
    reason?: string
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
 */
export function optional<A, E, R>(
    sections: Section[],
    name: string,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A | null, never, R> {
    return Effect.matchEffect(effect, {
        onFailure: (error) => {
            const reason =
                error instanceof Error ? error.message : String(error)
            sections.push({ name, ok: false, reason })
            // Logged as well as recorded: the payload tells the SCREEN which source is missing, the
            // log tells the OPERATOR why. Without this a "Not checked" had no trail at all.
            return Effect.as(
                Effect.logWarning(`Source "${name}" not read: ${reason}`),
                null
            )
        },
        onSuccess: (value) => {
            sections.push({ name, ok: true })
            return Effect.succeed(value)
        },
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
