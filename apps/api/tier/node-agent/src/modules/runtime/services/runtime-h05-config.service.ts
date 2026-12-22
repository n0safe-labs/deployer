import { Context, Effect } from 'effect'

import {
    runtimeConfigHistoryPageSchema,
    runtimeConfigWatchPollResponseSchema,
    runtimeFlagEvaluateBatchOutputSchema,
    runtimeFlagHistoryPageSchema,
    runtimeFlagWatchPollResponseSchema,
    type RuntimeConfigHistoryPage,
    type RuntimeConfigWatchPollResponse,
    type RuntimeFlagEvaluateBatchInput,
    type RuntimeFlagEvaluateBatchOutput,
    type RuntimeFlagHistoryPage,
    type RuntimeFlagWatchPollResponse,
} from '@deployer/runtime-app-contracts'

import {
    sanitizeConfigSnapshot,
    sanitizeConfigWatchEvent,
} from './runtime-config.service'
import {
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainError,
} from './runtime-domain-gateway.service'
import {
    RuntimeFlagsInvalidSubjectError,
    normalizeFlagSubject,
} from './runtime-flags.service'
import {
    RuntimeH05ConfigDomainPort,
    type RuntimeH05ConfigHistoryQuery,
    type RuntimeH05ConfigWatchPollQuery,
    type RuntimeH05FlagsHistoryQuery,
    type RuntimeH05FlagsWatchPollQuery,
} from './runtime-h05-config.domain-port'

import type { NodeState } from '../../node/services/node-state/node-state.service'

function normalizeSubjectEffect(
    raw: string | undefined | null
): Effect.Effect<string | null, RuntimeFlagsInvalidSubjectError> {
    return Effect.try({
        try: () => normalizeFlagSubject(raw),
        catch: (error) =>
            error instanceof RuntimeFlagsInvalidSubjectError
                ? error
                : new RuntimeFlagsInvalidSubjectError(),
    })
}

function invalidResponse(): RuntimeDomainUnavailableError {
    return new RuntimeDomainUnavailableError('runtime', 'invalid_response')
}

function parseEffect<T>(
    value: unknown,
    parse: (
        input: unknown
    ) =>
        | { readonly success: true; readonly data: T }
        | { readonly success: false }
): Effect.Effect<T, RuntimeDomainUnavailableError> {
    return Effect.suspend(() => {
        const parsed = parse(value)
        return parsed.success
            ? Effect.succeed(parsed.data)
            : Effect.fail(invalidResponse())
    })
}

export type RuntimeH05ConfigServiceShape = {
    readonly configHistory: (
        call: RuntimeDomainCall,
        query?: RuntimeH05ConfigHistoryQuery
    ) => Effect.Effect<
        RuntimeConfigHistoryPage,
        RuntimeDomainError,
        RuntimeH05ConfigDomainPort | NodeState
    >
    readonly configWatchPoll: (
        call: RuntimeDomainCall,
        query?: RuntimeH05ConfigWatchPollQuery
    ) => Effect.Effect<
        RuntimeConfigWatchPollResponse,
        RuntimeDomainError,
        RuntimeH05ConfigDomainPort | NodeState
    >
    readonly flagsHistory: (
        call: RuntimeDomainCall,
        query?: RuntimeH05FlagsHistoryQuery
    ) => Effect.Effect<
        RuntimeFlagHistoryPage,
        RuntimeDomainError | RuntimeFlagsInvalidSubjectError,
        RuntimeH05ConfigDomainPort | NodeState
    >
    readonly flagsWatchPoll: (
        call: RuntimeDomainCall,
        query?: RuntimeH05FlagsWatchPollQuery
    ) => Effect.Effect<
        RuntimeFlagWatchPollResponse,
        RuntimeDomainError | RuntimeFlagsInvalidSubjectError,
        RuntimeH05ConfigDomainPort | NodeState
    >
    readonly flagsEvaluateBatch: (
        call: RuntimeDomainCall,
        input: RuntimeFlagEvaluateBatchInput
    ) => Effect.Effect<
        RuntimeFlagEvaluateBatchOutput,
        RuntimeDomainError | RuntimeFlagsInvalidSubjectError,
        RuntimeH05ConfigDomainPort | NodeState
    >
}

export class RuntimeH05ConfigServiceImpl implements RuntimeH05ConfigServiceShape {
    configHistory(
        call: RuntimeDomainCall,
        query: RuntimeH05ConfigHistoryQuery = {}
    ): ReturnType<RuntimeH05ConfigServiceShape['configHistory']> {
        return Effect.gen(function* () {
            const port = yield* RuntimeH05ConfigDomainPort
            const result = yield* port.configHistory(call, query)
            const parsed = yield* parseEffect(result, (value) =>
                runtimeConfigHistoryPageSchema.safeParse(value)
            )
            return {
                ...parsed,
                events: parsed.events.map((event) => {
                    const sanitized = sanitizeConfigWatchEvent(event)
                    return {
                        ...event,
                        changedKeys: sanitized.changedKeys,
                        env: sanitized.env,
                        settings: sanitized.settings,
                        redactedKeys: sanitized.redactedKeys,
                    }
                }),
            }
        })
    }

    configWatchPoll(
        call: RuntimeDomainCall,
        query: RuntimeH05ConfigWatchPollQuery = {}
    ): ReturnType<RuntimeH05ConfigServiceShape['configWatchPoll']> {
        return Effect.gen(function* () {
            const port = yield* RuntimeH05ConfigDomainPort
            const result = yield* port.configWatchPoll(call, query)
            const parsed = yield* parseEffect(result, (value) =>
                runtimeConfigWatchPollResponseSchema.safeParse(value)
            )
            const event =
                parsed.event === undefined
                    ? undefined
                    : (() => {
                          const sanitized = sanitizeConfigWatchEvent(
                              parsed.event
                          )
                          return {
                              ...parsed.event,
                              changedKeys: sanitized.changedKeys,
                              env: sanitized.env,
                              settings: sanitized.settings,
                              redactedKeys: sanitized.redactedKeys,
                          }
                      })()
            return {
                ...parsed,
                ...(parsed.snapshot === undefined
                    ? {}
                    : { snapshot: sanitizeConfigSnapshot(parsed.snapshot) }),
                ...(event === undefined ? {} : { event }),
                ...(parsed.changedKeys === undefined
                    ? {}
                    : { changedKeys: [...parsed.changedKeys] }),
            }
        })
    }

    flagsHistory(
        call: RuntimeDomainCall,
        query: RuntimeH05FlagsHistoryQuery = {}
    ): ReturnType<RuntimeH05ConfigServiceShape['flagsHistory']> {
        return Effect.gen(function* () {
            const subject = yield* normalizeSubjectEffect(
                query.subjectId ?? call.subjectId
            )
            const port = yield* RuntimeH05ConfigDomainPort
            const raw: RuntimeH05FlagsHistoryQuery = {
                ...(query.after === undefined ? {} : { after: query.after }),
                ...(query.limit === undefined ? {} : { limit: query.limit }),
                ...(subject === null ? {} : { subjectId: subject }),
            }
            const rawResult = yield* port.flagsHistory(
                { ...call, subjectId: subject },
                raw
            )
            return yield* parseEffect(rawResult, (value) =>
                runtimeFlagHistoryPageSchema.safeParse(value)
            )
        })
    }

    flagsWatchPoll(
        call: RuntimeDomainCall,
        query: RuntimeH05FlagsWatchPollQuery = {}
    ): ReturnType<RuntimeH05ConfigServiceShape['flagsWatchPoll']> {
        return Effect.gen(function* () {
            const subject = yield* normalizeSubjectEffect(
                query.subjectId ?? call.subjectId
            )
            const port = yield* RuntimeH05ConfigDomainPort
            const raw: RuntimeH05FlagsWatchPollQuery = {
                ...(query.after === undefined ? {} : { after: query.after }),
                ...(query.waitMs === undefined ? {} : { waitMs: query.waitMs }),
                ...(subject === null ? {} : { subjectId: subject }),
                ...(query.ifNoneMatch === undefined
                    ? {}
                    : { ifNoneMatch: query.ifNoneMatch }),
                ...(query.ifModifiedSince === undefined
                    ? {}
                    : { ifModifiedSince: query.ifModifiedSince }),
            }
            const rawResult = yield* port.flagsWatchPoll(
                { ...call, subjectId: subject },
                raw
            )
            return yield* parseEffect(rawResult, (value) =>
                runtimeFlagWatchPollResponseSchema.safeParse(value)
            )
        })
    }

    flagsEvaluateBatch(
        call: RuntimeDomainCall,
        input: RuntimeFlagEvaluateBatchInput
    ): ReturnType<RuntimeH05ConfigServiceShape['flagsEvaluateBatch']> {
        return Effect.gen(function* () {
            const subject = yield* normalizeSubjectEffect(
                input.subjectId ?? call.subjectId
            )
            const port = yield* RuntimeH05ConfigDomainPort
            const body: RuntimeFlagEvaluateBatchInput = {
                items: input.items,
                ...(subject === null ? {} : { subjectId: subject }),
            }
            const rawResult = yield* port.flagsEvaluateBatch(
                { ...call, subjectId: subject },
                body
            )
            return yield* parseEffect(rawResult, (value) =>
                runtimeFlagEvaluateBatchOutputSchema.safeParse(value)
            )
        })
    }
}

export class RuntimeH05ConfigService extends Context.Service<
    RuntimeH05ConfigService,
    RuntimeH05ConfigServiceShape
>()('node-agent/RuntimeH05ConfigService') {
    static readonly live = RuntimeH05ConfigServiceImpl
}
