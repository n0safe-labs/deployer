import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { withEventMeta } from '@orpc/server'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    runtimeDomainAppContract,
    type RuntimeLifecycleEvent,
    type RuntimeScope,
} from '@deployer/runtime-app-contracts'

import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
    queryOf,
} from './runtime-app.g03.controller-helpers'
import {
    mapRuntimeAppG04Error,
    type G04ErrorBuilders,
} from './runtime-app.g04.errors'
import {
    RuntimeAppEventsService,
    type LifecycleStreamItem,
} from './runtime-app.events.service'

const EVENTS_READ_SCOPES = [
    'events.read',
] as const satisfies readonly RuntimeScope[]
const EVENTS_PUBLISH_SCOPES = [
    'events.publish',
] as const satisfies readonly RuntimeScope[]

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

function lifecycleStream(
    items: AsyncIterableIterator<LifecycleStreamItem>
): AsyncGenerator<RuntimeLifecycleEvent> {
    return (async function* () {
        const iterator = items[Symbol.asyncIterator]()
        try {
            for (;;) {
                const step = await iterator.next()
                if (step.done === true) return
                yield withEventMeta(step.value.event, {
                    id: step.value.cursor,
                })
            }
        } finally {
            await iterator.return?.()
        }
    })()
}

/** Runtime-app G04 events routes: publish and lifecycle SSE stream. */
@Controller()
export class RuntimeAppEventsController {
    @Implement(runtimeDomainAppContract.eventsPublish)
    eventsPublish() {
        return procedure(runtimeDomainAppContract.eventsPublish)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    EVENTS_PUBLISH_SCOPES
                )
                const service = yield* RuntimeAppEventsService
                const builders = errors as unknown as G04ErrorBuilders
                const body = bodyOf(input)
                return yield* service
                    .publish(claims, body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.eventsLifecycle)
    eventsLifecycle() {
        return procedure(runtimeDomainAppContract.eventsLifecycle)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    EVENTS_READ_SCOPES
                )
                const service = yield* RuntimeAppEventsService
                const builders = errors as unknown as G04ErrorBuilders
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
                    .lifecycle(claims, {
                        ...query,
                        ...(after === undefined ? {} : { after }),
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG04Error(error, claims, builders)
                        )
                    )
                return lifecycleStream(items)
            })
    }
}
