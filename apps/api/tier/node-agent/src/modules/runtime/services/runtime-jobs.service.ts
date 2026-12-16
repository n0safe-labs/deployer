import { Context, Effect } from 'effect'

import {
    runtimeJobAwaitInputSchema,
    runtimeJobEnqueueInputSchema,
    runtimeJobIdParamsSchema,
    runtimeJobsListQuerySchema,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeJob,
    type RuntimeJobsList,
} from './runtime-domain-gateway.service'

export class RuntimeJobsInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeJobsInvalidArgumentError'
    }
}

export type RuntimeJobsServiceShape = {
    readonly list: (
        call: RuntimeDomainCall,
        query: unknown
    ) => Effect.Effect<
        RuntimeJobsList,
        RuntimeJobsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly get: (
        call: RuntimeDomainCall,
        jobId: unknown
    ) => Effect.Effect<
        RuntimeJob,
        RuntimeJobsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly create: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeJob,
        RuntimeJobsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly awaitJob: (
        call: RuntimeDomainCall,
        jobId: unknown,
        input: unknown
    ) => Effect.Effect<
        RuntimeJob,
        RuntimeJobsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly cancel: (
        call: RuntimeDomainCall,
        jobId: unknown
    ) => Effect.Effect<
        RuntimeJob,
        RuntimeJobsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

function parseJobId(jobId: unknown): string | RuntimeJobsInvalidArgumentError {
    const parsed = runtimeJobIdParamsSchema.safeParse({ jobId })
    return parsed.success
        ? parsed.data.jobId
        : new RuntimeJobsInvalidArgumentError(
              'invalid_job_id',
              'Job id is invalid'
          )
}

export class RuntimeJobsServiceImpl implements RuntimeJobsServiceShape {
    list(
        call: RuntimeDomainCall,
        query: unknown
    ): ReturnType<RuntimeJobsServiceShape['list']> {
        return Effect.gen(function* () {
            const parsed = runtimeJobsListQuerySchema.safeParse(query ?? {})
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeJobsInvalidArgumentError(
                        'invalid_query',
                        'Jobs list query is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.listJobs(call, parsed.data)
        })
    }

    get(
        call: RuntimeDomainCall,
        jobId: unknown
    ): ReturnType<RuntimeJobsServiceShape['get']> {
        return Effect.gen(function* () {
            const parsedJobId = parseJobId(jobId)
            if (parsedJobId instanceof RuntimeJobsInvalidArgumentError) {
                return yield* Effect.fail(parsedJobId)
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.getJob(call, parsedJobId)
        })
    }

    create(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeJobsServiceShape['create']> {
        return Effect.gen(function* () {
            const parsed = runtimeJobEnqueueInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeJobsInvalidArgumentError(
                        'invalid_create_input',
                        'Job create request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.createJob(call, parsed.data)
        })
    }

    awaitJob(
        call: RuntimeDomainCall,
        jobId: unknown,
        input: unknown
    ): ReturnType<RuntimeJobsServiceShape['awaitJob']> {
        return Effect.gen(function* () {
            const parsedJobId = parseJobId(jobId)
            if (parsedJobId instanceof RuntimeJobsInvalidArgumentError) {
                return yield* Effect.fail(parsedJobId)
            }
            const parsed = runtimeJobAwaitInputSchema.safeParse(input ?? {})
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeJobsInvalidArgumentError(
                        'invalid_await_input',
                        'Job await request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.awaitJob(call, parsedJobId, parsed.data)
        })
    }

    cancel(
        call: RuntimeDomainCall,
        jobId: unknown
    ): ReturnType<RuntimeJobsServiceShape['cancel']> {
        return Effect.gen(function* () {
            const parsedJobId = parseJobId(jobId)
            if (parsedJobId instanceof RuntimeJobsInvalidArgumentError) {
                return yield* Effect.fail(parsedJobId)
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.cancelJob(call, parsedJobId)
        })
    }
}

export class RuntimeJobsService extends Context.Service<
    RuntimeJobsService,
    RuntimeJobsServiceShape
>()('node-agent/RuntimeJobsService') {
    static readonly live = RuntimeJobsServiceImpl
}
