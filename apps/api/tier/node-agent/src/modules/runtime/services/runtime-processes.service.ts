import { Context, Effect } from 'effect'

import {
    runtimeProcessCreateInputSchema,
    runtimeProcessExecInputSchema,
    runtimeProcessIdParamsSchema,
    runtimeProcessLogsQuerySchema,
    runtimeProcessPolicyUpdateInputSchema,
    runtimeProcessSignalSchema,
    runtimeProcessTaskIdParamsSchema,
    runtimeProcessTaskInputSchema,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeProcess,
    type RuntimeProcessExec,
    type RuntimeProcessList,
    type RuntimeProcessLogLine,
    type RuntimeProcessPolicy,
    type RuntimeProcessTask,
} from './runtime-domain-gateway.service'

export class RuntimeProcessesInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeProcessesInvalidArgumentError'
    }
}

export type RuntimeProcessesServiceShape = {
    readonly list: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeProcessList,
        RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly get: (
        call: RuntimeDomainCall,
        processId: unknown
    ) => Effect.Effect<
        RuntimeProcess,
        RuntimeProcessesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly create: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeProcess,
        RuntimeProcessesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly stop: (
        call: RuntimeDomainCall,
        processId: unknown
    ) => Effect.Effect<
        RuntimeProcess,
        RuntimeProcessesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly restart: (
        call: RuntimeDomainCall,
        processId: unknown
    ) => Effect.Effect<
        RuntimeProcess,
        RuntimeProcessesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly policyGet: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeProcessPolicy,
        RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly policyUpdate: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeProcessPolicy,
        RuntimeProcessesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly start: (
        call: RuntimeDomainCall,
        processId: unknown
    ) => Effect.Effect<
        RuntimeProcess,
        RuntimeProcessesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly signal: (
        call: RuntimeDomainCall,
        processId: unknown,
        input: unknown
    ) => Effect.Effect<
        RuntimeProcess,
        RuntimeProcessesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly logs: (
        call: RuntimeDomainCall,
        processId: unknown,
        query: unknown
    ) => Effect.Effect<
        AsyncIterable<RuntimeProcessLogLine>,
        RuntimeProcessesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly exec: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeProcessExec,
        RuntimeProcessesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly taskRun: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeProcessTask,
        RuntimeProcessesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly taskGet: (
        call: RuntimeDomainCall,
        taskId: unknown
    ) => Effect.Effect<
        RuntimeProcessTask,
        RuntimeProcessesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

function parseProcessId(
    processId: unknown
): string | RuntimeProcessesInvalidArgumentError {
    const parsed = runtimeProcessIdParamsSchema.safeParse({ processId })
    return parsed.success
        ? parsed.data.processId
        : new RuntimeProcessesInvalidArgumentError(
              'invalid_process_id',
              'Process id is invalid'
          )
}

export class RuntimeProcessesServiceImpl implements RuntimeProcessesServiceShape {
    list(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeProcessesServiceShape['list']> {
        return Effect.gen(function* () {
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.listProcesses(call)
        })
    }

    get(
        call: RuntimeDomainCall,
        processId: unknown
    ): ReturnType<RuntimeProcessesServiceShape['get']> {
        return Effect.gen(function* () {
            const parsedProcessId = parseProcessId(processId)
            if (
                parsedProcessId instanceof RuntimeProcessesInvalidArgumentError
            ) {
                return yield* Effect.fail(parsedProcessId)
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.getProcess(call, parsedProcessId)
        })
    }

    create(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeProcessesServiceShape['create']> {
        return Effect.gen(function* () {
            const parsed = runtimeProcessCreateInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeProcessesInvalidArgumentError(
                        'invalid_process_input',
                        'Process create request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.createProcess(call, parsed.data)
        })
    }

    stop(
        call: RuntimeDomainCall,
        processId: unknown
    ): ReturnType<RuntimeProcessesServiceShape['stop']> {
        return Effect.gen(function* () {
            const parsedProcessId = parseProcessId(processId)
            if (
                parsedProcessId instanceof RuntimeProcessesInvalidArgumentError
            ) {
                return yield* Effect.fail(parsedProcessId)
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.stopProcess(call, parsedProcessId)
        })
    }

    restart(
        call: RuntimeDomainCall,
        processId: unknown
    ): ReturnType<RuntimeProcessesServiceShape['restart']> {
        return Effect.gen(function* () {
            const parsedProcessId = parseProcessId(processId)
            if (
                parsedProcessId instanceof RuntimeProcessesInvalidArgumentError
            ) {
                return yield* Effect.fail(parsedProcessId)
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.restartProcess(call, parsedProcessId)
        })
    }

    policyGet(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeProcessesServiceShape['policyGet']> {
        return Effect.gen(function* () {
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.getProcessPolicy(call)
        })
    }

    policyUpdate(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeProcessesServiceShape['policyUpdate']> {
        return Effect.gen(function* () {
            const parsed =
                runtimeProcessPolicyUpdateInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeProcessesInvalidArgumentError(
                        'invalid_policy_input',
                        'Process policy update request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.updateProcessPolicy(call, parsed.data)
        })
    }

    start(
        call: RuntimeDomainCall,
        processId: unknown
    ): ReturnType<RuntimeProcessesServiceShape['start']> {
        return Effect.gen(function* () {
            const parsedProcessId = parseProcessId(processId)
            if (
                parsedProcessId instanceof RuntimeProcessesInvalidArgumentError
            ) {
                return yield* Effect.fail(parsedProcessId)
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.startProcess(call, parsedProcessId)
        })
    }

    signal(
        call: RuntimeDomainCall,
        processId: unknown,
        input: unknown
    ): ReturnType<RuntimeProcessesServiceShape['signal']> {
        return Effect.gen(function* () {
            const parsedProcessId = parseProcessId(processId)
            if (
                parsedProcessId instanceof RuntimeProcessesInvalidArgumentError
            ) {
                return yield* Effect.fail(parsedProcessId)
            }
            const parsedSignal = runtimeProcessSignalSchema.safeParse(input)
            if (!parsedSignal.success) {
                return yield* Effect.fail(
                    new RuntimeProcessesInvalidArgumentError(
                        'invalid_signal',
                        'Process signal request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.signalProcess(
                call,
                parsedProcessId,
                parsedSignal.data
            )
        })
    }

    logs(
        call: RuntimeDomainCall,
        processId: unknown,
        query: unknown
    ): ReturnType<RuntimeProcessesServiceShape['logs']> {
        return Effect.gen(function* () {
            const parsedProcessId = parseProcessId(processId)
            if (
                parsedProcessId instanceof RuntimeProcessesInvalidArgumentError
            ) {
                return yield* Effect.fail(parsedProcessId)
            }
            const parsedQuery = runtimeProcessLogsQuerySchema.safeParse(
                query ?? {}
            )
            if (!parsedQuery.success) {
                return yield* Effect.fail(
                    new RuntimeProcessesInvalidArgumentError(
                        'invalid_query',
                        'Process logs query is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            const chunks = yield* gateway.watchProcessLogs(
                call,
                parsedProcessId,
                parsedQuery.data
            )
            return (async function* (): AsyncGenerator<
                RuntimeProcessLogLine,
                void,
                undefined
            > {
                const iterator = chunks[Symbol.asyncIterator]()
                try {
                    for (;;) {
                        const step = await iterator.next()
                        if (step.done === true) return
                        yield step.value.event
                    }
                } finally {
                    await iterator.return?.()
                }
            })()
        })
    }

    exec(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeProcessesServiceShape['exec']> {
        return Effect.gen(function* () {
            const parsed = runtimeProcessExecInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeProcessesInvalidArgumentError(
                        'invalid_exec_input',
                        'Process exec request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.execProcess(call, parsed.data)
        })
    }

    taskRun(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeProcessesServiceShape['taskRun']> {
        return Effect.gen(function* () {
            const parsed = runtimeProcessTaskInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeProcessesInvalidArgumentError(
                        'invalid_task_input',
                        'Process task request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.runProcessTask(call, parsed.data)
        })
    }

    taskGet(
        call: RuntimeDomainCall,
        taskId: unknown
    ): ReturnType<RuntimeProcessesServiceShape['taskGet']> {
        return Effect.gen(function* () {
            const parsed = runtimeProcessTaskIdParamsSchema.safeParse({
                taskId,
            })
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeProcessesInvalidArgumentError(
                        'invalid_task_id',
                        'Process task id is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.getProcessTask(call, parsed.data.taskId)
        })
    }
}

export class RuntimeProcessesService extends Context.Service<
    RuntimeProcessesService,
    RuntimeProcessesServiceShape
>()('node-agent/RuntimeProcessesService') {
    static readonly live = RuntimeProcessesServiceImpl
}
