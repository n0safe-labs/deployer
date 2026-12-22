import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { withEventMeta } from '@orpc/server'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    runtimeDomainAppContract,
    type RuntimeProcessLogLine,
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
import {
    RuntimeAppProcessesService,
    type ProcessLogStreamItem,
} from './runtime-app.processes.service'

const PROCESSES_READ_SCOPES = [
    'processes.read',
] as const satisfies readonly RuntimeScope[]
const PROCESSES_WRITE_SCOPES = [
    'processes.write',
] as const satisfies readonly RuntimeScope[]
const PROCESSES_EXEC_SCOPES = [
    'processes.exec',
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

function streamEvents(
    items: AsyncIterableIterator<ProcessLogStreamItem>
): AsyncGenerator<RuntimeProcessLogLine> {
    return (async function* () {
        const iterator = items[Symbol.asyncIterator]()
        try {
            for (;;) {
                const step = await iterator.next()
                if (step.done === true) return
                yield withEventMeta(step.value.line, {
                    id: step.value.cursor,
                })
            }
        } finally {
            await iterator.return?.()
        }
    })()
}

/** Runtime-app G04 process routes: child lifecycle, logs SSE, exec and tasks. */
@Controller()
export class RuntimeAppProcessesController {
    @Implement(runtimeDomainAppContract.processesList)
    processesList() {
        return procedure(runtimeDomainAppContract.processesList)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_READ_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                return yield* service
                    .listProcesses(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.processesGet)
    processesGet() {
        return procedure(runtimeDomainAppContract.processesGet)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_READ_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { processId?: string } },
                    { processId: '' }
                )
                return yield* service
                    .getProcess(claims, params.processId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.processesCreate)
    processesCreate() {
        return procedure(runtimeDomainAppContract.processesCreate)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_WRITE_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                const body = bodyOf(input)
                return yield* service
                    .createProcess(claims, body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.processesStop)
    processesStop() {
        return procedure(runtimeDomainAppContract.processesStop)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_WRITE_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { processId?: string } },
                    { processId: '' }
                )
                return yield* service
                    .stopProcess(claims, params.processId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.processesRestart)
    processesRestart() {
        return procedure(runtimeDomainAppContract.processesRestart)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_WRITE_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { processId?: string } },
                    { processId: '' }
                )
                return yield* service
                    .restartProcess(claims, params.processId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.processesPolicyGet)
    processesPolicyGet() {
        return procedure(runtimeDomainAppContract.processesPolicyGet)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_READ_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                return yield* service
                    .getPolicy(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.processesPolicyUpdate)
    processesPolicyUpdate() {
        return procedure(runtimeDomainAppContract.processesPolicyUpdate)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_WRITE_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                const body = bodyFieldsOf(input)
                return yield* service
                    .updatePolicy(claims, body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.processesStart)
    processesStart() {
        return procedure(runtimeDomainAppContract.processesStart)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_WRITE_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { processId?: string } },
                    { processId: '' }
                )
                return yield* service
                    .startProcess(claims, params.processId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.processesSignal)
    processesSignal() {
        return procedure(runtimeDomainAppContract.processesSignal)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_WRITE_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { processId?: string } },
                    { processId: '' }
                )
                const body = bodyFieldsOf(input)
                return yield* service
                    .signalProcess(claims, params.processId ?? '', body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.processesLogs)
    processesLogs() {
        return procedure(runtimeDomainAppContract.processesLogs)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_READ_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { processId?: string } },
                    { processId: '' }
                )
                const query = queryOf(
                    input as never as { query?: Record<string, unknown> },
                    {} as Record<string, unknown>
                )
                const after =
                    (typeof query.after === 'string'
                        ? query.after
                        : undefined) ??
                    headerOf(context, 'last-event-id') ??
                    undefined
                const items = yield* service
                    .logsStream(claims, params.processId ?? '', {
                        ...query,
                        ...(after === undefined ? {} : { after }),
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
                return streamEvents(items)
            })
    }

    @Implement(runtimeDomainAppContract.processesExec)
    processesExec() {
        return procedure(runtimeDomainAppContract.processesExec)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_EXEC_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                const body = bodyOf(input)
                return yield* service
                    .execProcess(claims, body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.processesTaskRun)
    processesTaskRun() {
        return procedure(runtimeDomainAppContract.processesTaskRun)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_WRITE_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                const body = bodyOf(input)
                return yield* service
                    .runTask(claims, body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.processesTaskGet)
    processesTaskGet() {
        return procedure(runtimeDomainAppContract.processesTaskGet)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    PROCESSES_READ_SCOPES
                )
                const service = yield* RuntimeAppProcessesService
                const builders = errors as unknown as G04ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { taskId?: string } },
                    { taskId: '' }
                )
                return yield* service
                    .getTask(claims, params.taskId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }
}
