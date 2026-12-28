import { randomUUID } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { COMMON_ERROR_STATUSES, ORPCError } from '@orpc/server'
import { APIError } from 'better-auth/api'

import { MeshBaseDomainError } from '../../modules/mesh/shared/domain/mesh-base-error'
import { isClientAbort } from '../../utils/client-abort'

import {
    ensureInternalErrorRequestContext,
    sanitizeInternalErrorId,
    type InternalErrorRequestContext,
} from './internal-error-context'

import type { Request } from 'express'

export type InternalErrorInsightModule = {
    readonly id: string
    supports(error: unknown): boolean
    describe(error: unknown): Record<string, unknown>
}

export type InternalErrorCaptureOptions = {
    source: 'orpc' | 'better-auth' | 'mesh-domain' | 'unknown'
    request?: Request
    requestContext?: Partial<InternalErrorRequestContext>
    route?: string
    correlationId?: string
    requestId?: string
}

export type InternalErrorCaptureResult = {
    traceId: string
    requestId?: string
    correlationId?: string
    route?: string
    method?: string
}

export type InternalErrorInsightServiceShape = {
    /** Adds (or replaces, by id) a module that knows how to describe one family of errors. */
    readonly registerModule: (module: InternalErrorInsightModule) => void
    /** Logs the error with everything the modules know about it, and answers the trace id a client can quote. */
    readonly capture: (
        error: unknown,
        options: InternalErrorCaptureOptions
    ) => InternalErrorCaptureResult
    readonly shouldExposeDebugPayload: () => boolean
    readonly buildClientDebugPayload: (
        error: unknown
    ) => Record<string, unknown>
}

type CaptureIds = {
    requestId: string
    correlationId: string
}

const MAX_MESSAGE_LENGTH = 500
const MAX_FIELD_LENGTH = 200
const MAX_CAUSE_HOPS = 6

/** A registry of error describers, built by the HTTP/oRPC host that owns the request boundary (it logs through Nest's logger, a sync edge). */
export class InternalErrorInsightService implements InternalErrorInsightServiceShape {
    private readonly logger = new Logger('InternalErrorInsightService')
    private readonly modules = new Map<string, InternalErrorInsightModule>()
    private readonly includeStackInLogs = process.env.NODE_ENV !== 'production'

    constructor() {
        this.registerModule(createOrpcModule())
        this.registerModule(createBetterAuthModule())
        this.registerModule(createMeshDomainModule())
        this.registerModule(createFallbackModule())
    }

    registerModule(module: InternalErrorInsightModule): void {
        this.modules.set(module.id, module)
    }

    capture(
        error: unknown,
        options: InternalErrorCaptureOptions
    ): InternalErrorCaptureResult {
        const requestContext = resolveRequestContext(options)
        const route =
            sanitizeField(options.route) ?? sanitizeField(requestContext?.route)
        const errorCorrelationId = getOrpcCorrelationId(error)
        const correlationId =
            sanitizeInternalErrorId(options.correlationId) ??
            errorCorrelationId ??
            sanitizeInternalErrorId(requestContext?.correlationId) ??
            randomUUID()
        const requestId =
            sanitizeInternalErrorId(requestContext?.requestId) ??
            sanitizeInternalErrorId(options.requestId) ??
            correlationId
        const method =
            requestContext !== undefined && requestContext.method.length > 0
                ? requestContext.method
                : undefined
        const ids: CaptureIds = { requestId, correlationId }
        const result: InternalErrorCaptureResult = {
            traceId: correlationId,
            requestId,
            correlationId,
            ...(route === undefined ? {} : { route }),
            ...(method === undefined ? {} : { method }),
        }

        if (isClientAbort(error)) {
            // A closed stream is the browser leaving, not an outage.
            this.logger.debug(
                'Client disconnected before the response finished; not an internal error'
            )
            return result
        }

        const specificModules = [...this.modules.values()].filter(
            (module) => module.id !== 'fallback' && module.supports(error)
        )
        const selectedModules =
            specificModules.length > 0
                ? specificModules
                : [this.modules.get('fallback') ?? createFallbackModule()]

        const errorPayload = buildBaseErrorPayload(error)
        if (
            errorCorrelationId !== undefined &&
            errorPayload.correlationId === undefined
        ) {
            errorPayload.correlationId = errorCorrelationId
        }

        const insightPayload = {
            traceId: correlationId,
            correlationId,
            source: options.source,
            ...(route === undefined ? {} : { route }),
            request: buildRequestPayload(requestContext, ids, route),
            error: errorPayload,
            modules: selectedModules.map((module) => ({
                module: module.id,
                details: module.describe(error),
            })),
        }

        this.logger.error(
            `Captured internal error: ${safeStringify(insightPayload)}`
        )
        if (error instanceof Error && error.stack !== undefined) {
            this.logger.debug(error.stack)
        }

        return result
    }

    shouldExposeDebugPayload(): boolean {
        return this.includeStackInLogs
    }

    buildClientDebugPayload(error: unknown): Record<string, unknown> {
        return {
            name: error instanceof Error ? error.name : 'UnknownError',
            message: error instanceof Error ? error.message : 'Unknown error',
            stack:
                this.includeStackInLogs && error instanceof Error
                    ? error.stack
                    : undefined,
        }
    }
}

function resolveRequestContext(
    options: InternalErrorCaptureOptions
): InternalErrorRequestContext | undefined {
    const base = options.request
        ? ensureInternalErrorRequestContext(options.request)
        : undefined
    const override = options.requestContext
    if (base === undefined && override === undefined) {
        return undefined
    }

    const route = override?.route ?? base?.route
    const ip = override?.ip ?? base?.ip
    const userAgent = override?.userAgent ?? base?.userAgent

    return {
        requestId:
            sanitizeInternalErrorId(override?.requestId) ??
            sanitizeInternalErrorId(base?.requestId) ??
            '',
        correlationId:
            sanitizeInternalErrorId(override?.correlationId) ??
            sanitizeInternalErrorId(base?.correlationId) ??
            '',
        method: override?.method ?? base?.method ?? '',
        path: override?.path ?? base?.path ?? '',
        ...(route === undefined ? {} : { route }),
        ...(ip === undefined ? {} : { ip }),
        ...(userAgent === undefined ? {} : { userAgent }),
    }
}

function buildRequestPayload(
    context: InternalErrorRequestContext | undefined,
    ids: CaptureIds,
    route: string | undefined
): Record<string, unknown> | undefined {
    if (context === undefined && route === undefined) {
        return undefined
    }

    const payload: Record<string, unknown> = {
        requestId: ids.requestId,
        correlationId: ids.correlationId,
    }
    if (context !== undefined && context.method.length > 0) {
        payload.method = context.method
    }
    if (context !== undefined && context.path.length > 0) {
        payload.path = context.path
    }
    if (route !== undefined) {
        payload.route = route
    }
    if (context?.ip !== undefined) {
        payload.ip = context.ip
    }
    return payload
}

function buildBaseErrorPayload(error: unknown): Record<string, unknown> {
    const payload = describeError(error)
    const causes = collectCauseChain(error)
    if (causes.length > 0) {
        payload.causes = causes
    }
    return payload
}

function collectCauseChain(error: unknown): Record<string, unknown>[] {
    const chain: Record<string, unknown>[] = []
    const seen = new Set<unknown>([error])
    let current = isRecord(error)
        ? getUnknownProperty(error, 'cause')
        : undefined

    while (
        chain.length < MAX_CAUSE_HOPS &&
        current !== undefined &&
        current !== null &&
        !seen.has(current)
    ) {
        seen.add(current)
        chain.push(describeCause(current))
        current = isRecord(current)
            ? getUnknownProperty(current, 'cause')
            : undefined
    }

    return chain
}

function describeCause(cause: unknown): Record<string, unknown> {
    if (isErrorLike(cause)) {
        return describeError(cause)
    }
    if (typeof cause === 'string') {
        const message = sanitizeErrorMessage(cause)
        return {
            name: 'NonErrorCause',
            ...(message === undefined ? {} : { message }),
        }
    }
    if (
        cause === null ||
        cause === undefined ||
        typeof cause !== 'object'
    ) {
        return {
            name: 'NonErrorCause',
            message: describeNonErrorValue(cause),
        }
    }
    return { name: 'NonErrorCause' }
}

function isErrorLike(value: unknown): value is Error | Record<string, unknown> {
    if (value instanceof Error) {
        return true
    }
    if (!isRecord(value)) {
        return false
    }
    return (
        getStringProperty(value, 'name') !== undefined ||
        getStringProperty(value, 'message') !== undefined ||
        getStringProperty(value, 'code') !== undefined ||
        getNumberProperty(value, 'status') !== undefined ||
        getStringProperty(value, '_tag') !== undefined
    )
}

function describeError(error: unknown): Record<string, unknown> {
    if (!isErrorLike(error)) {
        return {
            name: 'NonErrorThrownValue',
            value: describeNonErrorValue(error),
        }
    }

    const tag = getStringProperty(error, '_tag')
    const rawName =
        error instanceof Error
            ? error.name
            : getStringProperty(error, 'name')
    const constructorName =
        error instanceof Error && error.constructor !== undefined
            ? sanitizeField(error.constructor.name, 120)
            : undefined
    const name =
        sanitizeField(rawName, 120) ??
        sanitizeField(tag, 120) ??
        constructorName ??
        'Error'
    const rawMessage =
        error instanceof Error ? error.message : getStringProperty(error, 'message')
    const message = sanitizeErrorMessage(rawMessage)
    const cause = getUnknownProperty(error, 'cause')
    const hasCause = cause !== undefined && cause !== null
    const isStorageFailure =
        tag === 'StorageFailure' ||
        name === 'StorageFailure' ||
        constructorName === 'StorageFailure' ||
        message === 'The store is unavailable.'

    const summary: Record<string, unknown> = { name }
    if (!(isStorageFailure && hasCause) && message !== undefined) {
        summary.message = message
    }

    const code = getScalarProperty(error, 'code')
    if (typeof code === 'string') {
        const safeCode = sanitizeField(code, 100)
        if (safeCode !== undefined) {
            summary.code = safeCode
        }
    } else if (typeof code === 'number' && Number.isFinite(code)) {
        summary.code = code
    }

    const status = getNumberProperty(error, 'status')
    if (status !== undefined) {
        summary.status = status
    }
    const statusCode = getNumberProperty(error, 'statusCode')
    if (statusCode !== undefined) {
        summary.statusCode = statusCode
    } else {
        const response = getUnknownProperty(error, 'response')
        const responseStatus =
            getNumberProperty(response, 'status') ??
            getNumberProperty(response, 'statusCode')
        if (responseStatus !== undefined) {
            summary.statusCode = responseStatus
        }
    }
    for (const key of ['table', 'schema', 'constraint'] as const) {
        const field = sanitizeField(getUnknownProperty(error, key))
        if (field !== undefined) {
            summary[key] = field
        }
    }

    const directCorrelationId = sanitizeInternalErrorId(
        getUnknownProperty(error, 'correlationId')
    )
    if (directCorrelationId !== undefined) {
        summary.correlationId = directCorrelationId
    }

    const data = extractOrpcData(error)
    if (data !== undefined) {
        const safeData = sanitizeOrpcData(data)
        if (Object.keys(safeData).length > 0) {
            summary.data = safeData
        }
    }

    return summary
}

function describeNonErrorValue(value: unknown): string {
    if (typeof value === 'string') {
        return sanitizeErrorMessage(value) ?? ''
    }
    if (
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'bigint'
    ) {
        return String(value)
    }
    if (value === null) {
        return 'null'
    }
    if (value === undefined) {
        return 'undefined'
    }
    return `[${typeof value}]`
}

function safeStringify(value: unknown): string {
    try {
        return JSON.stringify(value) ?? 'undefined'
    } catch {
        return '[unserializable]'
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function getStringProperty(value: unknown, key: string): string | undefined {
    if (!isRecord(value)) {
        return undefined
    }

    const property = value[key]
    return typeof property === 'string' ? property : undefined
}

function getNumberProperty(value: unknown, key: string): number | undefined {
    if (!isRecord(value)) {
        return undefined
    }

    const property = value[key]
    return typeof property === 'number' && Number.isFinite(property)
        ? property
        : undefined
}

function getScalarProperty(
    value: unknown,
    key: string
): string | number | undefined {
    if (!isRecord(value)) {
        return undefined
    }

    const property = value[key]
    if (typeof property === 'string' || typeof property === 'number') {
        return property
    }
    return undefined
}

function getUnknownProperty(value: unknown, key: string): unknown {
    if (!isRecord(value)) {
        return undefined
    }

    return value[key]
}

function collapseWhitespace(value: string): string {
    return value
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
}

function truncate(value: string, maxLength: number): string {
    return value.length <= maxLength
        ? value
        : `${value.slice(0, maxLength - 3)}...`
}

function sanitizeField(
    value: unknown,
    maxLength = MAX_FIELD_LENGTH
): string | undefined {
    if (typeof value !== 'string') {
        return undefined
    }
    const collapsed = collapseWhitespace(value)
    return collapsed.length === 0
        ? undefined
        : truncate(collapsed, maxLength)
}

function sanitizeErrorMessage(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined
    }
    const collapsed = collapseWhitespace(value)
    if (collapsed.length === 0) {
        return undefined
    }
    if (/^Failed query:/i.test(collapsed)) {
        return 'Failed query (SQL and parameters redacted)'
    }
    return truncate(collapsed, MAX_MESSAGE_LENGTH)
}

function extractOrpcData(
    error: unknown
): Record<string, unknown> | undefined {
    const data = getUnknownProperty(error, 'data')
    if (error instanceof ORPCError) {
        return isRecord(data) ? data : undefined
    }
    if (!isRecord(error)) {
        return undefined
    }
    if (
        isRecord(data) &&
        (getStringProperty(error, 'code') !== undefined ||
            getNumberProperty(error, 'status') !== undefined)
    ) {
        return data
    }
    return undefined
}

function sanitizeDataScalar(
    value: unknown
): string | number | undefined {
    if (typeof value === 'string') {
        return sanitizeField(value)
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    return undefined
}

function sanitizeOrpcData(
    data: Record<string, unknown>
): Record<string, unknown> {
    const safe: Record<string, unknown> = {}
    const code = sanitizeDataScalar(data.code)
    if (code !== undefined) {
        safe.code = code
    }
    const message = sanitizeErrorMessage(data.message)
    if (message !== undefined) {
        safe.message = message
    }
    const orpcCode = sanitizeField(data.orpcCode, 100)
    if (orpcCode !== undefined) {
        safe.orpcCode = orpcCode
    }
    const statusCode = getNumberProperty(data, 'statusCode')
    if (statusCode !== undefined) {
        safe.statusCode = statusCode
    }
    const correlationId = sanitizeInternalErrorId(data.correlationId)
    if (correlationId !== undefined) {
        safe.correlationId = correlationId
    }
    return safe
}

function getOrpcCorrelationId(error: unknown): string | undefined {
    const data = extractOrpcData(error)
    return data === undefined
        ? undefined
        : sanitizeInternalErrorId(data.correlationId)
}

function createOrpcModule(): InternalErrorInsightModule {
    return {
        id: 'orpc',
        supports: (error: unknown) => {
            if (error instanceof ORPCError) {
                return true
            }

            if (!isRecord(error)) {
                return false
            }

            return (
                getStringProperty(error, 'code') !== undefined &&
                getNumberProperty(error, 'status') !== undefined
            )
        },
        describe: (error: unknown) => {
            const code = sanitizeField(getStringProperty(error, 'code'), 100)
            const data = extractOrpcData(error)
            const safeData =
                data === undefined ? undefined : sanitizeOrpcData(data)
            const mappedStatus =
                code === undefined
                    ? undefined
                    : (
                          COMMON_ERROR_STATUSES as unknown as Record<
                              string,
                              number | undefined
                          >
                      )[code]
            const status =
                getNumberProperty(error, 'status') ??
                getNumberProperty(error, 'statusCode') ??
                (safeData === undefined
                    ? undefined
                    : getNumberProperty(safeData, 'statusCode')) ??
                mappedStatus
            const rawMessage =
                error instanceof Error
                    ? error.message
                    : getStringProperty(error, 'message')
            const message = sanitizeErrorMessage(rawMessage)
            const cause = getUnknownProperty(error, 'cause')
            const causeName =
                cause instanceof Error
                    ? sanitizeField(cause.name, 120)
                    : sanitizeField(getStringProperty(cause, 'name'), 120)
            const correlationId =
                data === undefined
                    ? undefined
                    : sanitizeInternalErrorId(data.correlationId)

            return {
                code,
                status,
                message,
                correlationId,
                ...(safeData !== undefined &&
                Object.keys(safeData).length > 0
                    ? { data: safeData }
                    : {}),
                causeName,
                causes: collectCauseChain(error),
            }
        },
    }
}

function createBetterAuthModule(): InternalErrorInsightModule {
    return {
        id: 'better-auth',
        supports: (error: unknown) => error instanceof APIError,
        describe: (error: unknown) => {
            const apiError = error as APIError
            const body = getUnknownProperty(apiError, 'body')
            const safeBody = isRecord(body) ? sanitizeOrpcData(body) : undefined

            return {
                statusCode: apiError.statusCode,
                message: sanitizeErrorMessage(
                    getUnknownProperty(body, 'message')
                ),
                ...(safeBody !== undefined && Object.keys(safeBody).length > 0
                    ? { body: safeBody }
                    : {}),
                causes: collectCauseChain(error),
            }
        },
    }
}

function createMeshDomainModule(): InternalErrorInsightModule {
    // ── WHY THIS IS NOW A STATIC IMPORT ─────────────────────────────────────
    // It used to be a lazy `require("../../modules/mesh/shared/domain/mesh-base-error")`,
    // justified in a comment by a circular-import risk. Two things were wrong with
    // that, and both cost a real outage:
    //
    //  1. The path was ALIASED. Aliases — vitest's `resolve.alias` and tsconfig
    //     `paths` alike — are applied by the TRANSFORMER to `import` specifiers
    //     only. A `require("…")` argument is a runtime string nothing rewrites, so
    //     `@/core/…` was handed to Node verbatim. It worked only while `@/core`
    //     meant `./src/core`; when `src/core` moved to `shared/src/core` the app
    //     stopped compiling with `Cannot find module '../../modules/mesh/…'`.
    //
    //  2. The cycle it avoided does not exist. `mesh-base-error.ts` has ZERO
    //     imports — it is a self-contained `Error` subclass. A static import of it
    //     cannot close a cycle, because there is no edge back to this file. (The
    //     cycle the comment described is between the FILTER and the mesh module;
    //     this file only ever needed the base error CLASS.)
    //
    // A static import is therefore both correct and strictly more robust: it is
    // resolved at build time, type-checked, and renamed/relocated by tooling.
    return {
        id: 'mesh-domain',
        supports: (error: unknown) => error instanceof MeshBaseDomainError,
        describe: (error: unknown) => {
            if (error instanceof MeshBaseDomainError) {
                return {
                    code: error.code,
                    httpStatus: error.httpStatus,
                    orpcCode: error.orpcCode,
                    message: sanitizeErrorMessage(error.message),
                    causes: collectCauseChain(error),
                }
            }
            return {}
        },
    }
}

function createFallbackModule(): InternalErrorInsightModule {
    return {
        id: 'fallback',
        supports: () => true,
        describe: (error: unknown) => {
            if (isErrorLike(error)) {
                const summary = describeError(error)
                return {
                    name: summary.name,
                    ...(summary.message === undefined
                        ? {}
                        : { message: summary.message }),
                }
            }

            return {
                value: describeNonErrorValue(error),
            }
        },
    }
}
