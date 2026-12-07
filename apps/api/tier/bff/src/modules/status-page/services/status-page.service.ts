import { Context, Effect } from 'effect'

import type { StatusPageView } from '@deployer/bff-contracts'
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
import { StatusPageProjectPort } from '../status-page.port'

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
        | IncidentService
        | IncidentRepository
        | AttentionClientsPort
        | DatabasePort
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

            return {
                title: project.settings.title,
                message: project.settings.message,
                generatedAt: new Date().toISOString(),
                overall: deriveOverallState({
                    services: project.services,
                    incidents: openIncidents,
                    openTotal: open?.meta.total ?? null,
                }),
                services: project.services.map(toPublicService),
                incidents: openIncidents.map((incident) =>
                    toPublicIncident(incident, serviceNames)
                ),
                notChecked: failedSources(sections, ['incidents'] as const),
            }
        })
    }
}

export class StatusPageService extends Context.Service<
    StatusPageService,
    StatusPageServiceShape
>()('bff/StatusPageService') {
    static readonly live = StatusPageServiceImpl
}
