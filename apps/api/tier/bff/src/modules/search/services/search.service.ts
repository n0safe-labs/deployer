import { Context, Effect } from 'effect'

import type { SearchResponse } from '@deployer/bff-contracts/modules/search'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { SearchRepository } from '../repositories/search.repository'
import {
    clampLimitPerKind,
    composeSearchResults,
    emptySearchResponse,
    likeContainsPattern,
    normalizeQuery,
    scopeForCaller,
    toDatabaseCandidate,
    toDomainCandidate,
    toIncidentCandidates,
    toPreviewCandidate,
    toProjectCandidate,
    toReleaseCandidate,
    toRunbookCandidate,
    toScheduleCandidate,
    toServiceCandidate,
    toTemplateCandidate,
    type SearchCandidate,
    type SearchInput,
} from '../search.model'

/**
 * The permission-aware global search.
 *
 * ── WHY THE SCOPE IS BUILT HERE, ONCE ───────────────────────────────────────
 * The tenant is the request's (the edge's ALS, read the way the flags service
 * reads it) and the person is the session's. Building the scope in one place
 * and handing the same object to every kind query means the six reads cannot
 * drift apart in what they consider "visible": each repository method narrows
 * by it, and the pure composition only ever ranks what came back.
 *
 * ── WHY AN EMPTY QUERY NEVER REACHES THE STORE ──────────────────────────────
 * A cleared search box is the common case, not an error: the zero response is
 * answered here, without a query, so `counts` stay honestly zero instead of
 * "every row matched".
 */
export type SearchServiceShape = {
    readonly search: (
        userId: string,
        platformRole: string | null,
        input: SearchInput
    ) => Effect.Effect<SearchResponse, unknown, SearchRepository | DatabasePort>
}

class SearchServiceImpl implements SearchServiceShape {
    search(
        userId: string,
        platformRole: string | null,
        input: SearchInput
    ): ReturnType<SearchServiceShape['search']> {
        return Effect.gen(function* () {
            const query = normalizeQuery(input.q)
            if (query === '') return emptySearchResponse(query)

            const scope = scopeForCaller({
                userId,
                platformRole,
                organizationId: currentOrganizationId(),
            })
            const pattern = likeContainsPattern(query)
            const repository = yield* SearchRepository

            const [
                projectRows,
                serviceRows,
                releaseRows,
                databaseRows,
                domainRows,
                incidentRows,
                scheduleRows,
                previewRows,
                runbookRows,
                templateRows,
            ] = yield* Effect.all(
                [
                    repository.projects(scope, pattern),
                    repository.services(scope, pattern),
                    repository.releases(scope, pattern),
                    repository.databases(scope, pattern),
                    repository.domains(scope, pattern),
                    repository.incidents(scope, pattern),
                    repository.schedules(scope, pattern),
                    repository.previews(scope, pattern),
                    repository.runbooks(scope, pattern),
                    repository.templates(scope, pattern),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const candidates: SearchCandidate[] = [
                ...projectRows.map(toProjectCandidate),
                ...serviceRows.map(toServiceCandidate),
                ...releaseRows.map(toReleaseCandidate),
                ...databaseRows.map(toDatabaseCandidate),
                ...domainRows.map(toDomainCandidate),
                ...toIncidentCandidates(incidentRows),
                ...scheduleRows.map(toScheduleCandidate),
                ...previewRows.map(toPreviewCandidate),
                ...runbookRows.map(toRunbookCandidate),
                ...templateRows.map(toTemplateCandidate),
            ]
            return composeSearchResults({
                query,
                limitPerKind: clampLimitPerKind(input.limitPerKind),
                candidates,
                ...(input.kind === undefined ? {} : { kind: input.kind }),
                ...(input.projectId === undefined
                    ? {}
                    : { projectId: input.projectId }),
                ...(input.offset === undefined ? {} : { offset: input.offset }),
                ...(input.limit === undefined ? {} : { limit: input.limit }),
            })
        })
    }
}

export class SearchService extends Context.Service<
    SearchService,
    SearchServiceShape
>()('bff/SearchService') {
    static readonly live = SearchServiceImpl
}
