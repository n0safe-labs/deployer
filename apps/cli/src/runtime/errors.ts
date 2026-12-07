import { Cause, Data, Exit } from 'effect'

import type { ORPCError } from '@orpc/client'

export type ExitCode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 130 | 143

/**
 * A CLI failure with a documented exit code. Domain errors stay in their own
 * catalog; this is only for failures the CLI itself decides (usage, config,
 * missing credential, an operation that ran but found a problem).
 */
export class CliError extends Data.TaggedError('CliError')<{
    readonly code: string
    readonly exitCode: ExitCode
    readonly reason: string
    readonly hint?: string
    readonly details?: unknown
    readonly cause?: unknown
}> {
    override get message(): string {
        return this.reason
    }
}

export class CommandUsageError extends CliError {
    constructor(
        readonly issues: readonly {
            readonly path: readonly PropertyKey[]
            readonly message: string
        }[]
    ) {
        super({
            code: 'USAGE',
            exitCode: 2,
            reason: 'invalid command input',
            details: { issues },
        })
    }
}

export class CliAuthError extends CliError {
    constructor(reason: string, hint?: string) {
        super({
            code: 'AUTH_REQUIRED',
            exitCode: 6,
            reason,
            ...(hint === undefined ? {} : { hint }),
        })
    }
}

export class CliConfigError extends CliError {
    constructor(reason: string) {
        super({
            code: 'CONFIG_REQUIRED',
            exitCode: 3,
            reason,
        })
    }
}

/**
 * A documented command whose BFF contract does not exist yet. It exits 5 —
 * a missing dependency is not a usage error and must not pretend to succeed.
 */
export class CliUnavailableError extends CliError {
    constructor(reason: string, hint?: string) {
        super({
            code: 'UNAVAILABLE',
            exitCode: 5,
            reason,
            ...(hint === undefined ? {} : { hint }),
        })
    }
}

export type CliFailurePayload = {
    readonly code: string
    readonly message: string
    readonly details?: unknown
    readonly correlationId?: string
    readonly hint?: string
}

const BY_ORPC_CODE: Record<string, ExitCode> = {
    BAD_REQUEST: 2,
    UNAUTHORIZED: 6,
    FORBIDDEN: 1,
    NOT_FOUND: 1,
    CONFLICT: 1,
    FAILED_DEPENDENCY: 5,
    BAD_GATEWAY: 4,
    INTERNAL_SERVER_ERROR: 1,
}

export function exitCodeFor(error: unknown): ExitCode {
    if (error instanceof CliError) return error.exitCode
    if (isOrpcError(error)) return BY_ORPC_CODE[error.code] ?? 1
    if (isDomainErrorLike(error)) {
        switch (error.kind) {
            case 'validation':
                return 2
            case 'unauthorized':
                return 6
            case 'dependency_missing':
                return 5
            case 'bad_gateway':
                return 4
            case 'not_found':
            case 'conflict':
            case 'forbidden':
                return 1
        }
    }
    return 1
}

export function exitCodeForExit(
    exit: Exit.Exit<unknown, unknown>,
    signal: NodeJS.Signals | undefined
): ExitCode {
    if (Exit.isSuccess(exit)) return 0
    if (Cause.hasInterruptsOnly(exit.cause)) {
        return signal === 'SIGTERM' ? 143 : 130
    }
    const failure = Cause.findErrorOption(exit.cause)
    if (failure._tag === 'Some') return exitCodeFor(failure.value)
    return 1
}

export function toCliFailure(error: unknown): CliFailurePayload {
    if (error instanceof CliError) {
        return {
            code: error.code,
            message: error.reason,
            ...(error.details === undefined ? {} : { details: error.details }),
            ...(error.hint === undefined ? {} : { hint: error.hint }),
        }
    }

    if (isOrpcError(error)) {
        const status = orpcStatus(error)
        if (error.code === 'STEP_UP_REQUIRED') {
            return {
                code: error.code,
                message: 'This action needs a fresh passkey proof.',
                hint: 'Open Settings → Account in the dashboard, verify, then retry.',
            }
        }
        if (error.code === 'APPROVAL_REQUIRED') {
            return {
                code: error.code,
                message: 'This action needs a second approver.',
                hint: 'Open the release in the dashboard and ask an approver to decide.',
            }
        }
        if (status === 401 || error.code === 'UNAUTHORIZED') {
            return {
                code: 'AUTH_REQUIRED',
                message: 'Your session is missing or expired.',
                hint: 'Run `deployer login` (or set DEPLOYER_TOKEN for CI).',
            }
        }
        if (status !== undefined && status >= 500) {
            return {
                code: error.code,
                message: error.message,
                hint: 'The platform is unhealthy; retry when it is ready.',
            }
        }
        return {
            code: error.code,
            message: error.message,
        }
    }

    if (isDomainErrorLike(error)) {
        return {
            code: error._tag,
            message: error.publicMessage(),
        }
    }

    if (error instanceof Error) {
        return {
            code: 'UNEXPECTED',
            message: error.message,
        }
    }

    return {
        code: 'UNEXPECTED',
        message: String(error),
    }
}

function isOrpcError(value: unknown): value is ORPCError<string, unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        'code' in value &&
        typeof value.code === 'string' &&
        'status' in value
    )
}

function orpcStatus(error: ORPCError<string, unknown>): number | undefined {
    const status = (error as { readonly status?: unknown }).status
    return typeof status === 'number' ? status : undefined
}

function isDomainErrorLike(value: unknown): value is {
    readonly _tag: string
    readonly kind:
        | 'not_found'
        | 'validation'
        | 'conflict'
        | 'unauthorized'
        | 'forbidden'
        | 'dependency_missing'
        | 'bad_gateway'
    readonly publicMessage: () => string
} {
    return (
        typeof value === 'object' &&
        value !== null &&
        '_tag' in value &&
        'kind' in value &&
        'publicMessage' in value &&
        typeof (value as { publicMessage: unknown }).publicMessage ===
            'function'
    )
}
