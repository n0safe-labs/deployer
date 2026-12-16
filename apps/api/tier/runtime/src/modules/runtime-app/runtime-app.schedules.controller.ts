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
import { RuntimeAppSchedulesService } from './runtime-app.schedules.service'

const SCHEDULES_READ_SCOPES = [
    'schedules.read',
] as const satisfies readonly RuntimeScope[]
const SCHEDULES_MANAGE_SCOPES = [
    'schedules.manage',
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

/** Runtime-app G04 schedule routes. */
@Controller()
export class RuntimeAppSchedulesController {
    @Implement(runtimeDomainAppContract.schedulesList)
    schedulesList() {
        return procedure(runtimeDomainAppContract.schedulesList)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SCHEDULES_READ_SCOPES
                )
                const service = yield* RuntimeAppSchedulesService
                const builders = errors as unknown as G04ErrorBuilders
                return yield* service
                    .list(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.schedulesGet)
    schedulesGet() {
        return procedure(runtimeDomainAppContract.schedulesGet)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SCHEDULES_READ_SCOPES
                )
                const service = yield* RuntimeAppSchedulesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { scheduleId?: string } },
                    { scheduleId: '' }
                )
                return yield* service
                    .get(claims, params.scheduleId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.schedulesCreate)
    schedulesCreate() {
        return procedure(runtimeDomainAppContract.schedulesCreate)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SCHEDULES_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppSchedulesService
                const builders = errors as unknown as G04ErrorBuilders
                const body = bodyFieldsOf(input)
                return yield* service
                    .create(claims, body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.schedulesUpdate)
    schedulesUpdate() {
        return procedure(runtimeDomainAppContract.schedulesUpdate)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SCHEDULES_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppSchedulesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { scheduleId?: string } },
                    { scheduleId: '' }
                )
                const body = bodyFieldsOf(input)
                return yield* service
                    .update(claims, params.scheduleId ?? '', body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.schedulesDelete)
    schedulesDelete() {
        return procedure(runtimeDomainAppContract.schedulesDelete)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SCHEDULES_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppSchedulesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { scheduleId?: string } },
                    { scheduleId: '' }
                )
                return yield* service
                    .delete(claims, params.scheduleId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.schedulesPause)
    schedulesPause() {
        return procedure(runtimeDomainAppContract.schedulesPause)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SCHEDULES_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppSchedulesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { scheduleId?: string } },
                    { scheduleId: '' }
                )
                const body = bodyFieldsOf(input)
                return yield* service
                    .pause(claims, params.scheduleId ?? '', body ?? {})
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.schedulesResume)
    schedulesResume() {
        return procedure(runtimeDomainAppContract.schedulesResume)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SCHEDULES_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppSchedulesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { scheduleId?: string } },
                    { scheduleId: '' }
                )
                const body = bodyFieldsOf(input)
                return yield* service
                    .resume(claims, params.scheduleId ?? '', body ?? {})
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.schedulesRunNow)
    schedulesRunNow() {
        return procedure(runtimeDomainAppContract.schedulesRunNow)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SCHEDULES_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppSchedulesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { scheduleId?: string } },
                    { scheduleId: '' }
                )
                const body = bodyFieldsOf(input)
                return yield* service
                    .runNow(claims, params.scheduleId ?? '', body ?? {})
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.schedulesRuns)
    schedulesRuns() {
        return procedure(runtimeDomainAppContract.schedulesRuns)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SCHEDULES_READ_SCOPES
                )
                const service = yield* RuntimeAppSchedulesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { scheduleId?: string } },
                    { scheduleId: '' }
                )
                const query = queryOf(
                    input as never as { query?: Record<string, unknown> },
                    {} as Record<string, unknown>
                )
                return yield* service
                    .runs(claims, params.scheduleId ?? '', query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.schedulesRunGet)
    schedulesRunGet() {
        return procedure(runtimeDomainAppContract.schedulesRunGet)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SCHEDULES_READ_SCOPES
                )
                const service = yield* RuntimeAppSchedulesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as {
                        params?: { scheduleId?: string; runId?: string }
                    },
                    { scheduleId: '', runId: '' }
                )
                return yield* service
                    .getRun(claims, params.scheduleId ?? '', params.runId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }
}
