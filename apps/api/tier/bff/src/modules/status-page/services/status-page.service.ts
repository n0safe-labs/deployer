import { Context, Effect } from 'effect'

import type { StatusPageView } from '@deployer/bff-contracts'
import type {
    StatusCheckRefreshResult,
    StatusCheckService,
    StatusCheckView,
} from '@deployer/fleet-contracts'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { failedSources } from '../../inbox/inbox-items'
import { IncidentService } from '../../inbox/services/incident.service'
import {
    optional,
    type Section,
} from '../../shared/services/screen-read.service'
import { StatusPageNotFoundError } from '../status-page.errors'
import {
    deriveOverallState,
    toPublicIncident,
    toPublicService,
} from '../status-page.model'
import {
    StatusPageChecksPort,
    StatusPageClientsPort,
    StatusPageProjectPort,
} from '../status-page.port'

import type { AttentionClientsPort } from '../../attention/attention.ports'
import type { IncidentRepository } from '../../inbox/repositories/incident.repository'

/** The public page shows the first page of open incidents; the ledger caps a page at 100. */
const OPEN_INCIDENT_LIMIT = 100

/**
 * How long one anonymous answer is reused.
 *
 * A status page is read far more often than a probe runs (five minutes). Five seconds
 * collapses a burst of visitors into one project read and one fleet call without
 * hiding an incident for longer than a page reload; it is also the anonymous read's
 * rate limit, because there is no session to key a token bucket on.
 */
const PUBLIC_VIEW_CACHE_MS = 5_000

/** Bounded so arbitrary slugs cannot grow the cache forever. */
const PUBLIC_VIEW_CACHE_MAX = 128

type CachedView = {
    readonly at: number
    readonly view: StatusPageView
}

/**
 * When the published answer last changed.
 *
 * The read clock made every response different, which defeats a snapshot/change
 * comparison and makes a cached page look fresher than its evidence. The newest of
 * the root settings, an open incident and the last stored check sample is the honest
 * "as of" time; the check read already computes its own from samples/configs.
 */
function generatedAtOf(input: {
    readonly settingsUpdatedAt: Date | null
    readonly incidents: readonly { readonly openedAt: string }[]
    readonly checks: { readonly generatedAt: string } | null
}): string {
    let newest = input.settingsUpdatedAt?.getTime() ?? 0
    for (const incident of input.incidents) {
        const at = Date.parse(incident.openedAt)
        if (Number.isFinite(at) && at > newest) newest = at
    }
    if (input.checks !== null) {
        const at = Date.parse(input.checks.generatedAt)
        if (Number.isFinite(at) && at > newest) newest = at
    }
    return new Date(newest).toISOString()
}

export type StatusPageServiceShape = {
    readonly get: (
        slug: string
    ) => Effect.Effect<
        StatusPageView,
        unknown,
        | StatusPageProjectPort
        | StatusPageChecksPort
        | StatusPageClientsPort
        | IncidentService
        | IncidentRepository
        | AttentionClientsPort
        | DatabasePort
    >
    /** The operator view, forwarded from fleet. Hosts and errors are allowed here. */
    readonly checks: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<
        StatusCheckView,
        unknown,
        StatusPageChecksPort | StatusPageClientsPort
    >
    /** Accept a manual sweep; the scheduler remains the normal cadence. */
    readonly refreshChecks: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<
        StatusCheckRefreshResult,
        unknown,
        StatusPageChecksPort | StatusPageClientsPort
    >
    readonly setCheck: (
        serviceId: string,
        enabled: boolean
    ) => Effect.Effect<
        StatusCheckService,
        unknown,
        StatusPageChecksPort | StatusPageClientsPort
    >
}

/**
 * The published status page, composed from the root group's settings and the real incident
 * ledger.
 *
 * ── WHY THE COMPOSITION IS HERE ────────────────────────────────────────────
 * The page is one screen: a title, its components and what is open right now. The project
 * rows say which services exist and whether they are active; the inbox service folds the
 * notification rows into incidents. The BFF puts them together and strips every internal
 * id, because only it knows this response is anonymous.
 *
 * ── WHY A FAILED LEDGER DOES NOT FAIL THE PAGE ─────────────────────────────
 * A status page that cannot read incidents is still useful for its components, and it
 * must SAY it could not check them. `optional` records the failure and leaves the list
 * empty; the payload then answers `not-checked` instead of an invented "all clear".
 */
class StatusPageServiceImpl implements StatusPageServiceShape {
    private readonly cache = new Map<string, CachedView>()

    constructor(
        private readonly now: () => number = Date.now,
        private readonly cacheTtlMs: number = PUBLIC_VIEW_CACHE_MS,
        private readonly cacheMax: number = PUBLIC_VIEW_CACHE_MAX
    ) {}

    get(slug: string): ReturnType<StatusPageServiceShape['get']> {
        return Effect.gen({ self: this }, function* () {
            const key = slug.trim()
            const at = this.now()
            const cached = this.cache.get(key)
            if (cached !== undefined && at - cached.at < this.cacheTtlMs) {
                // Touch the entry so the bounded map evicts the least recently read.
                this.cache.delete(key)
                this.cache.set(key, cached)
                return cached.view
            }

            const view = yield* this.compose(slug)
            this.cache.delete(key)
            this.cache.set(key, { at, view })
            while (this.cache.size > this.cacheMax) {
                const oldest = this.cache.keys().next().value
                if (oldest === undefined) break
                this.cache.delete(oldest)
            }
            return view
        })
    }

    /**
     * The composed public answer, uncached.
     *
     * The project read is the only authenticated-shaped read left: the BFF resolves the
     * published root itself because `group.tree` needs a session. It is now a bounded,
     * owner-scoped read through `StorageFailure`, and the two independent public sources
     * are read in parallel instead of serially.
     */
    private compose(slug: string) {
        return Effect.gen(function* () {
            const projectReads = yield* StatusPageProjectPort
            const project = yield* projectReads.read(slug)
            if (project === null) {
                return yield* new StatusPageNotFoundError({ slug })
            }

            const incidents = yield* IncidentService
            const checksPort = yield* StatusPageChecksPort
            const sections: Section[] = []
            const [open, checkView] = yield* Effect.all(
                [
                    optional(
                        sections,
                        'incidents',
                        incidents.list({
                            state: 'open',
                            // An incident stays on the public page until it is closed, however old.
                            since: '1970-01-01T00:00:00.000Z',
                            // The page publishes its own services: an incident of any OTHER
                            // tenant service is not this page's to disclose.
                            serviceIds: project.services.map(
                                (service) => service.id
                            ),
                            limit: OPEN_INCIDENT_LIMIT,
                            offset: 0,
                        })
                    ),
                    // The check read can fail independently of the ledger. The page then
                    // says "checks were not read" and every component is `not-checked`; it
                    // never promotes a component to operational on missing evidence.
                    optional(
                        sections,
                        'checks',
                        checksPort.publicView(
                            project.services.map((service) => service.id)
                        )
                    ),
                ] as const,
                { concurrency: 2 }
            )

            const openIncidents = open?.items ?? []
            const serviceNames = new Map(
                project.services.map((service) => [service.id, service.name])
            )
            const checkById = new Map(
                (checkView?.services ?? []).map((check) => [
                    check.serviceId,
                    check,
                ])
            )
            const checked = [...checkById.values()]
            const checkedServices = checked.filter(
                (check) =>
                    check.state === 'operational' || check.state === 'degraded'
            ).length
            const degradedChecks = checked.filter(
                (check) => check.state === 'degraded'
            ).length

            return {
                title: project.settings.title,
                message: project.settings.message,
                generatedAt: generatedAtOf({
                    settingsUpdatedAt: project.settingsUpdatedAt,
                    incidents: openIncidents,
                    checks: checkView,
                }),
                overall: deriveOverallState({
                    services: project.services,
                    incidents: openIncidents,
                    openTotal: open?.meta.total ?? null,
                    checksUnread: checkView === null,
                    checkedServices,
                    degradedChecks,
                }),
                services: project.services.map((service) =>
                    toPublicService(service, checkById.get(service.id))
                ),
                incidents: openIncidents.map((incident) =>
                    toPublicIncident(incident, serviceNames)
                ),
                notChecked: failedSources(sections, [
                    'incidents',
                    'checks',
                ] as const),
            }
        })
    }

    checks(
        serviceIds?: readonly string[]
    ): ReturnType<StatusPageServiceShape['checks']> {
        return Effect.gen(function* () {
            const checks = yield* StatusPageChecksPort
            return yield* checks.list(serviceIds ?? [])
        })
    }

    refreshChecks(
        serviceIds?: readonly string[]
    ): ReturnType<StatusPageServiceShape['refreshChecks']> {
        // No cached read is invalidated here: the fleet job owns the sweep, and a later
        // checks read sees the stored samples. The token is the whole answer.
        return Effect.gen(function* () {
            const checks = yield* StatusPageChecksPort
            return yield* checks.refresh(serviceIds)
        })
    }

    setCheck(
        serviceId: string,
        enabled: boolean
    ): ReturnType<StatusPageServiceShape['setCheck']> {
        return Effect.gen(function* () {
            const checks = yield* StatusPageChecksPort
            return yield* checks.setEnabled(serviceId, enabled)
        })
    }
}

export class StatusPageService extends Context.Service<
    StatusPageService,
    StatusPageServiceShape
>()('bff/StatusPageService') {
    static readonly live = StatusPageServiceImpl
}
