import { Context, Effect } from 'effect'

import type { ProjectListInput } from '@deployer/project-contracts'

import { serviceNotFound } from '../errors/service-not-found.error'

import {
    optional,
    ScreenReadService,
    type Section,
} from './screen-read.service'

import type { Stat } from '../screen-shapes'
import type {
    ProjectOverview,
    ProjectRow,
    ServiceRow,
} from '../types/project-overview'

/** The labels the stat strip renders, so the wording has a single owner. */
const STAT_LABELS: Record<string, string> = {
    projects: 'Projects',
    services: 'Services',
    deployments: 'Deployments',
    succeeded: 'Succeeded',
    failed: 'Failed',
    domains: 'Domains',
}

/**
 * Turns reads from several services into the shapes screens render.
 *
 * ── WHAT THIS CLASS IS NOT ──────────────────────────────────────────────────
 * It is not a router and holds no routes: the controller owns the HTTP surface,
 * this owns the JOIN. Splitting them is what lets one composition serve two calls —
 * the dashboard embeds project overviews, the projects list returns a page of them —
 * with ONE implementation of "what a project overview is".
 *
 * ── WHY EVERY JOIN HAPPENS IN MEMORY ────────────────────────────────────────
 * The services are separate processes with separate databases, so there is no join
 * available ACROSS them: composing means reading each side and matching in the BFF.
 * That is the cost of the boundary — and the reason the fan-outs below are issued in
 * PARALLEL and scoped to the page rather than per row.
 */
class OverviewComposerServiceImpl {
    /**
     * One page of projects, each with its service and deployment roll-up.
     *
     * ── WHY THE ROLL-UPS ARE ONE PARALLEL FAN-OUT OVER THE PAGE ─────────────
     * Each project needs its services and its deployments. Doing that sequentially
     * per project is 2 x page-size round trips, serialized — the N+1 that makes a
     * list slow in exactly the case (a full page) where it is most visible. Issuing
     * them together bounds the cost to roughly one round trip's latency.
     */
    projectOverviews(input: ProjectListInput) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const page = yield* reads.listProjects(input)
            if (page.data.length === 0) {
                return {
                    items: [] as ProjectOverview[],
                    total: page.meta.total,
                    hasMore: page.meta.hasMore,
                    sections: [{ name: 'projects', ok: true }] as Section[],
                }
            }

            // The projects leg succeeded (we have a page). The two legs per project are
            // recorded INSIDE the roll-up, which returns a partial row instead of failing;
            // one unreadable project must not blank the list.
            const sections: Section[] = [{ name: 'projects', ok: true }]
            const items = yield* Effect.all(
                page.data.map((project) =>
                    this.rollUpProject(project, sections)
                )
            )

            return {
                items,
                total: page.meta.total,
                hasMore: page.meta.hasMore,
                sections,
            }
        })
    }

    /**
     * One project's roll-up: its services, its deployments, and the ratio between them.
     *
     * ── WHY `sections` IS ACCUMULATED HERE AND NOT PER PROJECT ──────────────
     * Twenty projects are not twenty sources. Reporting a section per row would turn
     * ONE dead dependency into twenty failures in the payload, which reads as a
     * platform-wide outage rather than a single unreadable service.
     */
    private rollUpProject(project: ProjectRow, sections: Section[]) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const [services, deployments] = yield* Effect.all([
                settle('services', sections, () =>
                    reads.listProjectServices(project.id)
                ),
                settle('deployments', sections, () =>
                    reads.listDeployments({
                        limit: 50,
                        offset: 0,
                        filter: {
                            projectId: {
                                operator: 'eq',
                                value: project.id,
                            },
                        },
                    })
                ),
            ])

            const rows = deployments?.data ?? []
            const succeeded = rows.filter(
                (deployment) => deployment.status === 'success'
            ).length
            // The list sorts `createdAt desc`, so the first row IS the latest. Reading it
            // rather than sorting again keeps one definition of "latest".
            const latest = rows[0] ?? null

            return {
                project,
                serviceCount: services?.meta.total ?? 0,
                // `meta.total` is the true count; `rows.length` is the page. Using the total
                // is what makes the card say "42 deployments" rather than "50".
                deploymentCount: deployments?.meta.total ?? rows.length,
                lastDeployedAt: latest?.createdAt ?? null,
                healthRatio: rows.length === 0 ? null : succeeded / rows.length,
            }
        })
    }

    /**
     * A project's services, each with its latest deployment and primary domain.
     *
     * ── WHY THE DOMAIN IS READ PER SERVICE, NOT PER PROJECT ─────────────────
     * The detail screen shows the hostname EACH service answers on. A service domain
     * is a different resource from a project domain (the service inherits a subdomain
     * of the project's zone), so the project's own domain list cannot answer this —
     * the service's own is the only correct source.
     */
    serviceRollUps(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const sections: Section[] = []

            const [servicesPage, domains] = yield* Effect.all([
                settle('services', sections, () =>
                    reads.listProjectServices(projectId)
                ),
                settle('domains', sections, () =>
                    reads.listProjectDomains(projectId)
                ),
            ])

            const services = yield* Effect.all(
                (servicesPage?.data ?? []).map((service) =>
                    this.rollUpService(service)
                )
            )

            return {
                services,
                domains: (domains ?? []).map((domain) => domain.domain),
                sections,
            }
        })
    }

    /** One service's status: its latest deployment and its hostname. */
    private rollUpService(service: ServiceRow) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            // Discarded: a service row that could not be enriched is still a real service and
            // must appear, so this reports the gaps as nulls instead of failing the screen.
            const ignored: Section[] = []

            const [deployments, serviceDomains] = yield* Effect.all([
                settle('deployments', ignored, () =>
                    reads.listDeployments({
                        limit: 1,
                        offset: 0,
                        filter: {
                            serviceId: {
                                operator: 'eq',
                                value: service.id,
                            },
                        },
                    })
                ),
                settle('serviceDomains', ignored, () =>
                    reads.listServiceDomains(service.id)
                ),
            ])

            const latest = deployments?.data[0] ?? null
            // The primary mapping wins; otherwise the first is the best available answer, which
            // beats showing nothing for a service that demonstrably has a hostname.
            const primary =
                serviceDomains?.find((mapping) => mapping.isPrimary) ??
                serviceDomains?.[0] ??
                null

            return {
                service,
                lastDeploymentStatus: latest?.status ?? null,
                lastDeployedAt: latest?.createdAt ?? null,
                primaryDomain: primary?.fullUrl ?? null,
            }
        })
    }

    /**
     * One service's detail: the service, its latest and recent deployments, its domain.
     *
     * `NonNullable<...>` because the effect FAILS on a missing service (below), so a
     * caller that gets a result never has to handle null. `crud.findById` answers null
     * as its own "not found" signal; failing here is what makes the contract's
     * non-null `service` field honest rather than a cast.
     */
    serviceDetail(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const sections: Section[] = []

            const service = yield* reads.findService(serviceId)
            if (service === null) {
                // The service's findById answers null rather than 404, so the BFF decides. A
                // missing service is a 404 by the time it reaches the front; the error carries
                // `kind: 'not_found'`, and the boundary maps it — no catch, no rethrow.
                return yield* Effect.fail(serviceNotFound(serviceId))
            }

            const [deployments, serviceDomains] = yield* Effect.all([
                settle('deployments', sections, () =>
                    reads.listDeployments({
                        limit: 10,
                        offset: 0,
                        filter: {
                            serviceId: { operator: 'eq', value: serviceId },
                        },
                    })
                ),
                settle('serviceDomains', sections, () =>
                    reads.listServiceDomains(serviceId)
                ),
            ])

            const rows = deployments?.data ?? []
            const primary =
                serviceDomains?.find((mapping) => mapping.isPrimary) ??
                serviceDomains?.[0] ??
                null

            return {
                service,
                projectId: service.projectId,
                lastDeployment: rows[0] ?? null,
                recentDeployments: rows,
                primaryDomain: primary?.fullUrl ?? null,
                stats: this.buildStats({
                    deployments: rows.length,
                    succeeded: rows.filter(
                        (deployment) => deployment.status === 'success'
                    ).length,
                    failed: rows.filter(
                        (deployment) => deployment.status === 'failed'
                    ).length,
                }),
                sections,
            }
        })
    }

    /**
     * The counts a stat strip renders.
     *
     * Built from values the caller ALREADY read rather than re-reading them: the caller
     * had to fetch them to compose the rest of the screen, and a second read would be a
     * round trip for a number already in hand.
     */
    buildStats(counts: Record<string, number>): Stat[] {
        return Object.entries(counts).map(([key, value]) => ({
            key,
            label: STAT_LABELS[key] ?? key,
            value,
        }))
    }
}

/**
 * The shape IS the implementation, derived rather than restated, so the join cannot
 * drift from the reads it joins.
 */
export type OverviewComposerServiceShape = OverviewComposerServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class OverviewComposerService extends Context.Service<
    OverviewComposerService,
    OverviewComposerServiceShape
>()('bff/OverviewComposerService') {
    static readonly live = OverviewComposerServiceImpl
}

/**
 * `optional`, but recording ONE section per source name.
 *
 * ── WHY THE TYPE IS TAKEN FROM THE EFFECT ───────────────────────────────────
 * The return type is `Effect.Success<F> | null` rather than a bare `T`. A bare generic
 * collapses to its constraint at the call site (`{}`, then `object`) because nothing
 * anchors it — `Effect.all` sees several effects whose types are inferred together and
 * gives up. Reading the type OFF the effect keeps each result exactly as the client
 * typed it.
 *
 * ── WHY DEDUPED ─────────────────────────────────────────────────────────────
 * A page of 20 projects reads `services` 20 times. Recording each would report the
 * same dependency as 20 sections, turning one dead service into what reads like a
 * platform-wide outage. The first outcome per name is the fact; the rest is noise.
 *
 * ── WHY THE FIRST OUTCOME AND NOT THE LAST ──────────────────────────────────
 * Sources are read in parallel, so "the last one" is whichever finished last — not a
 * fact about the platform. The first is stable, and it preserves a failure that a
 * later success would otherwise erase.
 */
function settle<A, E, R>(
    name: string,
    sections: Section[],
    fn: () => Effect.Effect<A, E, R>
): Effect.Effect<A | null, never, R> {
    // A scratch list, so `optional`'s bookkeeping never touches the shared one. Merging
    // afterwards is what makes dedupe a decision THIS function makes, rather than
    // something it undoes from a helper that recorded unconditionally.
    const scratch: Section[] = []
    return optional(scratch, name, fn()).pipe(
        Effect.map((value) => {
            const outcome = scratch[0]
            if (
                outcome !== undefined &&
                !sections.some((section) => section.name === name)
            ) {
                sections.push(outcome)
            }
            return value
        })
    )
}
