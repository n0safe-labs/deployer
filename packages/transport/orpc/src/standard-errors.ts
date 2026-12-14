import { ORPCError } from '@orpc/client'
import z from 'zod/v4'

import type { ErrorDefinitionBuilder } from '@deployer/orpc-utils/builder/core/error-builder'

/**
 * Shared wire payload for product-domain (non-mesh) ORPC errors.
 * Mirrors `meshDomainErrorPayloadSchema` so the HTTP exception filter and
 * the typed client agree on the shape.
 */
export const standardDomainErrorPayloadSchema = z.object({
    statusCode: z.number(),
    code: z.string(),
    message: z.string(),
    orpcCode: z.string(),
    /**
     * The request's correlation id. Present when the boundary had one to
     * attach; it is the only server-side context a client gets for a refusal.
     */
    correlationId: z.string().optional(),
})

export type StandardDomainErrorPayload = z.infer<
    typeof standardDomainErrorPayloadSchema
>

/**
 * The canonical ORPC error codes for product domains (project, service,
 * deployment, domain, docker, ...). Codes are the standard ORPC strings so
 * the typed client surfaces `error.code` / `error.status` / `error.data`
 * uniformly across every domain.
 */
export const STANDARD_DOMAIN_ORPC_CODE = {
    not_found: 'NOT_FOUND',
    validation: 'BAD_REQUEST',
    conflict: 'CONFLICT',
    unauthorized: 'UNAUTHORIZED',
    forbidden: 'FORBIDDEN',
    dependency_missing: 'FAILED_DEPENDENCY',
    bad_gateway: 'BAD_GATEWAY',
} as const

export const STANDARD_DOMAIN_HTTP_STATUS = {
    not_found: 404,
    validation: 400,
    conflict: 409,
    unauthorized: 401,
    forbidden: 403,
    dependency_missing: 424,
    bad_gateway: 502,
} as const

/**
 * Ready-to-pass options for typed ORPC errors.
 *
 * ```ts
 * // Handler with typed errors parameter:
 * throw errors.NOT_FOUND(standardErrorOptions("not_found", "Project not found"));
 * // Raw ORPCError escape hatch (code/data still match the contract):
 * throw new ORPCError("NOT_FOUND", standardErrorOptions("not_found", "Project not found"));
 * ```
 */
export function standardErrorOptions(
    kind: keyof typeof STANDARD_DOMAIN_ORPC_CODE,
    message: string,
    correlationId?: string
): { status: number; message: string; data: StandardDomainErrorPayload } {
    return domainErrorOptions(
        STANDARD_DOMAIN_ORPC_CODE[kind],
        STANDARD_DOMAIN_HTTP_STATUS[kind],
        message,
        correlationId
    )
}

/**
 * Same as {@link standardErrorOptions} but for any explicitly declared
 * ORPC code + HTTP status pair (e.g. gateway codes such as `BAD_GATEWAY`
 * that contracts declare next to the standard spread).
 *
 * ```ts
 * throw errors.BAD_GATEWAY(domainErrorOptions("BAD_GATEWAY", 502, "Mesh node failed"));
 * ```
 */
export function domainErrorOptions(
    orpcCode: string,
    statusCode: number,
    message: string,
    correlationId?: string
): { status: number; message: string; data: StandardDomainErrorPayload } {
    return {
        status: statusCode,
        message,
        data: {
            statusCode,
            code: orpcCode,
            message,
            orpcCode,
            ...(correlationId === undefined ? {} : { correlationId }),
        },
    }
}

/**
 * Canonical per-code error definitions for the standard product-domain
 * errors. Keyed by the ORPC code, carrying the same message/status/data
 * triple the contracts declare via `standardDomainErrorContracts`. Used
 * to declare `.errors(...)` on ORPC middlewares and to build
 * `standardErrorActions`.
 */
export const STANDARD_DOMAIN_ERROR_DEFS = {
    [STANDARD_DOMAIN_ORPC_CODE.not_found]: {
        message: 'Resource not found',
        status: STANDARD_DOMAIN_HTTP_STATUS.not_found,
        data: standardDomainErrorPayloadSchema,
    },
    [STANDARD_DOMAIN_ORPC_CODE.validation]: {
        message: 'Invalid input',
        status: STANDARD_DOMAIN_HTTP_STATUS.validation,
        data: standardDomainErrorPayloadSchema,
    },
    [STANDARD_DOMAIN_ORPC_CODE.conflict]: {
        message: 'Conflict',
        status: STANDARD_DOMAIN_HTTP_STATUS.conflict,
        data: standardDomainErrorPayloadSchema,
    },
    [STANDARD_DOMAIN_ORPC_CODE.unauthorized]: {
        message: 'Unauthorized',
        status: STANDARD_DOMAIN_HTTP_STATUS.unauthorized,
        data: standardDomainErrorPayloadSchema,
    },
    [STANDARD_DOMAIN_ORPC_CODE.forbidden]: {
        message: 'Forbidden',
        status: STANDARD_DOMAIN_HTTP_STATUS.forbidden,
        data: standardDomainErrorPayloadSchema,
    },
    [STANDARD_DOMAIN_ORPC_CODE.dependency_missing]: {
        message: 'Dependency missing',
        status: STANDARD_DOMAIN_HTTP_STATUS.dependency_missing,
        data: standardDomainErrorPayloadSchema,
    },
    [STANDARD_DOMAIN_ORPC_CODE.bad_gateway]: {
        message: 'Upstream failed',
        status: STANDARD_DOMAIN_HTTP_STATUS.bad_gateway,
        data: standardDomainErrorPayloadSchema,
    },
} as const

/**
 * Closed-set throwable factories for the standard domain errors.
 *
 * For code paths WITHOUT access to the ORPC `errors` property (services,
 * repositories, utility classes), this is the sanctioned way to throw a
 * domain error — the ORPC Compatibility pattern from the oRPC docs. The
 * code/status/data triple always matches what contracts declare via
 * `standardDomainErrorContracts`, so the runtime upgrades the throw to a
 * DEFINED (typed) error on the client. The set is CLOSED: the only codes
 * throwable here are the ones every contract declares, so an off-contract
 * error cannot be produced.
 *
 * ```ts
 * import { standardErrorActions } from "@deployer/orpc-utils";
 * throw standardErrorActions.NOT_FOUND("User not found");
 * ```
 */
export const standardErrorActions = {
    NOT_FOUND: (message: string, correlationId?: string) =>
        new ORPCError(
            STANDARD_DOMAIN_ORPC_CODE.not_found,
            standardErrorOptions('not_found', message, correlationId)
        ),
    BAD_REQUEST: (message: string, correlationId?: string) =>
        new ORPCError(
            STANDARD_DOMAIN_ORPC_CODE.validation,
            standardErrorOptions('validation', message, correlationId)
        ),
    CONFLICT: (message: string, correlationId?: string) =>
        new ORPCError(
            STANDARD_DOMAIN_ORPC_CODE.conflict,
            standardErrorOptions('conflict', message, correlationId)
        ),
    UNAUTHORIZED: (message: string, correlationId?: string) =>
        new ORPCError(
            STANDARD_DOMAIN_ORPC_CODE.unauthorized,
            standardErrorOptions('unauthorized', message, correlationId)
        ),
    FORBIDDEN: (message: string, correlationId?: string) =>
        new ORPCError(
            STANDARD_DOMAIN_ORPC_CODE.forbidden,
            standardErrorOptions('forbidden', message, correlationId)
        ),
    FAILED_DEPENDENCY: (message: string, correlationId?: string) =>
        new ORPCError(
            STANDARD_DOMAIN_ORPC_CODE.dependency_missing,
            standardErrorOptions('dependency_missing', message, correlationId)
        ),
    BAD_GATEWAY: (message: string, correlationId?: string) =>
        new ORPCError(
            STANDARD_DOMAIN_ORPC_CODE.bad_gateway,
            standardErrorOptions('bad_gateway', message, correlationId)
        ),
} as const

export type StandardErrorAction = (
    message: string,
    correlationId?: string
) => ORPCError<string, StandardDomainErrorPayload>

/** One code in the shared standard set — the unit {@link StandardDomainErrorContractOptions} removes. */
export type StandardDomainErrorKind = keyof typeof STANDARD_DOMAIN_ORPC_CODE

export type StandardDomainErrorContractOptions = {
    /**
     * Codes the calling procedure can never throw. Only omit one when the
     * service provably cannot produce it: a pure read has no state conflict.
     */
    without?: readonly StandardDomainErrorKind[]
}

/**
 * Attach the canonical product-domain errors to an ORPC contract.
 *
 * Every contract that can throw a domain error should declare these so the
 * typed ORPC client gets a typed catch path (`error.code`, `error.status`,
 * `error.data`). Add domain-specific errors AFTER the spread:
 *
 * ```ts
 * .errors((e) => [
 *   ...standardDomainErrorContracts(e),
 *   e("NOT_FOUND").message("Project not found").status(404).data(z.object({ id: z.uuid() })),
 * ])
 * ```
 *
 * Declaring an error the service cannot raise makes the client's typed catch
 * path lie, so a procedure that cannot throw a state conflict omits the 409:
 *
 * ```ts
 * .errors((e) => [...standardDomainErrorContracts(e, { without: ['conflict'] })])
 * ```
 */
export function standardDomainErrorContracts(
    e: (code?: string) => ErrorDefinitionBuilder,
    options: StandardDomainErrorContractOptions = {}
) {
    const omitted = new Set(
        (options.without ?? []).map((kind) => STANDARD_DOMAIN_ORPC_CODE[kind])
    )

    const definitions = [
        [
            STANDARD_DOMAIN_ORPC_CODE.not_found,
            e()
                .code(STANDARD_DOMAIN_ORPC_CODE.not_found)
                .message('Resource not found')
                .status(STANDARD_DOMAIN_HTTP_STATUS.not_found)
                .data(standardDomainErrorPayloadSchema),
        ],
        [
            STANDARD_DOMAIN_ORPC_CODE.validation,
            e()
                .code(STANDARD_DOMAIN_ORPC_CODE.validation)
                .message('Invalid input')
                .status(STANDARD_DOMAIN_HTTP_STATUS.validation)
                .data(standardDomainErrorPayloadSchema),
        ],
        [
            STANDARD_DOMAIN_ORPC_CODE.conflict,
            e()
                .code(STANDARD_DOMAIN_ORPC_CODE.conflict)
                .message('Conflict')
                .status(STANDARD_DOMAIN_HTTP_STATUS.conflict)
                .data(standardDomainErrorPayloadSchema),
        ],
        [
            STANDARD_DOMAIN_ORPC_CODE.unauthorized,
            e()
                .code(STANDARD_DOMAIN_ORPC_CODE.unauthorized)
                .message('Unauthorized')
                .status(STANDARD_DOMAIN_HTTP_STATUS.unauthorized)
                .data(standardDomainErrorPayloadSchema),
        ],
        [
            STANDARD_DOMAIN_ORPC_CODE.forbidden,
            e()
                .code(STANDARD_DOMAIN_ORPC_CODE.forbidden)
                .message('Forbidden')
                .status(STANDARD_DOMAIN_HTTP_STATUS.forbidden)
                .data(standardDomainErrorPayloadSchema),
        ],
        [
            STANDARD_DOMAIN_ORPC_CODE.dependency_missing,
            e()
                .code(STANDARD_DOMAIN_ORPC_CODE.dependency_missing)
                .message('Dependency missing')
                .status(STANDARD_DOMAIN_HTTP_STATUS.dependency_missing)
                .data(standardDomainErrorPayloadSchema),
        ],
        [
            STANDARD_DOMAIN_ORPC_CODE.bad_gateway,
            e()
                .code(STANDARD_DOMAIN_ORPC_CODE.bad_gateway)
                .message('Upstream failed')
                .status(STANDARD_DOMAIN_HTTP_STATUS.bad_gateway)
                .data(standardDomainErrorPayloadSchema),
        ],
    ] as const

    return definitions
        .filter(([code]) => !omitted.has(code))
        .map(([, definition]) => definition)
}
