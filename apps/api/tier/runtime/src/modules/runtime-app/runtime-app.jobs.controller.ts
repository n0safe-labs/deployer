import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    runtimeDomainAppContract,
    type RuntimeScope,
} from '@deployer/runtime-app-contracts'

import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
    paramsOf,
    queryOf,
} from './runtime-app.g03.controller-helpers'
import {
    mapRuntimeAppG04Error,
    type G04ErrorBuilders,
} from './runtime-app.g04.errors'
import { RuntimeAppJobsService } from './runtime-app.jobs.service'

const JOBS_READ_SCOPES = [
    'jobs.read',
] as const satisfies readonly RuntimeScope[]
const JOBS_WRITE_SCOPES = [
    'jobs.write',
] as const satisfies readonly RuntimeScope[]

function bodyFieldsOf<T>(input: T): T {
    if (typeof input === 'object' && input !== null) {
        const record = input as Record<string, unknown>
        if (record.body !== undefined) return record.body as T
        const { params: _params, query: _query, ...rest } = record
        return rest as T
    }
    return input
}

function headerOf(context: unknown, name: string): string | null {
    if (context === null || typeof context !== 'object') return null
    const request: unknown = Reflect.get(context, 'request')
    if (request === null || typeof request !== 'object') return null
    const headers: unknown = Reflect.get(request, 'headers')
    if (headers === null || headers === undefined) return null
    if (typeof (headers as { get?: unknown }).get === 'function') {
        const value = (headers as { get(name: string): string | null }).get(
            name
        )
        return typeof value === 'string' && value.length > 0 ? value : null
    }
    return null
}

/** Runtime-app G04 jobs routes: enqueue/list/get/await/cancel. */
@Controller()
export class RuntimeAppJobsController {
    @Implement(runtimeDomainAppContract.jobsList)
    jobsList() {
        return procedure(runtimeDomainAppContract.jobsList)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    JOBS_READ_SCOPES
                )
                const service = yield* RuntimeAppJobsService
                const builders = errors as unknown as G04ErrorBuilders
                const query = queryOf(
                    input as never as Record<string, unknown>,
                    {} as Record<string, unknown>
                )
                return yield* service
                    .list(claims, query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.jobsGet)
    jobsGet() {
        return procedure(runtimeDomainAppContract.jobsGet)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    JOBS_READ_SCOPES
                )
                const service = yield* RuntimeAppJobsService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { jobId?: string } },
                    { jobId: '' }
                )
                return yield* service
                    .get(claims, params.jobId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.jobsCreate)
    jobsCreate() {
        return procedure(runtimeDomainAppContract.jobsCreate)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    JOBS_WRITE_SCOPES
                )
                const service = yield* RuntimeAppJobsService
                const builders = errors as unknown as G04ErrorBuilders
                const body = bodyFieldsOf(input)
                const idempotencyKey = headerOf(context, 'idempotency-key')
                return yield* service
                    .enqueue(claims, body, { idempotencyKey })
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.jobsAwait)
    jobsAwait() {
        return procedure(runtimeDomainAppContract.jobsAwait)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    JOBS_READ_SCOPES
                )
                const service = yield* RuntimeAppJobsService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { jobId?: string } },
                    { jobId: '' }
                )
                const body = bodyFieldsOf(input)
                return yield* service
                    .await(claims, params.jobId ?? '', body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.jobsCancel)
    jobsCancel() {
        return procedure(runtimeDomainAppContract.jobsCancel)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    JOBS_WRITE_SCOPES
                )
                const service = yield* RuntimeAppJobsService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { jobId?: string } },
                    { jobId: '' }
                )
                return yield* service
                    .cancel(claims, params.jobId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }
}
