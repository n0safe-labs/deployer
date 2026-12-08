import { Context, Effect } from 'effect'

import type { StatusPageView } from '@deployer/bff-contracts'
import type {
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
    /** Probe the enabled services now; the scheduler remains the normal cadence. */
    readonly refreshChecks: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<
        StatusCheckView,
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
    get(slug: string): ReturnType<StatusPageServiceShape['get']> {
        return Effect.gen(function* () {
            const projectReads = yield* StatusPageProjectPort
            const project = yield* projectReads.read(slug)
            if (project === null) {
                return yield* new StatusPageNotFoundError({ slug })
            }

            const incidents = yield* IncidentService
            const sections: Section[] = []
            const open = yield* optional(
                sections,
                'incidents',
                incidents.list({
                    state: 'open',
                    // An incident stays on the public page until it is closed, however old.
                    since: '1970-01-01T00:00:00.000Z',
                    limit: OPEN_INCIDENT_LIMIT,
                    offset: 0,
                })
            )

            const openIncidents = open?.items ?? []
            const serviceNames = new Map(
                project.services.map((service) => [service.id, service.name])
            )

            // The check read can fail independently of the ledger. The page then says
            // "checks were not read" and every component is `not-checked`; it never
            // promotes a component to operational on missing evidence.
            const checksPort = yield* StatusPageChecksPort
            const checkView = yield* optional(
                sections,
                'checks',
                checksPort.publicView(
                    project.services.map((service) => service.id)
                )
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
                generatedAt: new Date().toISOString(),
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
