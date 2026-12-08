import { Context, Effect } from 'effect'

import type {
    RequestsAppliedFilters,
    RequestsQuery,
    RequestsScreen,
    RequestsScreenStatus,
} from '@deployer/bff-contracts/modules/requests'
import {
    requestsContract,
    type RequestsReadOutput,
} from '@deployer/runtime-contracts/modules/requests'

import { attempt, newOutcomes } from '../../settings/read-outcome'
import { RequestsClientsPort } from '../requests.ports'

type RequestsSourceName = 'runtime'

function appliedFilters(query: RequestsQuery): RequestsAppliedFilters {
    return {
        host: query.host ?? null,
        path: query.path ?? null,
        method: query.method ?? null,
        status: query.status ?? null,
        statusClass: query.statusClass ?? null,
        service: query.service ?? null,
        router: query.router ?? null,
        limit: query.limit,
    }
}

function statusOf(read: RequestsReadOutput): RequestsScreenStatus {
    if (!read.source.configured) return 'not-configured'
    return read.summary.total === 0 ? 'empty' : 'live'
}

/**
 * The Requests screen composition.
 *
 * The runtime owns the log reader, the store and the aggregate math. This service
 * turns that domain answer into one screen: an unconfigured ingress, an empty
 * window, a live window and an unreachable runtime are four different states, and
 * the screen must show the right one instead of collapsing them into zeroes.
 */
export type RequestsServiceShape = {
    readonly screen: (
        query: RequestsQuery
    ) => Effect.Effect<RequestsScreen, never, RequestsClientsPort>
}

class RequestsServiceImpl implements RequestsServiceShape {
    screen(query: RequestsQuery): ReturnType<RequestsServiceShape['screen']> {
        return Effect.gen(function* () {
            const clients = yield* RequestsClientsPort
            const runtime = clients.effectFor('runtime', requestsContract)
            const outcomes = newOutcomes<RequestsSourceName>()
            const read = yield* attempt(
                outcomes,
                'runtime',
                runtime.get({ query })
            )
            const generatedAt = new Date().toISOString()

            if (read === null) {
                return {
                    status: 'unavailable' as const,
                    range: query.range,
                    applied: appliedFilters(query),
                    events: [],
                    summary: null,
                    source: null,
                    truncated: false,
                    notChecked: outcomes.notChecked,
                    denied: outcomes.denied,
                    generatedAt,
                } satisfies RequestsScreen
            }

            return {
                status: statusOf(read),
                range: read.range,
                applied: read.applied,
                events: read.events,
                summary: read.summary,
                source: read.source,
                truncated: read.truncated,
                notChecked: outcomes.notChecked,
                denied: outcomes.denied,
                generatedAt: read.generatedAt,
            } satisfies RequestsScreen
        })
    }
}

export class RequestsService extends Context.Service<
    RequestsService,
    RequestsServiceShape
>()('bff/RequestsService') {
    static readonly live = RequestsServiceImpl
}
