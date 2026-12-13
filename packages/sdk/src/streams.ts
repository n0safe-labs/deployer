import { getOpenAPIMeta } from '@orpc/openapi'

import {
    releaseLogStreamContract,
    serviceObservabilityLogsStreamContract,
    serviceObservabilityMetricsStreamContract,
} from '@deployer/bff-contracts'

import {
    DeployerInvalidResponseError,
    DeployerStreamError,
    isDeployerError,
} from './transport/errors'
import { appendQuery, joinUrl, requestHeaders } from './transport/http'
import { openSse, streamErrorFromFrame } from './transport/sse'

import type { FetchLike } from './transport/http'
import type {
    ReleaseLogLine,
    ServiceLogLine,
    ServiceMetricSample,
} from './types/types'

/** One decoded stream event, with the SSE id when the server sent one. */
export type StreamEvent<T> = {
    readonly id?: string
    readonly data: T
}

export type StreamCommonOptions<T> = {
    /** Abort the HTTP request and stop reading. */
    readonly signal?: AbortSignal
    /**
     * Resume after this event id. Sent as the SSE `Last-Event-ID` header, so a
     * dropped release-log connection continues after the last line the caller
     * processed instead of replaying the whole tail.
     */
    readonly lastEventId?: string
    /** Observe every decoded event, including its id. */
    readonly onEvent?: (event: StreamEvent<T>) => void
    /** Observe the newest SSE id, e.g. to store it before reconnecting. */
    readonly onEventId?: (id: string) => void
}

export type ReleaseLogsStreamOptions = StreamCommonOptions<ReleaseLogLine> & {
    readonly level?: ReleaseLogLine['level']
    readonly phase?: string
    /**
     * The contract's own resume spelling. Equivalent to `lastEventId` for a
     * client that reconnects on its own; `lastEventId` takes the header path.
     */
    readonly afterId?: string
}

export type ServiceLogsStreamOptions = StreamCommonOptions<ServiceLogLine> & {
    /** Container names or ids to narrow the tail; absent means every container. */
    readonly containers?: readonly string[]
}

export type ServiceMetricsStreamOptions =
    StreamCommonOptions<ServiceMetricSample>

export type DeployerStreams = {
    /**
     * The live tail of one release's log over SSE.
     *
     * Each event carries the log row id as its SSE id. Pass it back as
     * `lastEventId` to resume after the last line received.
     */
    releaseLogs(
        releaseId: string,
        options?: ReleaseLogsStreamOptions
    ): AsyncIterable<ReleaseLogLine>

    /** Every selected container's live output, merged as it arrives. */
    serviceLogs(
        serviceId: string,
        options?: ServiceLogsStreamOptions
    ): AsyncIterable<ServiceLogLine>

    /** Live container metric samples for a service. */
    serviceMetrics(
        serviceId: string,
        options?: ServiceMetricsStreamOptions
    ): AsyncIterable<ServiceMetricSample>
}

export type StreamFactoryOptions = {
    readonly baseUrl: string
    readonly token: string
    readonly fetch: FetchLike
    readonly headers?: Readonly<Record<string, string>> | undefined
}

type ProcedureWithPath = Parameters<typeof getOpenAPIMeta>[0]

/**
 * The procedure's OpenAPI path comes FROM the contract, not a string hand-
 * copied into the SDK, so a route move is a compile-time/runtime change here
 * instead of a silent 404.
 */
function streamPath(procedure: ProcedureWithPath): string {
    const meta = getOpenAPIMeta(procedure)
    if (typeof meta?.path !== 'string') {
        throw new TypeError(
            'The contract procedure has no OpenAPI path; the SDK cannot stream it.'
        )
    }
    return meta.path
}

function fillPath(
    path: string,
    params: Readonly<Record<string, string>>
): string {
    return path.replace(
        /\{([^}]+)\}|:([A-Za-z0-9_]+)/gu,
        (
            _match: string,
            braced: string | undefined,
            named: string | undefined
        ) => {
            const key = braced ?? named ?? ''
            const value = params[key]
            if (value === undefined) {
                throw new TypeError(
                    `The contract path needs the "${key}" parameter.`
                )
            }
            return encodeURIComponent(value)
        }
    )
}

function procedureUrl(
    procedure: ProcedureWithPath,
    params: Readonly<Record<string, string>>,
    query: Readonly<
        Record<
            string,
            string | number | boolean | readonly string[] | undefined
        >
    >,
    baseUrl: string
): string {
    return appendQuery(
        joinUrl(baseUrl, fillPath(streamPath(procedure), params)),
        query
    )
}

async function* streamMessages<T>(
    factory: StreamFactoryOptions,
    procedure: ProcedureWithPath,
    procedureName: readonly string[],
    params: Readonly<Record<string, string>>,
    query: Readonly<
        Record<
            string,
            string | number | boolean | readonly string[] | undefined
        >
    >,
    options: StreamCommonOptions<T>
): AsyncGenerator<T, void, undefined> {
    const url = procedureUrl(procedure, params, query, factory.baseUrl)
    const headers = {
        ...requestHeaders(factory.token, factory.headers, 'text/event-stream'),
        ...(options.lastEventId === undefined
            ? {}
            : { 'last-event-id': options.lastEventId }),
    }

    try {
        for await (const frame of openSse({
            url,
            headers,
            signal: options.signal,
            fetch: factory.fetch,
            token: factory.token,
            procedure: procedureName,
        })) {
            if (frame.id !== undefined) options.onEventId?.(frame.id)

            if (frame.event === 'close') return
            if (frame.event === 'error') {
                throw streamErrorFromFrame(frame, {
                    token: factory.token,
                    procedure: procedureName,
                })
            }
            if (frame.event !== 'message' || frame.data.trim() === '') {
                continue
            }

            let data: T
            try {
                data = JSON.parse(frame.data) as T
            } catch {
                throw new DeployerInvalidResponseError(
                    `The Deployer API sent a stream event the SDK could not read for ${procedureName.join('.')}.`
                )
            }

            const event: StreamEvent<T> = {
                ...(frame.id === undefined ? {} : { id: frame.id }),
                data,
            }
            options.onEvent?.(event)
            yield data
        }
    } catch (error) {
        if (isDeployerError(error)) throw error
        throw new DeployerStreamError({
            message: `The Deployer API stream failed for ${procedureName.join('.')}.`,
        })
    }
}

/** Build the streaming surface bound to one client's transport settings. */
export function createDeployerStreams(
    factory: StreamFactoryOptions
): DeployerStreams {
    return {
        releaseLogs(releaseId, options = {}) {
            return streamMessages(
                factory,
                releaseLogStreamContract,
                ['releases', 'logStream'],
                { id: releaseId },
                {
                    level: options.level,
                    phase: options.phase,
                    afterId: options.afterId,
                },
                options
            )
        },
        serviceLogs(serviceId, options = {}) {
            return streamMessages(
                factory,
                serviceObservabilityLogsStreamContract,
                ['serviceObservability', 'logsStream'],
                { serviceId },
                { containers: options.containers },
                options
            )
        },
        serviceMetrics(serviceId, options = {}) {
            return streamMessages(
                factory,
                serviceObservabilityMetricsStreamContract,
                ['serviceObservability', 'metricsStream'],
                { serviceId },
                {},
                options
            )
        },
    }
}
