import { Effect, Option } from 'effect'
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffOrchestrationContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { OverviewComposerService } from '../../shared/services/overview-composer.service'
import {
    ScreenReadService,
    type Section,
    optional,
} from '../../shared/services/screen-read.service'
import type { DeploymentRow } from '../../shared/types/project-overview'
import { AnalyticsReadService } from '../services/analytics-read.service'

/**
 * The BFF's composition surface.
 *
 * ── WHAT THESE HANDLERS DO, AND WHAT THEY DELIBERATELY DO NOT ───────────────
 * Each one answers a SCREEN: it fans out to the services that own the data, joins
 * the answers, and returns the shape the front renders. None of them forwards the
 * caller's request, and none of them exposes a single service's response as its own
 * — that is the difference between this and the proxy layer it replaces.
 *
 * ── WHY THE ROUTES ARE UNPREFIXED HERE ──────────────────────────────────────
 * The contract's ops object already carries the prefix (`/bff`) and the paths
 * (`/dashboard/overview`). Restating a path in the decorator would create a second
 * place the URL is written, and the one that drifts silently is the decorator —
 * `@Implement` maps the procedure the contract declares, so the decorator only has
 * to be empty for that mapping to be exact.
 *
 * ── WHY THERE IS NO CONSTRUCTOR ─────────────────────────────────────────────
 * Every collaborator is a `Context.Service`, so each handler `yield*`s the ones it
 * needs. A constructor would take them eagerly, which means a controller instance
 * per dependency graph, `useFactory` wiring in the module, and a service that
 * cannot be swapped in a test without rebuilding the module. The `yield*` form makes
 * the requirement part of the procedure's `R`, and the module's provider set is what
 * satisfies it.
 */
@Controller()
export class OrchestrationController {
    /**
     * The operator's landing page, composed from five reads.
     *
     * Identity (the operator), project (the list), project (each project's services),
     * runtime (deployments) and identity-analytics (live metrics).
     */
    @Implement(bffOrchestrationContract.dashboardOverview)
    dashboardOverview() {
        return procedure(bffOrchestrationContract.dashboardOverview)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'each composed service decides what the caller may see; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ context }) {
                const reads = yield* ScreenReadService
                const composer = yield* OverviewComposerService
                const analytics = yield* AnalyticsReadService

                const userId = context.auth.requireAuth().user.id
                const sections: Section[] = []

                // Parallel: these four are independent, so a sequential fan-out would add
                // four latencies where one would do.
                const [operator, projects] = yield* Effect.all([
                    optional(sections, 'operator', reads.findOperator(userId)),
                    optional(
                        sections,
                        'projects',
                        composer.projectOverviews({ limit: 5, offset: 0 })
                    ),
                ] as const)

                const overviews = projects?.items ?? []
                // A dead runtime must not blank the landing page: the deployments leg is
                // its own source, so an empty page is the honest degradation.
                const deploymentRows: readonly DeploymentRow[] =
                    (yield* Effect.orElseSucceed(
                        reads.listDeployments({}, 10),
                        (): { data: DeploymentRow[] } => ({ data: [] })
                    )).data

                // ── THE HOST METRICS COME FROM ANALYTICS, NOT FROM NOWHERE ─────────
                // This used to be a hardcoded `{ available: false, cpu: null, … }` with a
                // comment claiming system metrics were "deliberately reported as unavailable
                // rather than faked from the deployment counts". That reasoning was about
                // the WRONG SOURCE — the values are not derived from deployment counts, they
                // are read from the host by `svc-identity` (`systeminformation`, reported
                // with `dataSource: "docker"`), and the front already renders them.
                //
                // Declaring them unavailable made the landing page disagree with the very
                // data it could reach, so the panel read "no data source" on a machine that
                // was reporting its CPU.
                const realtime =
                    Option.getOrNull(
                        yield* Effect.option(analytics.overview('1h'))
                    )?.realtime ?? null
                const hostMetrics =
                    realtime?.dataSource === 'docker'
                        ? {
                              available: true,
                              cpu: realtime.system.cpu,
                              memory: realtime.system.memory,
                              disk: realtime.system.disk,
                          }
                        : {
                              available: false,
                              cpu: null,
                              memory: null,
                              disk: null,
                          }

                const recentActivity = deploymentRows.map((deployment) => ({
                    id: deployment.id,
                    kind: 'deployment' as const,
                    title: `Deployment ${deployment.status}`,
                    subtitle: deployment.containerName ?? undefined,
                    status: deployment.status,
                    at: deployment.createdAt,
                }))

                return {
                    operator: {
                        id: operator?.id ?? userId,
                        name: operator?.name ?? 'Operator',
                        email: operator?.email ?? '',
                    },
                    stats: composer.buildStats({
                        projects: projects?.total ?? 0,
                        services: overviews.reduce(
                            (sum, row) => sum + row.serviceCount,
                            0
                        ),
                        deployments: deploymentRows.length,
                        failed: deploymentRows.filter(
                            (d) => d.status === 'failed'
                        ).length,
                    }),
                    recentActivity,
                    projects: overviews.map((row) => ({
                        project: row.project,
                        serviceCount: row.serviceCount,
                        deploymentCount: row.deploymentCount,
                        lastDeployedAt: row.lastDeployedAt,
                        healthRatio: row.healthRatio,
                    })),
                    system: hostMetrics,
                    sections: [...sections, ...(projects?.sections ?? [])],
                    generatedAt: new Date().toISOString(),
                }
            })
    }

    /** A page of projects, each with its roll-up. */
    @Implement(bffOrchestrationContract.listProjectOverviews)
    listProjectOverviews() {
        return procedure(bffOrchestrationContract.listProjectOverviews)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'each composed service decides what the caller may see; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const composer = yield* OverviewComposerService

                const result = yield* composer.projectOverviews({
                    limit: input.query?.limit ?? 20,
                    offset: input.query?.offset ?? 0,
                    search: input.query?.search,
                })

                return {
                    items: result.items.map((row) => ({
                        project: row.project,
                        serviceCount: row.serviceCount,
                        deploymentCount: row.deploymentCount,
                        lastDeployedAt: row.lastDeployedAt,
                        healthRatio: row.healthRatio,
                    })),
                    total: result.total,
                    hasMore: result.hasMore,
                }
            })
    }

    /** One project's detail screen. */
    @Implement(bffOrchestrationContract.projectDetail)
    projectDetail() {
        return procedure(bffOrchestrationContract.projectDetail)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'each composed service decides what the caller may see; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input, errors }) {
                const reads = yield* ScreenReadService
                const composer = yield* OverviewComposerService

                const projectId = input.params.projectId
                const project = yield* reads.findProject(projectId)
                if (project === null) {
                    // The service answers `null` for an unknown project; the BFF is what turns
                    // that into the 404 the front branches on.
                    return yield* Effect.fail(errors.NOT_FOUND())
                }

                const rollUps = yield* composer.serviceRollUps(projectId)
                const succeeded = rollUps.services.filter(
                    (row) => row.lastDeploymentStatus === 'success'
                ).length

                return {
                    project,
                    services: rollUps.services,
                    domains: rollUps.domains,
                    stats: composer.buildStats({
                        services: rollUps.services.length,
                        succeeded,
                        failed: rollUps.services.filter(
                            (row) => row.lastDeploymentStatus === 'failed'
                        ).length,
                        domains: rollUps.domains.length,
                    }),
                }
            })
    }

    /** One service's detail screen. */
    @Implement(bffOrchestrationContract.serviceDetail)
    serviceDetail() {
        return procedure(bffOrchestrationContract.serviceDetail)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'each composed service decides what the caller may see; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const composer = yield* OverviewComposerService

                // A missing service FAILS the effect with `kind: 'not_found'`, which the
                // boundary maps to a 404 — so there is nothing to catch and rethrow here.
                const detail = yield* composer.serviceDetail(
                    input.params.serviceId
                )

                return {
                    service: detail.service,
                    projectId: detail.projectId,
                    lastDeployment: detail.lastDeployment,
                    recentDeployments: detail.recentDeployments,
                    primaryDomain: detail.primaryDomain,
                    stats: detail.stats,
                }
            })
    }

    /**
     * The analytics page, composed from the families it charts.
     *
     * ── WHY EVERY FAMILY IS INDEPENDENTLY OPTIONAL ──────────────────────────
     * Each is its own service call. Failing the whole page because the realtime
     * snapshot is down would hide six working charts — so the fan-out is recorded
     * under `optional` and the page reports which source is missing.
     */
    @Implement(bffOrchestrationContract.analyticsOverview)
    analyticsOverview() {
        return procedure(bffOrchestrationContract.analyticsOverview)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'each composed service decides what the caller may see; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsReadService

                const timeRange = input.query.timeRange
                const sections: Section[] = []

                const data = yield* optional(
                    sections,
                    'analytics',
                    analytics.overview(timeRange)
                )

                return {
                    timeRange,
                    activity: data?.activity ?? null,
                    apiUsage: data?.apiUsage ?? null,
                    application: data?.application ?? null,
                    database: data?.database ?? null,
                    deployments: data?.deployments ?? null,
                    deploymentUsage: data?.deploymentUsage ?? null,
                    realtime: data?.realtime ?? null,
                    resources: data?.resources ?? null,
                    sections,
                }
            })
    }

    /**
     * The operator's profile plus what the app shell renders beside it.
     *
     * ── WHY THERE IS NO FALLBACK WHEN THE READ FAILS ────────────────────────
     * This screen has exactly ONE source, so "degrade gracefully" has no meaning: there
     * is nothing to render it beside. The earlier version substituted the session's user
     * object, which is a DIFFERENT shape (it carries the auth plugin's own fields) — and
     * answering with it would have published a payload that does not match the contract,
     * which the client's own parse would then reject. A missing or unreadable operator is
     * an error here, and the front handles it as one.
     */
    @Implement(bffOrchestrationContract.accountOverview)
    accountOverview() {
        return procedure(bffOrchestrationContract.accountOverview)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'each composed service decides what the caller may see; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ context, errors }) {
                const reads = yield* ScreenReadService
                const composer = yield* OverviewComposerService

                // The session proves the user EXISTS (the BFF resolved it), so `null` here
                // means the identity service could not answer — not that the caller is
                // unknown. Either way there is no profile to return, and a NOT_FOUND is the
                // honest response rather than a fabricated one.
                const user = yield* reads.findOperator(
                    context.auth.requireAuth().user.id
                )
                if (user === null) {
                    return yield* Effect.fail(errors.NOT_FOUND())
                }

                return {
                    user,
                    // Counting notifications would need a push-service read; 0 is the honest
                    // answer until the shell actually renders the badge.
                    notificationCount: 0,
                    stats: composer.buildStats({}),
                }
            })
    }

    /** The device/CLI view: the flat service list with its status. */
    @Implement(bffOrchestrationContract.fleetOverview)
    fleetOverview() {
        return procedure(bffOrchestrationContract.fleetOverview)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'each composed service decides what the caller may see; the BFF forwards the credentials'
                )
            )
            .effect(function* () {
                const reads = yield* ScreenReadService
                const composer = yield* OverviewComposerService

                const sections: Section[] = []

                const projects = yield* optional(
                    sections,
                    'projects',
                    reads.listProjects({ limit: 100, offset: 0 })
                )

                const perProject = yield* Effect.all(
                    (projects?.data ?? []).map((project) =>
                        Effect.orElseSucceed(
                            composer.serviceRollUps(project.id),
                            () => ({
                                services: [],
                                domains: [],
                                sections: [],
                            })
                        )
                    )
                )

                const services = perProject.flatMap((result) => result.services)
                const succeeded = services.filter(
                    (row) => row.lastDeploymentStatus === 'success'
                ).length

                return {
                    services,
                    stats: composer.buildStats({
                        services: services.length,
                        succeeded,
                        failed: services.filter(
                            (row) => row.lastDeploymentStatus === 'failed'
                        ).length,
                    }),
                    generatedAt: new Date().toISOString(),
                }
            })
    }
}
