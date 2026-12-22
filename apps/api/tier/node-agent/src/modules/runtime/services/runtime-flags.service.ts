import { Context, Effect } from 'effect'

import {
    evaluateConditionalNotModified,
    etagMatchesIfNoneMatch,
    ifModifiedSinceMatches,
    parseHttpDate,
    runtimeFlagEvaluationSchema,
    runtimeFlagSnapshotSchema,
    runtimeFlagWatchEventSchema,
    type RuntimeFlagEvaluateInput,
    type RuntimeFlagEvaluation,
    type RuntimeFlagSnapshot,
    type RuntimeFlagWatchEvent,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeDomainGateway,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeDomainWatchChunk,
} from './runtime-domain-gateway.service'

import type { NodeState } from '../../node/services/node-state/node-state.service'

// eslint-disable-next-line no-control-regex -- matching ASCII control characters is the point
const SUBJECT_CONTROL_CHARS = /[\x00-\x1f\x7f]/u

export class RuntimeFlagsInvalidSubjectError extends Error {
    readonly code = 'INVALID_FLAG_SUBJECT' as const
    readonly reason = 'invalid_subject' as const

    constructor() {
        super('Flag subject id is invalid.')
        this.name = 'RuntimeFlagsInvalidSubjectError'
    }
}

export function normalizeFlagSubject(
    raw: string | undefined | null
): string | null {
    if (raw === undefined || raw === null) return null
    if (typeof raw !== 'string') throw new RuntimeFlagsInvalidSubjectError()
    const subject = raw.trim()
    if (subject === '') return null
    if (subject.length > 200 || SUBJECT_CONTROL_CHARS.test(subject)) {
        throw new RuntimeFlagsInvalidSubjectError()
    }
    return subject
}

/** Pure conditional-GET evaluation for flag heads (weak/list/* ETag + HTTP-date). */
export function flagsConditionalNotModified(input: {
    readonly etag: string
    readonly lastModified: Date | string
    readonly ifNoneMatch?: string | null
    readonly ifModifiedSince?: string | null
}): boolean {
    return evaluateConditionalNotModified(input)
}

export { etagMatchesIfNoneMatch, ifModifiedSinceMatches, parseHttpDate }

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

async function* parsedFlagWatchIterable(
    chunks: AsyncIterable<RuntimeDomainWatchChunk<RuntimeFlagWatchEvent>>
): AsyncIterable<RuntimeDomainWatchChunk<RuntimeFlagWatchEvent>> {
    for await (const chunk of chunks) {
        const parsed = runtimeFlagWatchEventSchema.safeParse(chunk.event)
        if (!parsed.success) {
            throw new RuntimeDomainUnavailableError(
                'runtime',
                'invalid_stream_frame'
            )
        }
        yield { cursor: chunk.cursor, event: parsed.data }
    }
}

export type RuntimeFlagsServiceShape = {
    readonly snapshot: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeFlagSnapshot,
        RuntimeDomainError | RuntimeFlagsInvalidSubjectError,
        RuntimeDomainGateway | NodeState
    >
    readonly evaluate: (
        call: RuntimeDomainCall,
        input: RuntimeFlagEvaluateInput
    ) => Effect.Effect<
        RuntimeFlagEvaluation,
        RuntimeDomainError | RuntimeFlagsInvalidSubjectError,
        RuntimeDomainGateway | NodeState
    >
    readonly watch: (
        call: RuntimeDomainCall,
        after?: string
    ) => Effect.Effect<
        AsyncIterable<RuntimeDomainWatchChunk<RuntimeFlagWatchEvent>>,
        RuntimeDomainError | RuntimeFlagsInvalidSubjectError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimeFlagsServiceImpl implements RuntimeFlagsServiceShape {
    snapshot(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeFlagsServiceShape['snapshot']> {
        return Effect.gen(function* () {
            const subject = yield* normalizeSubjectEffect(call.subjectId)
            const gateway = yield* RuntimeDomainGateway
            const result = yield* gateway.getFlags({
                ...call,
                subjectId: subject,
            })
            const parsed = runtimeFlagSnapshotSchema.safeParse(result)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'invalid_response'
                    )
                )
            }
            return parsed.data
        })
    }

    evaluate(
        call: RuntimeDomainCall,
        input: RuntimeFlagEvaluateInput
    ): ReturnType<RuntimeFlagsServiceShape['evaluate']> {
        return Effect.gen(function* () {
            const rawSubject = input.subjectId ?? call.subjectId
            const subject = yield* normalizeSubjectEffect(rawSubject)
            const gateway = yield* RuntimeDomainGateway
            const nextInput: RuntimeFlagEvaluateInput = {
                key: input.key,
                fallback: input.fallback,
                ...(subject === null ? {} : { subjectId: subject }),
            }
            const result = yield* gateway.evaluateFlag(
                { ...call, subjectId: subject },
                nextInput
            )
            const parsed = runtimeFlagEvaluationSchema.safeParse(result)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'invalid_response'
                    )
                )
            }
            return parsed.data
        })
    }

    watch(
        call: RuntimeDomainCall,
        after?: string
    ): ReturnType<RuntimeFlagsServiceShape['watch']> {
        return Effect.gen(function* () {
            const subject = yield* normalizeSubjectEffect(call.subjectId)
            const gateway = yield* RuntimeDomainGateway
            const chunks = yield* gateway.watchFlags(
                { ...call, subjectId: subject },
                after
            )
            return parsedFlagWatchIterable(chunks)
        })
    }
}

export class RuntimeFlagsService extends Context.Service<
    RuntimeFlagsService,
    RuntimeFlagsServiceShape
>()('node-agent/RuntimeFlagsService') {
    static readonly live = RuntimeFlagsServiceImpl
}
