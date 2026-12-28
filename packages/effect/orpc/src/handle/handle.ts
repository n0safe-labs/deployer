import { ORPCError } from '@orpc/client'
import { Cause, Effect } from 'effect'

import { Correlation } from '@n0safe-labs/effect-core'
import type { DomainError } from '@n0safe-labs/effect-core'

import { catchDomainErrors } from '../map-domain-error/map-domain-error'

/** Observer for the full cause of a defect; the wire only ever sees the correlation id. */
export type DefectLogger = (
    cause: Cause.Cause<unknown>,
    correlationId: string
) => void

/**
 * The handler boundary: domain errors become oRPC errors, defects and unexpected failures become
 * `INTERNAL_SERVER_ERROR` carrying only the correlation id, and the full cause goes to `onDefect`.
 * Interruption is left alone so oRPC turns it into the abort.
 */
export type HandleOptions = {
    /**
     * Let a typed failure that is not a domain error propagate unchanged instead of answering it as
     * `INTERNAL_SERVER_ERROR`. For services still calling Promise-based collaborators that refuse with
     * their own error classes (Nest exceptions, platform errors): the host's interceptors translate
     * those. Defects are still hidden behind the correlation id.
     */
    readonly passThroughFailures?: boolean
    /**
     * Where a domain error's server-side `cause` is reported. The wire never carries it; without this
     * a failing dependency (`HealthCheckFailed` with a registry error) leaves no trace at all.
     * Defaults to one structured line (`domain.failure`) with a sanitized, bounded cause chain:
     * expected downstream auth failures (401/UNAUTHORIZED/expired system-actor claim) log at
     * `console.warn`, everything else at `console.error`; any stack goes to `console.debug` only.
     */
    readonly onDomainCause?: (
        cause: unknown,
        tag: string,
        correlationId: string
    ) => void
    /**
     * Every typed refusal the boundary answers, for the audit trail (`SEC-068`).
     *
     * The wire gets an oRPC error either way; this is where a DENIAL becomes a record ("who tried what, and was
     * refused"). Synchronous and fire-and-forget: an audit write must never change the answer.
     */
    readonly onDomainFailure?: (
        error: DomainError,
        correlationId: string
    ) => void
}

const MAX_CAUSE_HOPS = 6
const MAX_MESSAGE_LENGTH = 300
const MAX_LABEL_LENGTH = 120

/** Safe, bounded view of one link in a cause chain; never carries the raw error object. */
export type CauseLink = {
    readonly name?: string
    readonly message?: string
    readonly code?: string | number
    readonly status?: string | number
    readonly statusCode?: string | number
    readonly constraint?: string
    readonly table?: string
}

const collapse = (value: string): string => value.replace(/\s+/g, ' ').trim()

const isSensitiveMessage = (message: string): boolean =>
    /^failed query:/i.test(message) || /params:/i.test(message)

const safeText = (
    value: unknown,
    maxLength = MAX_MESSAGE_LENGTH
): string | undefined => {
    if (typeof value !== 'string') return undefined
    const text = collapse(value)
    if (text.length === 0 || isSensitiveMessage(text)) return undefined
    return text.slice(0, maxLength)
}

const safeScalar = (value: unknown): string | number | undefined => {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : undefined
    }
    if (typeof value === 'string') {
        const text = collapse(value)
        return text.length === 0 ? undefined : text.slice(0, MAX_LABEL_LENGTH)
    }
    return undefined
}

const read = (value: object, key: string): unknown => {
    try {
        return (value as Record<string, unknown>)[key]
    } catch {
        return undefined
    }
}

const readCall = (value: object, key: string): unknown => {
    try {
        const candidate = (value as Record<string, unknown>)[key]
        return typeof candidate === 'function' ? candidate.call(value) : undefined
    } catch {
        return undefined
    }
}

const nextCauseLinks = (value: object): readonly unknown[] => {
    const links: unknown[] = []
    const add = (candidate: unknown): void => {
        if (candidate !== undefined && candidate !== null) links.push(candidate)
    }
    add(read(value, 'cause'))
    add(read(value, 'reason'))
    const tag = read(value, '_tag')
    if (tag === 'Fail') add(read(value, 'error'))
    if (tag === 'Die') add(read(value, 'defect'))
    const reasons = read(value, 'reasons')
    if (Array.isArray(reasons)) {
        for (const reason of reasons) add(reason)
    }
    return links
}

/**
 * Bounded, cycle-safe summary of an error cause chain for structured logs. Only lexical fields
 * are copied: raw error objects, headers, cookies and request bodies are never spread or serialized.
 */
export const describeCause = (
    input: unknown,
    maxHops = MAX_CAUSE_HOPS
): readonly CauseLink[] => {
    const links: CauseLink[] = []
    const seen = new Set<object>()
    const queue: unknown[] = [input]
    let hops = 0

    while (queue.length > 0 && hops < maxHops) {
        const current = queue.shift()
        hops += 1
        if (typeof current === 'string') {
            const message = safeText(current)
            if (message !== undefined) links.push({ message })
            continue
        }
        if (typeof current !== 'object' || current === null) continue
        if (seen.has(current)) continue
        seen.add(current)

        const link: {
            name?: string
            message?: string
            code?: string | number
            status?: string | number
            statusCode?: string | number
            constraint?: string
            table?: string
        } = {}

        const name =
            safeText(read(current, 'name'), MAX_LABEL_LENGTH) ??
            safeText(read(current, '_tag'), MAX_LABEL_LENGTH)
        if (name !== undefined) link.name = name

        const rawMessage = read(current, 'message')
        const message =
            typeof rawMessage === 'string'
                ? safeText(rawMessage)
                : safeText(readCall(current, 'publicMessage'))
        if (message !== undefined) link.message = message

        const code = safeScalar(read(current, 'code'))
        if (code !== undefined) link.code = code
        const status = safeScalar(read(current, 'status'))
        if (status !== undefined) link.status = status
        const statusCode = safeScalar(read(current, 'statusCode'))
        if (statusCode !== undefined) link.statusCode = statusCode
        const constraint = safeText(read(current, 'constraint'), MAX_LABEL_LENGTH)
        if (constraint !== undefined) link.constraint = constraint
        const table = safeText(read(current, 'table'), MAX_LABEL_LENGTH)
        if (table !== undefined) link.table = table

        if (Object.keys(link).length > 0) links.push(link)
        for (const candidate of nextCauseLinks(current)) queue.push(candidate)
    }
    return links
}

const looksLikeExpectedDownstreamText = (value: unknown): boolean => {
    const text = safeText(value)
    if (text === undefined) return false
    return /unauthoriz|unauthenticated|\b401\b|invalid or expired system actor claim/i.test(
        text
    )
}

const isUnauthorizedCode = (value: unknown): boolean =>
    typeof value === 'string' && value.trim().toUpperCase() === 'UNAUTHORIZED'

const is401 = (value: unknown): boolean => value === 401 || value === '401'

/**
 * Whether a domain cause chain is an expected downstream refusal or storage
 * failure (a 401/UNAUTHORIZED, an invalid/expired system-actor claim, or a
 * `StorageFailure`) that should be reported at WARN rather than ERROR. Pure and
 * bounded like `describeCause`: it walks `cause`/`reason`/Effect Fail/Die links
 * without serializing raw objects, headers or cookies.
 */
export const isExpectedDownstreamCause = (
    input: unknown,
    tag?: string,
    maxHops = MAX_CAUSE_HOPS
): boolean => {
    if (tag === 'StorageFailure') return true
    if (tag !== undefined && looksLikeExpectedDownstreamText(tag)) return true
    const seen = new Set<object>()
    const queue: unknown[] = [input]
    let hops = 0

    while (queue.length > 0 && hops < maxHops) {
        const current = queue.shift()
        hops += 1
        if (typeof current === 'string') {
            if (looksLikeExpectedDownstreamText(current)) return true
            continue
        }
        if (typeof current !== 'object' || current === null) continue
        if (seen.has(current)) continue
        seen.add(current)

        if (
            current instanceof ORPCError &&
            (isUnauthorizedCode(read(current, 'code')) ||
                is401(read(current, 'status')) ||
                is401(read(current, 'statusCode')))
        ) {
            return true
        }
        if (
            isUnauthorizedCode(safeScalar(read(current, 'code'))) ||
            is401(read(current, 'status')) ||
            is401(read(current, 'statusCode')) ||
            looksLikeExpectedDownstreamText(read(current, 'message')) ||
            looksLikeExpectedDownstreamText(
                readCall(current, 'publicMessage')
            )
        ) {
            return true
        }
        const rawTag = safeText(read(current, '_tag'), MAX_LABEL_LENGTH)
        if (rawTag === 'StorageFailure') return true
        const name =
            safeText(read(current, 'name'), MAX_LABEL_LENGTH) ?? rawTag
        if (looksLikeExpectedDownstreamText(name)) return true

        for (const candidate of nextCauseLinks(current)) queue.push(candidate)
    }
    return false
}

const findStack = (
    input: unknown,
    maxHops = MAX_CAUSE_HOPS
): string | undefined => {
    const seen = new Set<object>()
    const queue: unknown[] = [input]
    let hops = 0

    while (queue.length > 0 && hops < maxHops) {
        const current = queue.shift()
        hops += 1
        if (typeof current !== 'object' || current === null) continue
        if (seen.has(current)) continue
        seen.add(current)
        if (current instanceof Error) {
            const stack = read(current, 'stack')
            if (typeof stack === 'string' && stack.length > 0) return stack
        }
        for (const candidate of nextCauseLinks(current)) queue.push(candidate)
    }
    return undefined
}

const logDomainCause = (
    cause: unknown,
    tag: string,
    correlationId: string
): void => {
    const expected = isExpectedDownstreamCause(cause, tag)
    const level = expected ? 'warn' : 'error'
    const line = JSON.stringify({
        ts: new Date().toISOString(),
        level,
        event: 'domain.failure',
        code: tag,
        correlationId,
        cause: describeCause(cause),
    })
    if (expected) console.warn(line)
    else console.error(line)
    const stack = findStack(cause)
    if (stack !== undefined) console.debug(stack)
}

const safeFailureMessage = (cause: unknown): string => {
    if (typeof cause === 'string') return safeText(cause) ?? 'redacted'
    if (typeof cause === 'object' && cause !== null) {
        const message = safeText(read(cause, 'message'))
        if (message !== undefined) return message
    }
    return 'unknown error'
}

const reportDomainCause = (
    error: DomainError,
    correlationId: string,
    options: HandleOptions
): void => {
    const cause = (error as { readonly cause?: unknown }).cause
    if (cause === undefined) return

    const report = options.onDomainCause ?? logDomainCause
    report(cause, error._tag, correlationId)
}

/**
 * Run one observer on the failure path.
 *
 * `handle` promises that observers (`onDomainCause`, `onDomainFailure`) never change the answer, and callers wire audit
 * sinks and reporters into them. A sink that throws would otherwise become a defect, and a clean 403/404 would leave
 * the boundary as a 500 — the exact inversion the promise rules out.
 */
const withoutThrowing = (observer: string, run: () => void): void => {
    try {
        run()
    } catch (cause) {
        console.error(
            JSON.stringify({
                ts: new Date().toISOString(),
                level: 'error',
                event: 'domain.observer-failed',
                observer,
                message: safeFailureMessage(cause),
            })
        )
    }
}

export const handle =
    (onDefect: DefectLogger, options: HandleOptions = {}) =>
    <A, E, R>(
        effect: Effect.Effect<A, E, R>
    ): Effect.Effect<
        A,
        ORPCError<string, unknown>,
        Exclude<R, Correlation> | Correlation
    > =>
        Effect.gen(function* () {
            const { id } = yield* Correlation
            const onDomainFailure = options.onDomainFailure
            return yield* catchDomainErrors(
                effect,
                (error) => {
                    withoutThrowing('onDomainCause', () => {
                        reportDomainCause(error, id, options)
                    })
                    if (onDomainFailure !== undefined) {
                        withoutThrowing('onDomainFailure', () => {
                            onDomainFailure(error, id)
                        })
                    }
                },
                id
            )
        }).pipe(
            Effect.catchCause((cause) =>
                Cause.hasInterrupts(cause) && !Cause.hasFails(cause)
                    ? Effect.failCause(cause as Cause.Cause<never>)
                    : Effect.gen(function* () {
                          const failure = Cause.findErrorOption(cause)
                          if (
                              failure._tag === 'Some' &&
                              failure.value instanceof ORPCError
                          ) {
                              return yield* Effect.fail(failure.value)
                          }
                          if (
                              options.passThroughFailures === true &&
                              failure._tag === 'Some'
                          ) {
                              return yield* Effect.fail(failure.value)
                          }
                          const { id } = yield* Correlation
                          onDefect(cause, id)
                          return yield* Effect.fail(
                              new ORPCError('INTERNAL_SERVER_ERROR', {
                                  data: { correlationId: id },
                              })
                          )
                      })
            )
        ) as never
