import { Context, Effect } from 'effect'

import {
    runtimeEventPublishInputSchema,
    runtimeLifecycleStreamQuerySchema,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeEventPublish,
    type RuntimeLifecycleEvent,
} from './runtime-domain-gateway.service'

export class RuntimeEventsInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeEventsInvalidArgumentError'
    }
}

export type RuntimeEventsServiceShape = {
    readonly publish: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeEventPublish,
        RuntimeEventsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly lifecycle: (
        call: RuntimeDomainCall,
        query: unknown
    ) => Effect.Effect<
        AsyncIterable<RuntimeLifecycleEvent>,
        RuntimeEventsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimeEventsServiceImpl implements RuntimeEventsServiceShape {
    publish(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeEventsServiceShape['publish']> {
        return Effect.gen(function* () {
            const parsed = runtimeEventPublishInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeEventsInvalidArgumentError(
                        'invalid_publish_input',
                        'Event publish request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.publishEvent(call, parsed.data)
        })
    }

    lifecycle(
        call: RuntimeDomainCall,
        query: unknown
    ): ReturnType<RuntimeEventsServiceShape['lifecycle']> {
        return Effect.gen(function* () {
            const parsed = runtimeLifecycleStreamQuerySchema.safeParse(
                query ?? {}
            )
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeEventsInvalidArgumentError(
                        'invalid_query',
                        'Event lifecycle query is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            const chunks = yield* gateway.watchLifecycleEvents(
                call,
                parsed.data
            )
            return (async function* (): AsyncGenerator<
                RuntimeLifecycleEvent,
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
}

export class RuntimeEventsService extends Context.Service<
    RuntimeEventsService,
    RuntimeEventsServiceShape
>()('node-agent/RuntimeEventsService') {
    static readonly live = RuntimeEventsServiceImpl
}
